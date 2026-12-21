"use strict";
// El registro de uso: quién (el agente), en qué sesión y carpeta, qué hizo, sobre qué entrada y campos, para qué y cómo
// salió. Nunca un valor. Una línea JSON por uso, en registro-uso.jsonl; al pasar de 1 MB, lo anterior va a .1.
const fs = require("fs");
const path = require("path");

const FILE = "registro-uso.jsonl";
const MAX_BYTES = 1024 * 1024;

class UsageLog {
  constructor(folder, now = () => new Date()) {
    this.file = path.join(folder, FILE);
    this.now = now;
  }

  write(record) {
    try {
      if (fs.statSync(this.file).size > MAX_BYTES) fs.renameSync(this.file, `${this.file}.1`);
    } catch (e) {
      if (e.code !== "ENOENT") throw e;
    }
    fs.appendFileSync(this.file, JSON.stringify({ time: this.now().toISOString(), ...record }) + "\n", { mode: 0o600 });
  }

  /** Los últimos `count` usos, del más nuevo al más viejo. */
  recent(count) {
    let text;
    try {
      text = fs.readFileSync(this.file, "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return [];
      throw e;
    }
    return text.split("\n").filter(Boolean).slice(-count).reverse().map((line) => JSON.parse(line));
  }
}

module.exports = { UsageLog };
