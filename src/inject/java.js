'use strict';
// Finding a Java that can load Snully into Minecraft (it needs the jdk.attach module, so a JDK 9+),
// and the Minecraft 1.8.9 processes it can load into.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const exe = process.platform === 'win32' ? '.exe' : '';

/** True if this Java home has the attach module (JDK 9+ list their modules in "release"). */
function hasAttach(home) {
  try {
    if (!fs.existsSync(path.join(home, 'bin', `java${exe}`))) return false;
    const release = fs.readFileSync(path.join(home, 'release'), 'utf8');
    const m = /^MODULES="([^"]*)"/m.exec(release);
    return !!m && m[1].split(/\s+/).includes('jdk.attach');
  } catch { return false; }
}

function hasJavac(home) { return fs.existsSync(path.join(home, 'bin', `javac${exe}`)); }

/** Java homes to look at, most likely first. */
function candidates() {
  const out = [];
  const add = (p) => { if (p && !out.includes(p)) out.push(p); };
  if (process.env.SNULLY_JAVA_HOME) add(process.env.SNULLY_JAVA_HOME);
  if (process.env.JAVA_HOME) add(process.env.JAVA_HOME);
  const roots = process.platform === 'win32'
    ? ['Java', 'Eclipse Adoptium', 'Eclipse Foundation', 'Microsoft', 'Zulu', 'Amazon Corretto', 'BellSoft', 'Semeru', 'OpenJDK']
      .flatMap((v) => [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean).map((pf) => path.join(pf, v)))
    : ['/usr/lib/jvm', '/Library/Java/JavaVirtualMachines'];
  roots.push(path.join(os.homedir(), '.jdks'));
  for (const root of roots) {
    let names = [];
    try { names = fs.readdirSync(root); } catch { continue; }
    names.sort().reverse(); // newest version first
    for (const n of names) {
      add(path.join(root, n));
      add(path.join(root, n, 'Contents', 'Home'));
    }
  }
  return out;
}

let cached;
/** A Java home with jdk.attach, or null. */
function findJdk({ needJavac = false } = {}) {
  if (!needJavac && cached !== undefined) return cached;
  const found = candidates().find((h) => hasAttach(h) && (!needJavac || hasJavac(h))) || null;
  if (!needJavac) cached = found;
  return found;
}

function javaBin(home, tool = 'java') { return path.join(home, 'bin', `${tool}${exe}`); }

/** Which client a Java command line belongs to, or null if it is not Minecraft 1.8.9. */
function classify(cmd) {
  if (!cmd || !/1\.8\.9|v1_8\b|\b1\.8\b/.test(cmd)) return null;
  if (/moonsworth|lunarclient|ichor|genesis/i.test(cmd)) return /1\.8\.9|v1_8|--version 1\.8\b/.test(cmd) ? 'Lunar' : null;
  if (!/--version\s+"?[^\s"]*1\.8\.9/.test(cmd) && !/versions[\\/][^\\/]*1\.8\.9/.test(cmd)) return null;
  if (/launchwrapper|fml|forge/i.test(cmd)) return 'Forge';
  if (/net\.minecraft\.client\.main\.Main/.test(cmd)) return 'Vanilla';
  return 'Minecraft';
}

/** Running Minecraft 1.8.9 games: [{pid, client}]. Windows only for now. */
function listGames() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') return resolve([]);
    const ps = "Get-CimInstance Win32_Process -Filter \"Name='javaw.exe' or Name='java.exe'\" | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress";
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 15000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
      if (err || !stdout.trim()) return resolve([]);
      let rows;
      try { rows = JSON.parse(stdout); } catch { return resolve([]); }
      if (!Array.isArray(rows)) rows = [rows];
      const games = [];
      for (const r of rows) {
        const client = classify(r.CommandLine || '');
        if (client) games.push({ pid: r.ProcessId, client });
      }
      resolve(games);
    });
  });
}

module.exports = { findJdk, javaBin, hasAttach, classify, listGames, candidates };
