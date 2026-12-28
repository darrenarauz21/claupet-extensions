"use strict";
// El respaldo de la Bóveda (.keyward): ["KWBV0001"][sal:32][lo sellado], con la llave sacada de la frase de paso (scrypt).
// Lleva las entradas con sus permisos y sus contraseñas anteriores, la papelera y las carpetas; no lleva el historial de
// usos, el PIN ni los códigos de recuperación.
const crypto = require("crypto");
const { promisify } = require("util");
const cipher = require("./cipher");

const scrypt = promisify(crypto.scrypt);
const MAGIC = Buffer.from("KWBV0001", "ascii");
const SALT_BYTES = 32;
const HEADER = MAGIC.length + SALT_BYTES;
// Es parte del formato: cambiarlo pide otro MAGIC.
const COST = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
const ASSOCIATED = "claupet.boveda/backup/1";
const MAX_BYTES = 256 * 1024 * 1024;
const MIN_PHRASE = 12;

const clean = (phrase) => String(phrase ?? "").normalize("NFKC");
const acceptable = (phrase) => clean(phrase).trim().length >= MIN_PHRASE;
const isBackup = (bytes) => bytes.length > HEADER && bytes.subarray(0, MAGIC.length).equals(MAGIC);

async function seal(phrase, content) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const key = await scrypt(clean(phrase), salt, 32, COST);
  try {
    return Buffer.concat([MAGIC, salt, cipher.seal(key, Buffer.from(JSON.stringify(content), "utf8"), ASSOCIATED)]);
  } finally {
    key.fill(0);
  }
}

/** Lo que lleva el respaldo, o null si la frase no lo abre. */
async function open(bytes, phrase) {
  const key = await scrypt(clean(phrase), bytes.subarray(MAGIC.length, HEADER), 32, COST);
  try {
    return JSON.parse(cipher.open(key, bytes.subarray(HEADER), ASSOCIATED).toString("utf8"));
  } catch (e) {
    if (e instanceof cipher.IntegrityError) return null;
    throw e;
  } finally {
    key.fill(0);
  }
}

module.exports = { MAX_BYTES, acceptable, isBackup, seal, open };
