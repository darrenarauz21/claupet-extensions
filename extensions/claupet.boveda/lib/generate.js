"use strict";
// Generadores y fortaleza, traídos de Keyward.Core (PasswordGenerator, ApiKeyGenerator y PasswordStrengthEvaluator).
// Todo sale del generador seguro del sistema (crypto.randomInt y randomBytes).
const crypto = require("crypto");

const PASSWORD = { min: 4, max: 128, length: 24 };
const TOKEN = { minBytes: 16, maxBytes: 64, bytes: 32, maxPrefix: 32 };
// Sin los que se confunden al leer: l, I, O, 0 y 1.
const SETS = {
  lower: "abcdefghijkmnopqrstuvwxyz",
  upper: "ABCDEFGHJKLMNPQRSTUVWXYZ",
  digits: "23456789",
  symbols: "!@#$%^&*()-_=+[]{};:,.?/",
};
// Crockford: sin I, L, O ni U.
const BASE32 = "ABCDEFGHJKMNPQRSTVWXYZ0123456789";
const FORMATS = ["base64url", "hex", "base32"];

const clamp = (value, min, max, fallback) => (Number.isInteger(value) ? Math.min(max, Math.max(min, value)) : fallback);
const pick = (set) => set[crypto.randomInt(set.length)];

/** Una contraseña con al menos un carácter de cada grupo, mezclada. Devuelve el valor y sus bits de azar. */
function password({ length, symbols = true } = {}) {
  const n = clamp(length, PASSWORD.min, PASSWORD.max, PASSWORD.length);
  const sets = [SETS.lower, SETS.upper, SETS.digits, ...(symbols ? [SETS.symbols] : [])];
  const alphabet = sets.join("");
  const chars = sets.slice(0, n).map(pick);
  while (chars.length < n) chars.push(pick(alphabet));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return { value: chars.join(""), bits: Math.round(n * Math.log2(alphabet.length)) };
}

function base32(bytes) {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const b of bytes) {
    buffer = ((buffer << 8) | b) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32[(buffer >> bits) & 31];
    }
  }
  return bits > 0 ? out + BASE32[(buffer << (5 - bits)) & 31] : out;
}

/** Una clave de máquina: no se escribe a mano, así que todo el largo va al azar. `bytes` es el azar, no los caracteres. */
function token({ bytes, format = "base64url", prefix = "" } = {}) {
  if (!FORMATS.includes(format)) throw new RangeError(`format must be one of: ${FORMATS.join(", ")}.`);
  const material = crypto.randomBytes(clamp(bytes, TOKEN.minBytes, TOKEN.maxBytes, TOKEN.bytes));
  const body = format === "hex" ? material.toString("hex") : format === "base32" ? base32(material) : material.toString("base64url");
  return { value: String(prefix).slice(0, TOKEN.maxPrefix) + body, bits: material.length * 8 };
}

const COMMON = ["password", "qwerty", "asdf", "1234", "abcd", "letmein", "admin", "welcome", "iloveyou", "monkey",
  "dragon", "master", "contrasena"];
// Bits por debajo de los cuales cae cada nivel, de menos a más.
const LEVELS = [[28, "very-weak"], [44, "weak"], [64, "fair"], [90, "strong"]];

/** Cuánto cuesta adivinar un valor escrito por alguien: una guía, no una base de filtraciones. */
function strength(value) {
  const chars = [...String(value ?? "")];
  if (!chars.length) return { level: "empty", bits: 0, weaknesses: [] };
  const has = { lower: false, upper: false, digit: false, symbol: false, other: false };
  for (const c of chars) {
    if (/\p{Ll}/u.test(c)) has.lower = true;
    else if (/\p{Lu}/u.test(c)) has.upper = true;
    else if (/\p{Nd}/u.test(c)) has.digit = true;
    else if (c.codePointAt(0) < 128) has.symbol = true;
    else has.other = true;
  }
  const size = (has.lower ? 26 : 0) + (has.upper ? 26 : 0) + (has.digit ? 10 : 0) + (has.symbol ? 33 : 0) + (has.other ? 100 : 0);
  let bits = chars.length * Math.log2(Math.max(size, 2));
  const weaknesses = [];
  const penalize = (weak, name, factor) => {
    if (!weak) return;
    weaknesses.push(name);
    bits *= factor;
  };
  penalize(chars.length < 12, "too-short", 0.75);
  penalize(Object.values(has).filter(Boolean).length === 1, "single-character-set", 0.8);
  penalize(chars.some((c, i) => i >= 2 && c === chars[i - 1] && c === chars[i - 2]), "repeated-characters", 0.7);
  penalize(hasSequence(chars), "sequential-characters", 0.7);
  const lower = chars.join("").toLowerCase();
  penalize(COMMON.some((p) => lower.includes(p)), "common-pattern", 0.45);
  const level = LEVELS.find(([limit]) => bits < limit)?.[1] ?? "very-strong";
  return { level, bits: Math.round(bits * 10) / 10, weaknesses };
}

function hasSequence(chars) {
  let up = 1;
  let down = 1;
  for (let i = 1; i < chars.length; i++) {
    const delta = chars[i].codePointAt(0) - chars[i - 1].codePointAt(0);
    up = delta === 1 ? up + 1 : 1;
    down = delta === -1 ? down + 1 : 1;
    if (up >= 4 || down >= 4) return true;
  }
  return false;
}

module.exports = { FORMATS, password, token, strength };
