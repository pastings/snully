'use strict';
/**
 * Windows shortcuts to Snully.exe: on the desktop, in the Start menu, and in Startup (start with
 * Windows, minimised, without opening the window). Made with Windows' own WScript.Shell, through
 * PowerShell; values travel in environment variables, never inside the script text.
 *
 * Only Snully.exe can make them (a shortcut to a development checkout would point at node).
 * Tests set SNULLY_SHORTCUT_DIR (folders under it instead of the real ones) and SNULLY_EXE_PATH.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const NAME = 'Snully.lnk';
const WHERE = {
  desktop: { label: 'Desktop', args: '', style: 1 },
  startMenu: { label: 'Start menu', args: '', style: 1 },
  startup: { label: 'Start with Windows', args: '--startup', style: 7 }, // 7: minimised
};

function exePath() {
  if (process.env.SNULLY_EXE_PATH) return process.env.SNULLY_EXE_PATH;
  try { if (require('node:sea').isSea()) return process.execPath; } catch { /* not the exe */ }
  return null;
}

let folderCache = null;
function folders() {
  if (process.env.SNULLY_SHORTCUT_DIR) {
    const root = process.env.SNULLY_SHORTCUT_DIR;
    return { desktop: path.join(root, 'Desktop'), startMenu: path.join(root, 'Programs'), startup: path.join(root, 'Programs', 'Startup') };
  }
  if (folderCache) return folderCache;
  // The real folders (the desktop may live in OneDrive).
  const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "[Environment]::GetFolderPath('Desktop'); [Environment]::GetFolderPath('Programs'); [Environment]::GetFolderPath('Startup')"],
  { encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim().split(/\r?\n/);
  if (out.length < 3 || out.some((p) => !p.trim())) throw new Error('Windows did not say where its folders are.');
  folderCache = { desktop: out[0].trim(), startMenu: out[1].trim(), startup: out[2].trim() };
  return folderCache;
}

/** What exists: { available, reason?, desktop, startMenu, startup }. */
function status() {
  if (process.platform !== 'win32') return { available: false, reason: 'Shortcuts are made on Windows only.' };
  if (!exePath()) return { available: false, reason: 'Shortcuts can only be made from Snully.exe.' };
  let f;
  try { f = folders(); } catch (err) { return { available: false, reason: err.message }; }
  const out = { available: true };
  for (const k of Object.keys(WHERE)) out[k] = fs.existsSync(path.join(f[k], NAME));
  return out;
}

/** Make (on = true) or remove a shortcut. Returns the new status. */
function set(where, on) {
  const w = WHERE[where];
  if (!w) throw new Error('Unknown place');
  const st = status();
  if (!st.available) throw new Error(st.reason);
  const dir = folders()[where];
  const file = path.join(dir, NAME);
  if (!on) {
    fs.rmSync(file, { force: true });
    return status();
  }
  fs.mkdirSync(dir, { recursive: true });
  const exe = exePath();
  const script = [
    '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:SN_LNK)',
    '$s.TargetPath = $env:SN_EXE',
    '$s.Arguments = $env:SN_ARGS',
    '$s.WorkingDirectory = $env:SN_DIR',
    '$s.IconLocation = "$($env:SN_EXE),0"',
    '$s.WindowStyle = [int]$env:SN_STYLE',
    "$s.Description = 'Snully: Hypixel stats and tags for Minecraft 1.8.9'",
    '$s.Save()',
  ].join('; ');
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true, timeout: 15000,
    env: { ...process.env, SN_LNK: file, SN_EXE: exe, SN_ARGS: w.args, SN_DIR: path.dirname(exe), SN_STYLE: String(w.style) },
  });
  if (!fs.existsSync(file)) throw new Error('Windows did not make the shortcut.');
  return status();
}

/** Remove every shortcut Snully made (used by --uninstall). Returns the ones removed. */
function removeAll() {
  const removed = [];
  let f;
  try { f = folders(); } catch { return removed; }
  for (const k of Object.keys(WHERE)) {
    const file = path.join(f[k], NAME);
    if (fs.existsSync(file)) { fs.rmSync(file, { force: true }); removed.push(WHERE[k].label); }
  }
  return removed;
}

module.exports = { WHERE, status, set, removeAll, exePath };
