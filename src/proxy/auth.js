'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { Authflow, Titles } = require('prismarine-auth');
const paths = require('../core/paths');

/**
 * Microsoft account sign-in for the upstream connection.
 * Tokens are cached by prismarine-auth per account under ~/.snully/auth/<name>,
 * never written to the config file or logs.
 */
class AuthManager {
  constructor(logger) {
    this.log = logger;
  }

  cacheDir(username) {
    const safe = String(username).replace(/[^A-Za-z0-9_]/g, '_');
    return path.join(paths.authCache(), safe);
  }

  hasCache(username) {
    try { return fs.readdirSync(this.cacheDir(username)).length > 0; } catch { return false; }
  }

  clear(username) {
    fs.rmSync(this.cacheDir(username), { recursive: true, force: true });
  }

  /**
   * Resolve a Minecraft access token + profile. `onCode` is called when the user
   * must complete a device-code sign-in in their browser.
   * @returns {Promise<{token: string, profile: {id: string, name: string}}>}
   */
  async login(username, onCode) {
    const flow = new Authflow(username, this.cacheDir(username), {
      authTitle: Titles.MinecraftNintendoSwitch,
      deviceType: 'Nintendo',
      flow: 'live',
    }, (code) => onCode && onCode(code));
    const res = await flow.getMinecraftJavaToken({ fetchProfile: true });
    if (!res.profile || res.profile.error) {
      throw new Error('This Microsoft account does not own Minecraft: Java Edition.');
    }
    return { token: res.token, profile: res.profile };
  }

  /** Build a minecraft-protocol `auth` function that uses an already obtained session. */
  static authFunction(session) {
    return (client, options) => {
      client.session = { accessToken: session.token, selectedProfile: session.profile, availableProfile: [session.profile] };
      client.username = session.profile.name;
      options.accessToken = session.token;
      options.haveCredentials = true;
      client.emit('session', client.session);
      options.connect(client);
    };
  }

  /** Open a URL in the user's browser without going through a shell. */
  static openBrowser(url) {
    if (process.env.SNULLY_NO_BROWSER || !/^https:\/\/[\w.-]+\//.test(url)) return;
    try {
      let child;
      if (process.platform === 'win32') child = spawn('rundll32', ['url.dll,FileProtocolHandler', url], { detached: true, stdio: 'ignore' });
      else if (process.platform === 'darwin') child = spawn('open', [url], { detached: true, stdio: 'ignore' });
      else child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
      child.on('error', () => {});
      child.unref();
    } catch { /* the link is also shown in chat */ }
  }
}

module.exports = { AuthManager };
