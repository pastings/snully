'use strict';
// Lunar starts the game with loading into it switched off, so in Internal mode Snully adds itself to
// Lunar's own "JVM Arguments" setting (Lunar launcher → Settings), which loads it as the game starts.
// The setting lives in ~/.lunarclient/settings/launcher.json as settings.jvmArgs (one line of text).
const fs = require('fs');
const os = require('os');
const path = require('path');

function settingsFile() {
  return process.env.SNULLY_LUNAR_SETTINGS || path.join(os.homedir(), '.lunarclient', 'settings', 'launcher.json');
}

/** Same layout as Lunar wrote it (compact or indented). */
function stringify(json, raw) {
  const m = /^\{\s*\n([ \t]+)"/.exec(raw);
  return m ? JSON.stringify(json, null, m[1]) : JSON.stringify(json);
}

/** Split a JVM argument line, keeping "quoted parts" together. */
function splitArgs(line) {
  return (String(line || '').match(/"[^"]*"|\S+/g) || []);
}

const isSnully = (a) => /-javaagent:.*snully-agent[^\\/]*\.jar/i.test(a.replace(/"/g, ''));

/**
 * Make sure Lunar's JVM arguments load Snully (replacing an older Snully entry, keeping everything else).
 * @returns {{ status: 'added'|'present'|'no-lunar'|'error', file, error? }}
 */
function ensureJavaAgent(arg) {
  const file = settingsFile();
  if (!fs.existsSync(file)) return { status: 'no-lunar', file };
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const json = JSON.parse(raw);
    json.settings = json.settings || {};
    const before = typeof json.settings.jvmArgs === 'string' ? json.settings.jvmArgs : '';
    const parts = splitArgs(before);
    if (parts.includes(arg) && parts.filter(isSnully).length === 1) return { status: 'present', file };
    const next = [...parts.filter((a) => !isSnully(a)), arg].join(' ');
    // One backup of the user's file as it was before Snully first touched it.
    const backup = `${file}.before-snully`;
    if (!fs.existsSync(backup)) fs.writeFileSync(backup, raw);
    json.settings.jvmArgs = next;
    const tmp = `${file}.snully-tmp`;
    fs.writeFileSync(tmp, stringify(json, raw));
    fs.renameSync(tmp, file);
    return { status: 'added', file };
  } catch (err) {
    return { status: 'error', file, error: err.message };
  }
}

/** Take Snully back out of Lunar's JVM arguments. */
function removeJavaAgent() {
  const file = settingsFile();
  if (!fs.existsSync(file)) return { status: 'no-lunar', file };
  try {
    const json = JSON.parse(fs.readFileSync(file, 'utf8'));
    const before = (json.settings && json.settings.jvmArgs) || '';
    const parts = splitArgs(before);
    if (!parts.some(isSnully)) return { status: 'absent', file };
    json.settings.jvmArgs = parts.filter((a) => !isSnully(a)).join(' ');
    const tmp = `${file}.snully-tmp`;
    fs.writeFileSync(tmp, stringify(json, fs.readFileSync(file, 'utf8')));
    fs.renameSync(tmp, file);
    return { status: 'removed', file };
  } catch (err) {
    return { status: 'error', file, error: err.message };
  }
}

module.exports = { ensureJavaAgent, removeJavaAgent, splitArgs, settingsFile };
