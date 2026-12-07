"use strict";
/* Tiny JSON-file store with serialized, atomic read-modify-write cycles. */
const fs = require("fs");
const path = require("path");

class Store {
  constructor(file, defaults) {
    this.file = file;
    this.tmp = file + ".tmp";
    this.bak = file + ".bak";
    this.bakTmp = this.bak + ".tmp";
    this.chain = Promise.resolve();
    this.sourceFile = null;
    this.data = this._load(defaults);
  }

  _load(defaults) {
    const failures = [];
    for (const f of [this.file, this.bak]) {
      try {
        const data = JSON.parse(fs.readFileSync(f, "utf8"));
        if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("expected a JSON object");
        this.sourceFile = f;
        return data;
      } catch (e) {
        if (e.code !== "ENOENT") failures.push(`${f}: ${e.message}`);
      }
    }
    if (failures.length) {
      throw new Error(`Refusing to initialize an empty data store because existing state could not be read. ${failures.join("; ")}`);
    }
    return defaults ? structuredClone(defaults) : {};
  }

  _persist(previous) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.tmp, JSON.stringify(this.data));
    if (this.sourceFile) {
      fs.writeFileSync(this.bakTmp, JSON.stringify(previous));
      fs.renameSync(this.bakTmp, this.bak);
    }
    fs.renameSync(this.tmp, this.file);
    this.sourceFile = this.file;
  }

  /** Run fn(data) with exclusive access; resolves with fn's return value once saved. */
  update(fn) {
    const run = () => {
      const previous = this.data;
      const next = structuredClone(previous);
      const out = fn(next);
      this.data = next;
      try {
        this._persist(previous);
        return out;
      } catch (e) {
        this.data = previous;
        throw e;
      }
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
