'use strict';
const os = require('os');
const path = require('path');
const fs = require('fs');

/** Root data directory. Override with SNULLY_HOME. */
function home() {
  return process.env.SNULLY_HOME || path.join(os.homedir(), '.snully');
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const paths = {
  home,
  config: () => path.join(home(), 'config.json'),
  authCache: () => ensureDir(path.join(home(), 'auth')),
  pluginData: () => ensureDir(path.join(home(), 'data')),
  pluginConfig: () => ensureDir(path.join(home(), 'plugin-config')),
  userPlugins: () => ensureDir(path.join(home(), 'plugins')),
  logs: () => ensureDir(path.join(home(), 'logs')),
  builtinPlugins: () => path.join(__dirname, '..', '..', 'plugins'),
  ensureDir,
};

module.exports = paths;
