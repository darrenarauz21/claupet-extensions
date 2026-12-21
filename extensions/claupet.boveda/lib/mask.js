"use strict";
// Tapa en un texto los valores de la bóveda que se cuelen: tal cual y en las formas en que suelen aparecer (base64,
// hexadecimal, en una dirección). No detiene a quien los transforma a propósito; para eso está la aprobación de la
// persona antes de cada uso.

const MASK = "•••";
// Un valor más corto no se tapa: taparía medio texto.
const MIN_LENGTH = 4;

/** Una función que tapa en un texto los `values` dados. */
function masker(values) {
  const forms = new Set();
  for (const value of values) {
    if (typeof value !== "string" || value.length < MIN_LENGTH) continue;
    const bytes = Buffer.from(value, "utf8");
    const base64 = bytes.toString("base64");
    const hex = bytes.toString("hex");
    for (const form of [value, base64, base64.replace(/=+$/, ""), bytes.toString("base64url"), hex, hex.toUpperCase(), encodeURIComponent(value)]) {
      if (form.length >= MIN_LENGTH) forms.add(form);
    }
  }
  // Los largos primero: así un valor que contiene a otro se tapa entero.
  const ordered = [...forms].sort((a, b) => b.length - a.length);
  return (text) => ordered.reduce((out, form) => out.split(form).join(MASK), String(text ?? ""));
}

module.exports = { MASK, masker };
