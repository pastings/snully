'use strict';
// Opens the Snully app as its own desktop window.
//
// Snully does not ship a browser engine (that would add ~150 MB). Instead it asks
// the Chromium engine that is already on the computer (Microsoft Edge ships with
// Windows 10/11; Chrome, Brave or Chromium also work) to show the page in "app
// mode": a plain window with Snully's title and icon, without tabs, an address
// bar or bookmarks. A separate profile folder (~/.snully/app-window) keeps it
// apart from the user's normal browsing: no shared history, cookies or extensions.
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const paths = require('../core/paths');

function candidates() {
  const env = process.env;
  if (process.platform === 'win32') {
    const roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean);
    const rel = [
      'Microsoft\\Edge\\Application\\msedge.exe',
      'Google\\Chrome\\Application\\chrome.exe',
      'BraveSoftware\\Brave-Browser\\Application\\brave.exe',
      'Chromium\\Application\\chrome.exe',
    ];
    return rel.flatMap((r) => roots.map((root) => path.join(root, r)));
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
    ];
  }
  const dirs = (env.PATH || '').split(':').filter(Boolean);
  return ['microsoft-edge', 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'brave-browser']
    .flatMap((n) => dirs.map((d) => path.join(d, n)));
}

/** Path of a Chromium-based browser that can show app windows, or null. */
function findEngine() {
  if (process.env.SNULLY_APP_ENGINE) return process.env.SNULLY_APP_ENGINE;
  for (const file of candidates()) {
    try { if (fs.statSync(file).isFile()) return file; } catch { /* next */ }
  }
  return null;
}

class AppWindow {
  constructor(app) {
    this.app = app;
    this.child = null;
    this.engine = undefined; // resolved lazily
    this.spawn = spawn; // replaceable in tests
  }

  available() {
    if (process.env.SNULLY_NO_BROWSER && !process.env.SNULLY_APP_ENGINE) return false;
    if (this.engine === undefined) this.engine = findEngine();
    return !!this.engine;
  }

  isOpen() { return !!this.child && this.child.exitCode === null && !this.child.killed; }

  /**
   * Open the window (starting the local app server if needed).
   * Resolves to 'opened', 'already-open' or 'unavailable'.
   */
  async open(page) {
    if (!this.available()) return 'unavailable';
    if (this.isOpen()) return 'already-open';
    await this.app.ensureUi();
    const w = this.app.config.get('window') || {};
    // The token travels in the #hash: it is never sent over the network or logged.
    const full = `${this.app.ui.url}/#${this.app.ui.token}${page ? `/${page}` : ''}`;
    const args = [
      `--app=${full}`,
      `--user-data-dir=${paths.ensureDir(path.join(paths.home(), 'app-window'))}`,
      `--window-size=${w.width || 1180},${w.height || 780}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-sync',
      '--disable-features=Translate,msEdgeSidebarV2,msHubApps,EdgeCollections,msEdgeMouseGestureSupported,msUndersideButton',
      '--disable-pinch',
      '--overscroll-history-navigation=0',
    ];
    const child = this.spawn(this.engine, args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.on('error', (err) => this.app.log.warn(`Could not open the Snully window: ${err.message}`));
    child.on('exit', () => { if (this.child === child) this.child = null; });
    child.unref();
    this.child = child;
    this.app.log.info('Opened the Snully window');
    return 'opened';
  }

  /**
   * The overlay: a small window with just the player table, kept above other windows
   * (on Windows) so it can sit beside the game. Resolves like open().
   */
  async openOverlay() {
    if (!this.available()) return 'unavailable';
    if (this.overlay && this.overlay.exitCode === null && !this.overlay.killed) return 'already-open';
    await this.app.ensureUi();
    const o = (this.app.config.get('window') || {}).overlay || {};
    const args = [
      `--app=${this.app.ui.url}/#${this.app.ui.token}/overlay`,
      `--user-data-dir=${paths.ensureDir(path.join(paths.home(), 'app-window'))}`,
      `--window-size=${o.width || 470},${o.height || 520}`,
      '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-pinch',
    ];
    const child = this.spawn(this.engine, args, { detached: true, stdio: 'ignore', windowsHide: false });
    child.on('error', (err) => this.app.log.warn(`Could not open the overlay: ${err.message}`));
    child.on('exit', () => { if (this.overlay === child) this.overlay = null; });
    child.unref();
    this.overlay = child;
    this.setOverlayOpacity(o.opacity ?? 0.85, { save: false });
    this.pinOnTop('Snully Overlay', { top: o.onTop !== false, opacityFile: this.opacityFile() });
    this.app.log.info('Opened the Snully overlay');
    return 'opened';
  }

