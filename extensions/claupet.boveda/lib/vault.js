"use strict";
// La bóveda: entradas con campos libres, selladas en un solo archivo (boveda.json) de los datos de la extensión. Los
// valores solo existen descifrados en la memoria del broker; hacia los agentes sale la lista, nunca un valor.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const cipher = require("./cipher");

const SCHEMA = 1;
const FILE = "boveda.json";
const ASSOCIATED = "claupet.boveda/vault/1";
const LIMITS = { entries: 2000, fields: 64, hosts: 32, description: 400 };
// Los nombres de campo sirven también como variables de entorno.
const ENTRY_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const FIELD_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const HOST = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/;
// Lo que pasa con un uso: `ask` pide permiso a la persona y `allow` no.
const POLICIES = ["ask", "allow"];
// Tipo de campo y su largo máximo. En `file`, los bytes del archivo (se guardan en base64).
const TYPES = { text: 4096, multiline: 65536, json: 65536, file: 1048576, url: 2048, number: 64, totp: 512 };
const TOTP_SECRET = /^[A-Z2-7]{16,}=*$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Un pedido que no se puede cumplir: se le explica al agente tal cual. */
class VaultError extends Error {}

const fail = (message) => { throw new VaultError(message); };
const keyOf = (name) => name.toLowerCase();

/** Comprueba un valor según su tipo y devuelve cómo se guarda. `file` llega como Buffer. */
function checkValue(type, value, where) {
  if (type === "file") {
    if (!Buffer.isBuffer(value)) fail(`${where}: a file field takes a file path.`);
    if (value.length > TYPES.file) fail(`${where}: the file is larger than ${TYPES.file} bytes.`);
    return value.toString("base64");
  }
  if (typeof value !== "string") fail(`${where}: the value must be text.`);
  if (value.length > TYPES[type]) fail(`${where}: the value is longer than ${TYPES[type]} characters.`);
  switch (type) {
    case "text":
      if (/[\r\n]/.test(value)) fail(`${where}: text is a single line; use multiline.`);
      break;
    case "json":
      try { JSON.parse(value); } catch { fail(`${where}: the value is not valid JSON.`); }
      break;
    case "url":
      try { new URL(value); } catch { fail(`${where}: the value is not a valid URL.`); }
      break;
    case "number":
      if (!Number.isFinite(Number(value)) || !value.trim()) fail(`${where}: the value is not a number.`);
      break;
    case "totp":
      if (!isTotp(value)) fail(`${where}: a TOTP field takes a base32 secret or an otpauth://totp/ address.`);
      break;
  }
  return value;
}

function isTotp(value) {
  if (!value.startsWith("otpauth://")) return TOTP_SECRET.test(value.replace(/\s/g, "").toUpperCase());
  try {
    const url = new URL(value);
    return url.host === "totp" && TOTP_SECRET.test((url.searchParams.get("secret") ?? "").toUpperCase());
  } catch {
    return false;
  }
}

function checkHosts(hosts) {
  if (!Array.isArray(hosts) || hosts.length > LIMITS.hosts) fail(`hosts must be a list of up to ${LIMITS.hosts} hosts.`);
  return hosts.map((h) => {
    const host = String(h).trim().toLowerCase();
    if (!HOST.test(host)) fail(`"${h}" is not a host: use api.example.com or *.example.com.`);
    return host;
  });
}

function checkExpires(expires) {
  if (expires === null) return null;
  const date = new Date(expires);
  if (typeof expires !== "string" || Number.isNaN(date.getTime())) fail("expires must be a date such as 2027-06-30.");
  return date.toISOString();
}

function checkDescription(text) {
  if (typeof text !== "string" || text.length > LIMITS.description) fail(`description must be text of up to ${LIMITS.description} characters.`);
  return text;
}

class Vault {
  constructor(file, key, descriptor, entries, now) {
    this.file = file;
    this.key = key;
    this.descriptor = descriptor;
    this.entries = entries;
    this.now = now;
  }

  /** Abre la bóveda de `folder`; si no hay, crea una con una llave nueva protegida por `keystore`. */
  static open(folder, keystore, now = () => new Date()) {
    const file = path.join(folder, FILE);
    if (!fs.existsSync(file)) {
      const key = cipher.newKey();
      const vault = new Vault(file, key, keystore.protect(key), {}, now);
      vault.save();
      return vault;
    }
    const stored = JSON.parse(fs.readFileSync(file, "utf8"));
    if (stored.schema !== SCHEMA) fail(`The vault file has schema ${stored.schema}; this version reads ${SCHEMA}.`);
    const key = keystore.unprotect(stored.keystore);
    const entries = JSON.parse(cipher.open(key, Buffer.from(stored.payload, "base64"), ASSOCIATED).toString("utf8"));
    return new Vault(file, key, stored.keystore, entries, now);
  }

