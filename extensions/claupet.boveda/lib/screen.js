"use strict";
// Lo que pide la pantalla de la Bóveda (ui/index.html) dentro de Claupet Console. Del otro lado está la persona, no un
// agente: lo que cambia aquí no pregunta en la isla. Los valores entran pero no salen: ninguna respuesta lleva uno.
const fs = require("fs");
const dotenv = require("./dotenv");
const { VaultError, TYPES } = require("./vault");

const DAY_MS = 24 * 60 * 60 * 1000;
// Desde cuándo se avisa que vence, cuántos usos se muestran y en cuántos del registro se buscan.
const EXPIRY_DAYS = 14;
const USES = { shown: 8, read: 2000 };
const METHODS = { list, detail, create, replace, policy, import: importEnv };

async function answer(broker, method, params) {
  if (!Object.hasOwn(METHODS, method)) throw new VaultError(`Unknown request: ${method}`);
  return METHODS[method](broker, params);
}

/** Los días que faltan para que venza (0: ya venció); null si no vence pronto. */
function daysLeft(broker, entry) {
  if (!entry.expires) return null;
  const days = Math.ceil((new Date(entry.expires).getTime() - broker.now().getTime()) / DAY_MS);
  return days <= EXPIRY_DAYS ? Math.max(0, days) : null;
}

function list(broker) {
  return { entries: broker.vault().list().map((e) => ({ name: e.name, description: e.description, days: daysLeft(broker, e) })) };
}

function detail(broker, { name }) {
  const wanted = String(name ?? "").toLowerCase();
  const entry = broker.vault().list().find((e) => e.name.toLowerCase() === wanted);
  if (!entry) throw new VaultError(broker.say("Esa clave ya no está.", "That secret is gone."));
  const uses = broker.log.recent(USES.read).filter((u) => String(u.entry ?? "").toLowerCase() === wanted).slice(0, USES.shown)
    .map((u) => ({ time: u.time, client: u.client, action: u.action, what: u.what ?? null, result: u.result }));
  return { name: entry.name, description: entry.description, days: daysLeft(broker, entry), fields: entry.fields, hosts: entry.hosts, policy: entry.policy, uses };
}

/** Una clave nueva con un campo, que se llama como ella: así sirve también de variable de entorno. */
function create(broker, { name, value }) {
  const vault = broker.vault();
  const called = String(name ?? "").trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(called))
    throw new VaultError(broker.say("El nombre lleva letras, números, puntos, guiones o guiones bajos, hasta 64.", "The name takes letters, digits, dots, dashes or underscores, up to 64."));
  if (vault.find(called)) throw new VaultError(broker.say("Ya hay una clave con ese nombre.", "There is already a secret with that name."));
  const field = called.toUpperCase().replace(/[.-]/g, "_").replace(/^(?=\d)/, "_").slice(0, 64);
  const text = checked(broker, value, "text");
  vault.create({ name: called, fields: [{ name: field, type: "text", value: text }] });
  vault.save();
  return { name: called };
}

/** Un valor nuevo en un campo que ya está. El de un archivo se elige con el diálogo del sistema. */
async function replace(broker, { name, field, value }) {
  const vault = broker.vault();
  const spec = Object.hasOwn(vault.entry(name).fields, String(field)) ? vault.entry(name).fields[field] : null;
  if (!spec) throw new VaultError(broker.say("Ese campo ya no está.", "That field is gone."));
  let next;
  if (spec.type === "file") {
    const file = await pick(broker, broker.say(`Archivo para ${field}`, `File for ${field}`));
    if (!file) return { name, cancelled: true };
    next = read(broker, file);
  } else next = checked(broker, value, spec.type);
  try {
    vault.update(name, { set: [{ name: field, type: spec.type, value: next }] });
  } catch (e) {
    throw e instanceof VaultError ? new VaultError(broker.say("Ese valor no sirve para este tipo de campo.", "That value does not fit this kind of field.")) : e;
  }
  vault.save();
  return { name };
}

function policy(broker, { name, policy: wanted }) {
  const vault = broker.vault();
  vault.update(name, { policy: wanted });
  vault.save();
  return { name };
}

/** Las variables de un .env que elige la persona. Lo que ya estaba no se toca. */
async function importEnv(broker) {
  const file = await pick(broker, broker.say("Elija un .env", "Choose a .env"));
  if (!file) return { cancelled: true };
  const groups = dotenv.group(dotenv.parse(read(broker, file).toString("utf8")));
  if (!groups.length) throw new VaultError(broker.say("Ese archivo no tiene variables.", "That file has no variables."));
  const vault = broker.vault();
  const fresh = groups.filter((g) => !vault.find(g.name));
  if (!fresh.length) throw new VaultError(broker.say("Las claves de ese archivo ya estaban.", "The secrets in that file were already here."));
  for (const g of fresh) vault.create({ name: g.name, fields: g.fields });
  vault.save();
  return { name: fresh[0].name, added: fresh.length };
}

function checked(broker, value, type) {
  if (typeof value !== "string" || !value) throw new VaultError(broker.say("Falta el valor.", "The value is missing."));
  if (value.length > TYPES[type]) throw new VaultError(broker.say(`El valor pasa de ${TYPES[type]} caracteres.`, `The value is longer than ${TYPES[type]} characters.`));
  return value;
}

async function pick(broker, title) {
  return (await broker.host.call("files/pick", { title, multiple: false }))?.files?.[0] ?? null;
}

function read(broker, file) {
  if (fs.statSync(file).size > TYPES.file) throw new VaultError(broker.say("Ese archivo pesa demasiado.", "That file is too large."));
  return fs.readFileSync(file);
}

module.exports = { answer };
