'use strict';
// Static files of the (optional) browser settings page. The Snully.exe build replaces this
// module with the same files embedded, so nothing is read from disk there.
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, 'public');

module.exports = (name) => fs.readFileSync(path.join(DIR, name));
