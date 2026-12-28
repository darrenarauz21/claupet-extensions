"use strict";
// El registro de uso: quién (el agente), en qué sesión y carpeta, qué hizo, sobre qué entrada y campos, para qué y cómo
// salió. Nunca un valor. Una línea JSON por uso, en registro-uso.jsonl. No crece sin fin: lo que pasa de los días que
// eligió la persona, o de los últimos MAX usos, se borra solo.
const fs = require("fs");
const path = require("path");
const { replaceFile } = require("./replace");

const FILE = "registro-uso.jsonl";
const MAX = 500;
// De los que fallaron sin que la persona contestara se guardan menos: si no, un agente que falla sin parar sacaría a los demás.
const MAX_FAILED = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

const readable = (line) => {
  try {
    const record = JSON.parse(line);
    return Number.isNaN(Date.parse(record?.time)) ? null : record;
  } catch {
    return null; // una línea que un corte dejó a medias
  }
};

class UsageLog {
  /** `days`: cuántos días se guardan ahora. */
  constructor(folder, now = () => new Date(), days = () => 365) {
    this.file = path.join(folder, FILE);
    this.now = now;
    this.days = days;
    this.records = null;
  }

  /** Lo guardado, del más viejo al más nuevo. Las versiones anteriores partían el archivo en dos: aquí se juntan. */
  load() {
    if (this.records) return;
    const old = `${this.file}.1`;
    const lines = (file) => {
      try {
        return fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
      } catch (e) {
        if (e.code === "ENOENT") return [];
        throw e;
      }
    };
    const before = lines(old);
    const all = [...before, ...lines(this.file)];
    this.records = all.map(readable).filter(Boolean);
    if (before.length || this.records.length < all.length) this.rewrite();
    fs.rmSync(old, { force: true });
  }

  rewrite() {
    const temp = `${this.file}.tmp`;
    fs.writeFileSync(temp, this.records.map((r) => `${JSON.stringify(r)}\n`).join(""), { mode: 0o600 });
    replaceFile(temp, this.file);
  }

  /** Cuántos usos se borrarían guardando solo `days` días. */
  older(days) {
    this.load();
    const limit = this.now().getTime() - days * DAY_MS;
    return this.records.filter((r) => Date.parse(r.time) < limit).length;
  }

  /** Borra lo que pasó de los límites. */
  prune() {
    this.load();
    const limit = this.now().getTime() - this.days() * DAY_MS;
    let failed = 0;
    const kept = [...this.records].reverse().filter((r) => Date.parse(r.time) >= limit && (r.result !== "error" || ++failed <= MAX_FAILED))
      .slice(0, MAX).reverse();
    if (kept.length === this.records.length) return;
    this.records = kept;
    try {
      this.rewrite();
    } catch (e) {
      // Lo que hizo el agente ya se hizo y ya se anotó: el archivo se recorta la próxima vez que se lea.
      console.error(`usage log: ${e.message}`);
    }
  }

  write(record) {
    this.load();
    const made = { time: this.now().toISOString(), ...record };
    this.records.push(made);
    fs.appendFileSync(this.file, `${JSON.stringify(made)}\n`, { mode: 0o600 });
    this.prune();
  }

  /** Los usos guardados, del más nuevo al más viejo. */
  all() {
    this.prune();
    return [...this.records].reverse();
  }

  clear() {
    this.records = [];
    fs.rmSync(`${this.file}.1`, { force: true });
    this.rewrite();
  }
}

module.exports = { UsageLog, MAX };
