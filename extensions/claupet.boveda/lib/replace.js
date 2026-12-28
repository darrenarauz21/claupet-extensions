"use strict";
const fs = require("fs");

const TRIES = 10;
const PAUSE_MS = 50;

/** Pone un archivo en el lugar de otro. En Windows, un antivirus o un respaldo que lo esté leyendo lo impide por un momento. */
function replaceFile(from, to) {
  for (let tries = TRIES; ; tries--) {
    try {
      return fs.renameSync(from, to);
    } catch (e) {
      if (tries === 1 || !["EPERM", "EACCES", "EBUSY"].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, PAUSE_MS);
    }
  }
}

module.exports = { replaceFile };
