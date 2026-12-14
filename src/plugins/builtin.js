'use strict';
// The built-in plugins, required statically so they are part of the Snully.exe bundle.
// Order does not matter: the plugin manager sorts by dependencies.
module.exports = {
  'player-stats': () => require('../../plugins/player-stats'),
  'cheater-tags': () => require('../../plugins/cheater-tags'),
  blacklist: () => require('../../plugins/blacklist'),
  nicks: () => require('../../plugins/nicks'),
  bedwars: () => require('../../plugins/bedwars'),
  'queue-stats': () => require('../../plugins/queue-stats'),
  'item-alerts': () => require('../../plugins/item-alerts'),
  behavior: () => require('../../plugins/behavior'),
  party: () => require('../../plugins/party'),
  network: () => require('../../plugins/network'),
  'streamer-mode': () => require('../../plugins/streamer-mode'),
  'custom-rank': () => require('../../plugins/custom-rank'),
  emotes: () => require('../../plugins/emotes'),
  utilities: () => require('../../plugins/utilities'),
  encounters: () => require('../../plugins/encounters'),
  progress: () => require('../../plugins/progress'),
};
