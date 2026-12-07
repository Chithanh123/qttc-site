"use strict";
/* Tiny JSON-file store with serialized, atomic read-modify-write cycles. */
const fs = require("fs");
const path = require("path");

class Store {
  constructor(file, defaults) {
    this.file = file;
    this.tmp = file + ".tmp";
    this.bak = file + ".bak";
    this.chain = Promise.resolve();
    this.data = this._load(defaults);
  }

  _load(defaults) {
    for (const f of [this.file, this.bak]) {
      try {
        return JSON.parse(fs.readFileSync(f, "utf8"));
      } catch (e) {
        /* missing or corrupt: try the next candidate */
      }
    }
    return defaults ? structuredClone(defaults) : {};
  }

  _persist() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.tmp, JSON.stringify(this.data));
    try {
      if (fs.existsSync(this.file)) fs.copyFileSync(this.file, this.bak);
    } catch (e) {
      /* a missing backup is not fatal */
    }
    fs.renameSync(this.tmp, this.file);
  }

  /** Run fn(data) with exclusive access; resolves with fn's return value once saved. */
  update(fn) {
    const run = () => {
      const out = fn(this.data);
      this._persist();
      return out;
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  read() {
    return this.data;
  }
}

module.exports = { Store };
