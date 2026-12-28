"use strict";
// Los códigos de verificación de un solo uso (TOTP, RFC 6238), calculados aquí con la clave que da cada sitio.
const crypto = require("crypto");

const SECRET = /^[A-Z2-7]{16,}=*$/;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const ALGORITHMS = ["SHA1", "SHA256", "SHA512"];
const DEFAULTS = { algorithm: "SHA1", digits: 6, period: 30 };
const DIGITS = { min: 6, max: 8 };
const PERIOD = { min: 5, max: 300 };

const clean = (secret) => String(secret ?? "").replace(/[\s-]/g, "").toUpperCase();

/** La clave y cómo se usa, de un texto en base32 o una dirección otpauth://totp/. Null si no es ninguna. */
function parse(text) {
  const value = String(text ?? "").trim();
  if (!/^otpauth:/i.test(value)) return SECRET.test(clean(value)) ? { ...DEFAULTS, secret: clean(value) } : null;
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const given = (name, fallback) => Number(url.searchParams.get(name) ?? fallback);
  const spec = {
    secret: clean(url.searchParams.get("secret")),
    algorithm: (url.searchParams.get("algorithm") ?? DEFAULTS.algorithm).toUpperCase().replace("-", ""),
    digits: given("digits", DEFAULTS.digits), period: given("period", DEFAULTS.period),
  };
  const within = (n, { min, max }) => Number.isInteger(n) && n >= min && n <= max;
  return url.host.toLowerCase() === "totp" && SECRET.test(spec.secret) && ALGORITHMS.includes(spec.algorithm) && within(spec.digits, DIGITS) && within(spec.period, PERIOD) ? spec : null;
}

function base32(text) {
  const out = [];
  let buffer = 0;
  let bits = 0;
  for (const c of text.replace(/=+$/, "")) {
    buffer = ((buffer << 5) | ALPHABET.indexOf(c)) & 0xfff;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 255);
    }
  }
  return Buffer.from(out);
}

/** El código de ahora, los segundos que le quedan y cuánto dura cada uno. */
function code(text, time) {
  const { secret, algorithm, digits, period } = parse(text);
  const seconds = Math.floor(time / 1000);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(seconds / period)));
  const hash = crypto.createHmac(algorithm, base32(secret)).update(counter).digest();
  const number = hash.readUInt32BE(hash[hash.length - 1] & 15) & 0x7fffffff;
  return { value: String(number % 10 ** digits).padStart(digits, "0"), left: period - (seconds % period), period };
}

module.exports = { parse, code };