  opacityFile() { return path.join(paths.home(), 'overlay-opacity'); }

  /** Overlay opacity, 0.3-1. Written to a file the pin script re-reads every second, so it applies live. */
  setOverlayOpacity(value, { save = true } = {}) {
    const v = Math.max(0.3, Math.min(1, Number(value) || 0.85));
    try { fs.writeFileSync(this.opacityFile(), String(Math.round(v * 255))); } catch { /* not critical */ }
    if (save) this.app.config.set('window.overlay.opacity', Math.round(v * 100) / 100);
    return v;
  }

  /**
   * Keep a window (found by its title) above other windows, and see-through. Windows only: browsers have no
   * "always on top" switch, so this asks Windows directly (SetWindowPos with HWND_TOPMOST),
   * through a hidden PowerShell. Elsewhere the window simply stays a normal window.
   */
  pinOnTop(title, { top = true, opacityFile = null } = {}) {
    if (process.platform !== 'win32' || process.env.SNULLY_NO_PIN) return;
    if (this.pin) { try { this.pin.kill(); } catch { /* gone */ } this.pin = null; }
    const script = `
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class SnullyPin {
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint f);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] static extern int SetWindowLong(IntPtr h, int i, int v);
  [DllImport("user32.dll")] static extern bool SetLayeredWindowAttributes(IntPtr h, uint key, byte alpha, uint flags);
  public static bool Pin(string prefix, bool top, int alpha) {
    bool done = false;
    EnumWindows((h, l) => {
      var sb = new StringBuilder(256); GetWindowText(h, sb, 256);
      if (IsWindowVisible(h) && sb.ToString().StartsWith(prefix)) {
        // Transparency first: changing the window's style can drop "topmost", so pin after it.
        if (alpha >= 0) {
          int ex = GetWindowLong(h, -20);
          if ((ex & 0x80000) == 0) SetWindowLong(h, -20, ex | 0x80000); // WS_EX_LAYERED
          SetLayeredWindowAttributes(h, 0, (byte)Math.Max(60, Math.Min(255, alpha)), 2); // LWA_ALPHA
        }
        if (top) SetWindowPos(h, new IntPtr(-1), 0, 0, 0, 0, 0x0013); // TOPMOST, no move/size/activate
        done = true;
      }
      return true;
    }, IntPtr.Zero);
    return done;
  }
}
'@
# Edge can drop "topmost" while its page loads or when it is restored, so keep it pinned
# while the window exists; stop once it has been gone for a few seconds.
$seen = $false; $miss = 0
$file = '${(opacityFile || '').replace(/'/g, "''")}'
while ($true) {
  $alpha = -1
  if ($file -and (Test-Path -LiteralPath $file)) { try { $alpha = [int](Get-Content -LiteralPath $file -Raw) } catch { $alpha = -1 } }
  if ([SnullyPin]::Pin('${title.replace(/'/g, '')}', $${top ? 'true' : 'false'}, $alpha)) { $seen = $true; $miss = 0 } else { $miss++ }
  if (($seen -and $miss -gt 4) -or (-not $seen -and $miss -gt 40)) { break }
  Start-Sleep -Milliseconds 1000
}`;
    try {
      // -EncodedCommand (UTF-16LE base64): a multi-line script survives Windows argument quoting intact.
      const encoded = Buffer.from(script, 'utf16le').toString('base64');
      // Piped (and drained) output, not 'ignore': with no output handles PowerShell takes ~15 s
      // to start; with pipes it pins the window within ~2 s. windowsHide keeps its console invisible.
      const ps = this.spawn('powershell.exe', ['-NoProfile', '-NoLogo', '-NonInteractive', '-EncodedCommand', encoded], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      ps.on('error', () => {});
      if (ps.stdout) ps.stdout.resume();
      if (ps.stderr) ps.stderr.resume();
      ps.unref();
      this.pin = ps;
    } catch { /* not critical */ }
  }

  close() {
    // The pages also close themselves once Snully stops answering; this is the fast path.
    for (const c of [this.child, this.overlay]) {
      if (!c || c.exitCode !== null || c.killed) continue;
      if (process.platform === 'win32' && c.pid && this.spawn === spawn) {
        try { spawnSync('taskkill', ['/PID', String(c.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 3000 }); } catch { /* gone */ }
      } else {
        try { c.kill(); } catch { /* gone */ }
      }
    }
    if (this.pin) { try { this.pin.kill(); } catch { /* gone */ } this.pin = null; }
    this.child = null;
    this.overlay = null;
  }
}

module.exports = { AppWindow, findEngine };