  /** Escribe todo de una vez: primero a un archivo aparte y después lo reemplaza, así un corte no la deja a medias. */
  save() {
    const payload = cipher.seal(this.key, Buffer.from(JSON.stringify(this.entries), "utf8"), ASSOCIATED);
    const text = JSON.stringify({ schema: SCHEMA, keystore: this.descriptor, payload: payload.toString("base64") }, null, 2);
    const temp = `${this.file}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(temp, text, { mode: 0o600 });
    fs.renameSync(temp, this.file);
  }

  get count() { return Object.keys(this.entries).length; }

  find(name) { return this.entries[keyOf(String(name ?? ""))]; }

  entry(name) { return this.find(name) ?? fail(`There is no entry "${name}". Call vault_list to see them.`); }

  /** Lo que ve un agente: nombres, tipos y fechas, sin valores. `query` busca en nombres y descripciones. */
  list(query = "") {
    const q = String(query).trim().toLowerCase();
    return Object.values(this.entries)
      .filter((e) => !q || [e.name, e.description, ...Object.keys(e.fields)].some((t) => t.toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((e) => ({
        name: e.name,
        description: e.description,
        fields: Object.entries(e.fields).map(([name, f]) => ({ name, type: f.type, set: f.value !== "", updated: f.updated })),
        hosts: e.hosts,
        policy: e.policy,
        expires: e.expires,
        expired: this.expired(e),
        updated: e.updated,
      }));
  }

  expired(entry) { return entry.expires !== null && new Date(entry.expires).getTime() <= this.now().getTime(); }

  /** Las entradas que ya vencieron o vencen dentro de `days` días. */
  expiring(days) {
    const limit = this.now().getTime() + days * DAY_MS;
    return Object.values(this.entries).filter((e) => e.expires !== null && new Date(e.expires).getTime() <= limit)
      .map((e) => ({ name: e.name, expires: e.expires, expired: this.expired(e) }));
  }

  /** Crea una entrada. `fields` es una lista de {name, type, value}; un campo sin valor queda para llenarse después. */
  create({ name, description = "", hosts = [], expires = null, policy = "ask", fields = [] }) {
    if (typeof name !== "string" || !ENTRY_NAME.test(name)) fail("name must be 1 to 64 letters, digits, dots, dashes or underscores.");
    if (this.find(name)) fail(`There is already an entry "${this.find(name).name}". Use vault_update_fields.`);
    if (this.count >= LIMITS.entries) fail(`The vault is full (${LIMITS.entries} entries).`);
    if (!POLICIES.includes(policy)) fail(`policy must be one of: ${POLICIES.join(", ")}.`);
    const stamp = this.now().toISOString();
    const entry = {
      id: crypto.randomUUID(), name, description: checkDescription(description), fields: {},
      hosts: checkHosts(hosts), expires: checkExpires(expires), policy, created: stamp, updated: stamp,
    };
    this.applyFields(entry, fields, []);
    this.entries[keyOf(name)] = entry;
    return entry;
  }

  /** Los campos con valor que `set` y `remove` cambiarían en una entrada: lo que hay que preguntarle a la persona. */
  replaced(name, set = [], remove = []) {
    const entry = this.find(name);
    if (!entry) return [];
    const touched = new Set([...set.map((f) => f.name), ...remove]);
    return Object.keys(entry.fields).filter((f) => touched.has(f) && entry.fields[f].value !== "");
  }

  /** Cambia una entrada: campos que pone o reemplaza (`set`), campos que quita (`remove`) y sus datos. */
  update(name, { set = [], remove = [], description, hosts, expires, policy }) {
    // Sobre una copia: si algo no vale, la entrada queda como estaba.
    const entry = structuredClone(this.entry(name));
    if (description !== undefined) entry.description = checkDescription(description);
    if (hosts !== undefined) entry.hosts = checkHosts(hosts);
    if (expires !== undefined) entry.expires = checkExpires(expires);
    if (policy !== undefined) entry.policy = POLICIES.includes(policy) ? policy : fail(`policy must be one of: ${POLICIES.join(", ")}.`);
    this.applyFields(entry, set, remove);
    entry.updated = this.now().toISOString();
    this.entries[keyOf(entry.name)] = entry;
    return entry;
  }

  /** Pone un solo campo, y crea la entrada si no existe. */
  put(name, field, type, value) {
    const spec = [{ name: field, type, value }];
    return this.find(name) ? this.update(name, { set: spec }) : this.create({ name, fields: spec });
  }

  applyFields(entry, set, remove) {
    if (!Array.isArray(set) || !Array.isArray(remove)) fail("fields, set and remove must be lists.");
    const stamp = this.now().toISOString();
    for (const f of remove) {
      if (!(f in entry.fields)) fail(`The entry "${entry.name}" has no field "${f}".`);
    }
    for (const f of set) {
      if (typeof f?.name !== "string" || !FIELD_NAME.test(f.name)) fail("A field name must be 1 to 64 letters, digits or underscores, not starting with a digit.");
    }
    for (const f of remove) delete entry.fields[f];
    for (const f of set) {
      const type = f.type ?? entry.fields[f.name]?.type ?? "text";
      if (!(type in TYPES)) fail(`${entry.name}.${f.name}: type must be one of: ${Object.keys(TYPES).join(", ")}.`);
      const value = f.value === undefined || f.value === "" ? "" : checkValue(type, f.value, `${entry.name}.${f.name}`);
      entry.fields[f.name] = { type, value, updated: stamp };
    }
    if (Object.keys(entry.fields).length > LIMITS.fields) fail(`An entry holds up to ${LIMITS.fields} fields.`);
  }
}

module.exports = { Vault, VaultError, TYPES, POLICIES };
