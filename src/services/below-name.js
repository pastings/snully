'use strict';

const OBJECTIVE = 'snully_bn';

/**
 * A number under player nametags, using the 1.8 "below name" scoreboard slot.
 *
 * In 1.8 nametags can only be extended through scoreboard teams (shared by every team member,
 * 16 characters) or the below-name objective (one integer + a label for everyone). Snully uses
 * the latter, and only while the server is not using that slot itself — when Hypixel shows
 * something there (for example health in a game), Snully steps aside and comes back after.
 */
class BelowName {
  constructor(app) {
    this.app = app;
    this.owner = null;
    this.label = '';
    this.scores = new Map(); // player name -> value
    this.created = false;
    this.serverObjective = null; // what the server shows in slot 2, if anything
    this.timer = null;
  }

  install(pipeline, bus) {
    pipeline.add('server', 'scoreboard_display_objective', (p) => {
      if (p.data.position !== 2) return;
      this.serverObjective = p.data.name || null;
      // Re-show ours only after the server's own packet has reached the client.
      if (!this.serverObjective && this.created) setImmediate(() => { if (!this.serverObjective && this.created) this._display(); });
    }, { owner: 'core:below-name' });
    bus.on('world:change', (e) => {
      // A new world means a new client scoreboard: everything has to be sent again.
      this.created = false;
      this.serverObjective = null;
      if (e.reason !== 'limbo') this._schedule();
    }, 'core:below-name');
    bus.on('session:leave', () => { this.created = false; this.serverObjective = null; }, 'core:below-name');
  }

  get active() { return !!this.owner; }

  /** Turn the line on for `owner` with a label (e.g. "✫"). Only one owner at a time. */
  enable(owner, label) {
    if (this.owner && this.owner !== owner) throw new Error(`The below-name line is in use by ${this.owner}`);
    this.owner = owner;
    this.label = label;
    if (this.created) this._write('scoreboard_objective', { name: OBJECTIVE, action: 2, displayText: label, type: 'integer' });
    else this._schedule();
  }

  disable(owner) {
    if (this.owner !== owner) return;
    if (this.created) this._write('scoreboard_objective', { name: OBJECTIVE, action: 1 });
    this.owner = null;
    this.created = false;
    this.scores.clear();
  }

  set(name, value) {
    if (!this.owner) return;
    const v = Math.max(0, Math.floor(Number(value) || 0));
    if (this.scores.get(name) === v) return;
    this.scores.set(name, v);
    if (this.created) this._write('scoreboard_score', { itemName: name, action: 0, scoreName: OBJECTIVE, value: v });
  }

  remove(name) {
    if (!this.scores.delete(name) || !this.created) return;
    this._write('scoreboard_score', { itemName: name, action: 1, scoreName: OBJECTIVE });
  }

  _schedule() {
    clearTimeout(this.timer);
    if (!this.owner) return;
    // Let the server set up its own scoreboard first so we can see whether slot 2 is taken.
    this.timer = setTimeout(() => this._create(), 1500);
  }

  _create() {
    const s = this.app.session;
    if (!this.owner || !s || !s.isPlaying || this.created) return;
    this._write('scoreboard_objective', { name: OBJECTIVE, action: 0, displayText: this.label, type: 'integer' });
    this.created = true;
    for (const [name, v] of this.scores) this._write('scoreboard_score', { itemName: name, action: 0, scoreName: OBJECTIVE, value: v });
    if (!this.serverObjective) this._display();
  }

  _display() {
    this._write('scoreboard_display_objective', { position: 2, name: OBJECTIVE });
  }

  _write(name, data) {
    const s = this.app.session;
    if (s && s.isPlaying && s.client.state === 'play') s.client.write(name, data);
  }
}

module.exports = { BelowName, OBJECTIVE };
