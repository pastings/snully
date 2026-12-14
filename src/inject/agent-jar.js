'use strict';
// The bytes of snully-agent.jar (built by npm run agent). Snully.exe replaces this module
// with the jar embedded, so nothing is read from disk there.
const fs = require('fs');
const path = require('path');

const JAR = path.join(__dirname, '..', '..', 'agent', 'dist', 'snully-agent.jar');

module.exports = () => { try { return fs.readFileSync(JAR); } catch { return null; } };
