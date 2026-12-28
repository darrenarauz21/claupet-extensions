"use strict";
// Lee un archivo .env y agrupa sus variables en entradas por prefijo: OPENAI_API_KEY y OPENAI_ORG van juntas en la
// entrada OPENAI; una variable sin compañeras queda sola, con su nombre. Los campos conservan el nombre de la variable,
// así se pueden volver a poner en el entorno tal cual.

const LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/;
const ESCAPES = { n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" };

/** Las variables del texto de un .env, en orden: [{name, value}]. */
function parse(text) {
  const vars = [];
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = LINE.exec(lines[i]);
    if (!m) continue;
    let raw = m[2];
    let value;
    if (raw.startsWith('"')) {
      // Entre comillas dobles puede seguir en las líneas de abajo y lleva escapes.
      while (!/(^|[^\\])"\s*(#.*)?$/.test(raw.slice(1)) && i + 1 < lines.length) raw += "\n" + lines[++i];
      value = raw.slice(1, raw.lastIndexOf('"')).replace(/\\(.)/g, (all, c) => ESCAPES[c] ?? all);
    } else if (raw.startsWith("'")) {
      value = raw.slice(1, raw.lastIndexOf("'") > 0 ? raw.lastIndexOf("'") : undefined);
    } else {
      value = raw.replace(/\s+#.*$/, "").trim();
    }
    vars.push({ name: m[1], value });
  }
  return vars;
}

const prefixOf = (name) => (name.includes("_", 1) ? name.slice(0, name.indexOf("_", 1)) : name);

/** El tipo que mejor le queda a un valor. */
function typeOf(value) {
  if (value.includes("\n")) return "multiline";
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return "url";
  return "text";
}

/** Agrupa las variables: [{name, fields: [{name, type, value}]}]. */
function group(all) {
  // Si una variable se repite, vale la última.
  const vars = [...new Map(all.map((v) => [v.name, v])).values()];
  const count = new Map();
  for (const v of vars) count.set(prefixOf(v.name), (count.get(prefixOf(v.name)) ?? 0) + 1);
  const entries = new Map();
  for (const v of vars) {
    const name = count.get(prefixOf(v.name)) > 1 ? prefixOf(v.name) : v.name;
    if (!entries.has(name)) entries.set(name, []);
    entries.get(name).push({ name: v.name, type: typeOf(v.value), value: v.value });
  }
  return [...entries].map(([name, fields]) => ({ name, fields }));
}

module.exports = { parse, group };
