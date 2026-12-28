"use strict";
// La bóveda: entradas con campos libres, selladas en un solo archivo (boveda.json) de los datos de la extensión. Los
// valores solo existen descifrados en la memoria del broker.
//
// Hay tres bloques sellados aparte:
//   privado  lo que ningún agente puede usar, las carpetas y la papelera. Lo abre la llave maestra.
//   agentes  las entradas que los agentes pueden usar. Las abre su propia llave.
//   índice   los nombres de lo de los agentes, sin valores, y los ajustes. Lo abre la llave del sistema.
// Sin PIN, el sistema guarda la maestra. Con PIN, solo la abren el PIN o un código de recuperación (lock.js); si el PIN se
// pide también a los agentes, la llave de los agentes tampoco queda en el sistema: cerrada, solo se lee el índice.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const cipher = require("./cipher");
const lock = require("./lock");
const { replaceFile } = require("./replace");
const totp = require("./totp");

const SCHEMA = 2;
const FILE = "boveda.json";
const ASSOCIATED = {
  first: "claupet.boveda/vault/1", master: "claupet.boveda/master/2", agentsKey: "claupet.boveda/agents-key/2",
  index: "claupet.boveda/index/2", agents: "claupet.boveda/agents/2", private: "claupet.boveda/private/2",
};
const LIMITS = { entries: 2000, fields: 64, hosts: 32, description: 4000, title: 80, folders: 200, folder: 40 };
// Los nombres de campo sirven también como variables de entorno.
const ENTRY_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const FIELD_NAME = /^(?!__proto__$)[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const HOST = /^(\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*(:\d{1,5})?$/;
// Qué agentes pueden usarla: `ask` pide permiso a la persona, `allow` no, y `none` ni siquiera se les dice que existe.
const POLICIES = ["ask", "allow"];
const ALL_POLICIES = ["none", ...POLICIES];
const KINDS = ["login", "api", "note"];
// El campo principal de los tipos que tienen uno fijo; el de una clave de API lleva el nombre de su variable.
const MAIN = { login: "PASSWORD", note: "TEXT" };
const DEFAULT_VARIABLE = "API_KEY";
// En un acceso, la clave con la que se calculan sus códigos de verificación. Es de la persona: los agentes no la ven ni la
// cambian. La 0.3.0 la guardaba como un campo propio con uno de estos nombres.
const CODE = "TOTP";
const OLD_CODE_LABELS = ["Clave de los códigos de un solo uso", "One-time code key"];
// Cada cuántos días se recuerda cambiar la contraseña de un acceso; 0, nunca.
const REMINDERS = [0, 90, 180, 365];
// Tipo de campo y su largo máximo. En `file`, los bytes del archivo (se guardan en base64).
const TYPES = { text: 4096, multiline: 65536, json: 65536, file: 1048576, url: 2048, number: 64, totp: 512 };
const DAY_MS = 24 * 60 * 60 * 1000;
const TRASH_DAYS = 30;
// Lo que se puede elegir. `days`: cuánto se guarda el historial de usos. `keep`: cuántas contraseñas anteriores, por entrada.
const SETTINGS = { hide: [10, 30, 60], wipe: [10, 20, 60], lock: [1, 5, 15, 30, 60], grant: [4, 8, 12, 24],
  days: [30, 90, 365], keep: [0, 3, 5, 10] };
const DEFAULTS = { hide: 30, wipe: 20, lock: 5, grant: 8, days: 90, keep: 5, welcomed: false };
// En el índice, lo que dice que un campo tiene valor sin decir cuál.
const SET = "•";

/** Un pedido que no se puede cumplir: se le explica al agente tal cual. `about` dice de qué dato es, para la pantalla. */
class VaultError extends Error {
  constructor(message, about = null) {
    super(message);
    this.about = about;
  }
}

const fail = (message, about) => { throw new VaultError(message, about); };
const keyOf = (name) => String(name ?? "").toLowerCase();
const b64 = (bytes) => bytes.toString("base64");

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
      if (!totp.parse(value)) fail(`${where}: a TOTP field takes a base32 secret or an otpauth://totp/ address.`);
      break;
  }
  return value;
}

/** Si una entrada tiene clave de códigos de verificación. */
const hasCode = (entry) => entry.kind === "login" && Object.hasOwn(entry.fields, CODE) && entry.fields[CODE].type === "totp";

/** Los campos que son también de los agentes. */
const sharedFields = (entry) => (hasCode(entry) ? Object.fromEntries(Object.entries(entry.fields).filter(([name]) => name !== CODE)) : entry.fields);

/** Pone una entrada de una versión anterior como las de ahora. */
function modern(entry) {
  entry.remind ??= 0;
  entry.previous = (entry.previous ?? []).sort((a, b) => String(b.retired ?? "").localeCompare(String(a.retired ?? "")));
  if (entry.kind !== "login" || Object.hasOwn(entry.fields, CODE)) return entry;
  const old = Object.keys(entry.fields).find((name) => OLD_CODE_LABELS.includes(entry.fields[name].label) && totp.parse(entry.fields[name].value));
  if (!old) return entry;
  const { value, updated } = entry.fields[old];
  delete entry.fields[old];
  entry.fields[CODE] = { type: "totp", value, updated, secret: true };
  return entry;
}

function checkHosts(hosts) {
  if (!Array.isArray(hosts) || hosts.length > LIMITS.hosts) fail(`hosts must be a list of up to ${LIMITS.hosts} hosts.`, "hosts");
  return hosts.map((h) => {
    const host = String(h).trim().toLowerCase();
    if (!HOST.test(host)) fail(`"${h}" is not a host: use api.example.com or *.example.com.`, "hosts");
    return host;
  });
}

function checkExpires(expires) {
  if (expires === null) return null;
  const date = new Date(expires);
  if (typeof expires !== "string" || Number.isNaN(date.getTime())) fail("expires must be a date such as 2027-06-30.");
  return date.toISOString();
}

/** Cuándo vence de verdad: una fecha sin hora vale hasta que termina ese día aquí. */
function expiryTime(expires) {
  if (!expires.endsWith("T00:00:00.000Z")) return new Date(expires).getTime();
  const [year, month, day] = expires.slice(0, 10).split("-").map(Number);
  return new Date(year, month - 1, day + 1).getTime();
}

function checkDescription(text) {
  if (typeof text !== "string" || text.length > LIMITS.description) fail(`description must be text of up to ${LIMITS.description} characters.`);
  return text;
}

/** El tipo de un campo que se escribió sin decirlo. Una dirección con todo (postgres://…) sirve además para vault_test. */
function typeFor(value) {
  if (/[\r\n]/.test(value) || value.length > TYPES.text) return "multiline";
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value) && value.length <= TYPES.url && URL.canParse(value) ? "url" : "text";
}

/** El nombre con el que un agente pide una entrada, sacado de su título: «Banco del Istmo» es Banco-del-Istmo. */
function nameFrom(title) {
  const name = String(title).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+|-+$/g, "").slice(0, 60);
  return name || "entry";
}

/** El nombre de campo (y de variable) para la etiqueta que escribió la persona: «Pregunta secreta» es PREGUNTA_SECRETA. */
function fieldFrom(label, taken) {
  if (FIELD_NAME.test(label) && !taken.has(label)) return label;
  const base = (label.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase().replace(/[^A-Z0-9_]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(?=\d)/, "_") || "FIELD").slice(0, 56);
  let name = base;
  for (let n = 2; taken.has(name); n++) name = `${base}_${n}`;
  return name;
}

/** Como checkValue, pero si no vale dice de qué campo es, con el nombre que le puso la persona. */
function checked(type, value, name, label) {
  try {
    return checkValue(type, value, name);
  } catch (e) {
    throw e instanceof VaultError ? new VaultError(e.message, `field:${label}`) : e;
  }
}

class Vault {
  constructor(file, keystore, now) {
    Object.assign(this, { file, keystore, now, entries: new Map(), folders: [], stubs: [], hidden: 0, settings: { ...DEFAULTS } });
    // system: la llave que guarda el sistema. master y agentsKey están solo mientras su bloque está abierto.
    Object.assign(this, { system: null, master: null, agentsKey: null, stored: null });
  }

  /** Abre la bóveda de `folder`; si no hay, crea una sin PIN. La de una versión anterior se pasa al formato de ahora. */
  static open(folder, keystore, now = () => new Date()) {
    const vault = new Vault(path.join(folder, FILE), keystore, now);
    const stored = Vault.read(folder);
    if (!stored) vault.begin();
    else if (stored.schema === 1) vault.upgrade(stored);
    else {
      vault.system = keystore.unprotect(stored.keystore);
      vault.stored = stored;
      const index = vault.unseal(vault.system, stored.index, ASSOCIATED.index);
      Object.assign(vault, { stubs: index.entries, hidden: index.hidden, settings: { ...DEFAULTS, ...index.settings } });
      if (stored.agentsKey.system) vault.agentsKey = cipher.open(vault.system, Buffer.from(stored.agentsKey.system, "base64"), ASSOCIATED.agentsKey);
      if (stored.master) vault.master = cipher.open(vault.system, Buffer.from(stored.master, "base64"), ASSOCIATED.master);
      vault.load();
    }
    return vault;
  }

  /** Lo que hay en el archivo, o null si no hay bóveda. */
  static read(folder) {
    let text;
    try {
      text = fs.readFileSync(path.join(folder, FILE), "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
    const stored = JSON.parse(text);
    if (stored.schema !== 1 && stored.schema !== SCHEMA) fail(`The vault file has schema ${stored.schema}; this version reads ${SCHEMA}.`);
    return stored;
  }

  /**
   * Abre con un código de recuperación una bóveda cuya llave el sistema ya no entrega. No escribe nada hasta que haya un
   * PIN nuevo (setPin). Null si el código no sirve.
   */
  static async recover(folder, keystore, code, now = () => new Date()) {
    const stored = Vault.read(folder);
    const found = stored?.codes ? await lock.redeem(stored.codes, code) : null;
    if (!found) return null;
    const vault = new Vault(path.join(folder, FILE), keystore, now);
    vault.stored = { ...stored, codes: stored.codes.filter((_, i) => i !== found.index), hello: null };
    // Los ajustes se perdieron con la llave del sistema. Los límites quedan en lo más alto: con los de entrada se borraría algo.
    Object.assign(vault.settings, { welcomed: true, days: Math.max(...SETTINGS.days), keep: Math.max(...SETTINGS.keep) });
    vault.admit(found.master);
    vault.system = cipher.newKey();
    vault.stored.keystore = keystore.protect(vault.system);
    return vault;
  }

  begin() {
    this.system = cipher.newKey();
    this.stored = { keystore: this.keystore.protect(this.system), pin: null, codes: [], agentsKey: { system: true } };
    this.master = cipher.newKey();
    this.agentsKey = cipher.newKey();
    this.save();
  }

  /** Las entradas de la primera versión son claves que los agentes ya usaban: siguen igual. */
  upgrade(stored) {
    this.system = this.keystore.unprotect(stored.keystore);
    const old = this.unseal(this.system, stored.payload, ASSOCIATED.first);
    for (const e of Object.values(old)) {
      const fields = Object.fromEntries(Object.entries(e.fields).map(([name, f]) => [name, { ...f, secret: true }]));
      this.entries.set(e.id, { ...e, fields, title: e.name, kind: "api", folder: null, favorite: false, notesBy: "agent", deleted: null, remind: 0, previous: [] });
    }
    this.stored = { keystore: stored.keystore, pin: null, codes: [], agentsKey: { system: true } };
    this.master = cipher.newKey();
    this.agentsKey = cipher.newKey();
    this.save();
  }

  get hasPin() { return this.stored.pin !== null; }

  /** Si a los agentes también se les pide el PIN. */
  get agentsPin() { return this.hasPin && !this.stored.agentsKey.system; }

  /** Si falta el PIN para ver lo privado. */
  get locked() { return this.master === null; }

  get codes() { return this.stored.codes.length; }

  /** Cuántas entradas hay, sin la papelera. */
  get count() {
    return this.locked ? this.hidden + this.visible().length : [...this.entries.values()].filter((e) => !e.deleted).length;
  }

  unseal(key, text, associated) {
    return JSON.parse(cipher.open(key, Buffer.from(text, "base64"), associated).toString("utf8"));
  }

  sealed(key, value, associated) {
    return b64(cipher.seal(key, Buffer.from(JSON.stringify(value), "utf8"), associated));
  }

  adapt(entry) {
    modern(entry);
    for (const old of entry.previous) old.field ??= this.mainOf(entry);
    return entry;
  }

  /** Trae a la memoria los bloques cuya llave está. */
  load() {
    this.entries = new Map();
    if (this.agentsKey) for (const e of this.unseal(this.agentsKey, this.stored.agents, ASSOCIATED.agents)) this.entries.set(e.id, this.adapt(e));
    if (!this.master) return;
    const hidden = this.unseal(this.master, this.stored.private, ASSOCIATED.private);
    for (const e of hidden.entries) this.entries.set(e.id, this.adapt(e));
    this.folders = hidden.folders;
    this.emptyTrash();
  }

  /** Abre todo con la llave maestra. Si ya estaba abierto, no toca lo que hay en la memoria. */
  admit(master) {
    if (this.master) return;
    const before = this.agentsKey;
    try {
      this.agentsKey ??= cipher.open(master, Buffer.from(this.stored.agentsKey.master, "base64"), ASSOCIATED.agentsKey);
      this.master = master;
      this.load();
    } catch (e) {
      // Un bloque dañado: queda cerrada como estaba, para que nada se guarde encima a medias.
      Object.assign(this, { master: null, agentsKey: before, folders: [] });
      if (before) this.load();
      else this.entries = new Map();
      throw e;
    }
  }

  /** Comprueba el PIN y, si es, deja la bóveda abierta. */
  async unlock(pin) {
    const master = this.hasPin ? await lock.openPin(this.stored.pin, pin, this.system) : null;
    if (master) this.admit(master);
    return master !== null;
  }

  /** Lo que hace falta para pedirle la firma a Windows Hello, o null si no está encendido. */
  get hello() { return this.stored.hello ? { name: this.stored.hello.name, text: this.stored.hello.text } : null; }

  /** Enciende Windows Hello con la firma que dio de `text` la clave `name`. */
  setHello(name, text, signature) {
    this.mustBeOpen();
    if (!this.hasPin) fail("Windows Hello needs a PIN.");
    this.stored.hello = { name, text, ...lock.sealHello(signature, this.master, this.system) };
    this.save();
  }

  removeHello() {
    this.mustBeOpen();
    this.stored.hello = null;
    this.save();
  }

  /** Abre con la firma de Windows Hello. */
  admitHello(signature) {
    const master = this.stored.hello ? lock.openHello(this.stored.hello, signature, this.system) : null;
    if (master) this.admit(master);
    return master !== null;
  }

  /** Abre con un código de recuperación, que ya no sirve otra vez. */
  async redeem(code) {
    const found = await lock.redeem(this.stored.codes, code);
    if (!found) return false;
    this.admit(found.master);
    this.stored.codes = this.stored.codes.filter((_, i) => i !== found.index);
    this.save();
    return true;
  }

  /** Olvida las llaves que solo da el PIN, y lo que abrían; con `agentsToo` false, la de los agentes se queda. */
  relock(agentsToo = true) {
    const agents = agentsToo && this.agentsPin && this.agentsKey !== null;
    if (!this.hasPin || (this.locked && !agents)) return;
    this.master?.fill(0);
    this.master = null;
    this.folders = [];
    if (agents) {
      this.agentsKey.fill(0);
      this.agentsKey = null;
    }
    this.load();
  }

  /** Pone un PIN, o lo cambia. Con el primero salen los códigos de recuperación y se le pide también a los agentes. */
  async setPin(pin) {
    this.mustBeOpen();
    if (!lock.acceptable(pin)) fail(`The PIN takes ${lock.MIN_LENGTH} to ${lock.MAX_LENGTH} characters.`);
    const first = !this.hasPin;
    // Una copia: si la bóveda se cierra mientras tanto, la llave se borra de la memoria.
    const master = Buffer.from(this.master);
    const [sealed, codes] = await Promise.all([lock.sealPin(pin, master, this.system), first ? lock.newCodes(master) : null]);
    this.stored.pin = sealed;
    if (first) Object.assign(this.stored, { codes: codes.sealed, agentsKey: { system: null } });
    this.settings.welcomed = true;
    this.save();
    return codes?.codes ?? null;
  }

  /** Quita el PIN: desde ahora la abre la cuenta del sistema. */
  removePin() {
    this.mustBeOpen();
    Object.assign(this.stored, { pin: null, codes: [], hello: null, agentsKey: { system: true } });
    this.save();
  }

  setAgentsPin(on) {
    this.mustBeOpen();
    this.stored.agentsKey.system = on ? null : true;
    this.save();
  }

  /** Un juego nuevo de códigos; los de antes dejan de servir. */
  async renewCodes() {
    this.mustBeOpen();
    const { codes, sealed } = await lock.newCodes(Buffer.from(this.master));
    this.stored.codes = sealed;
    this.save();
    return codes;
  }

  setSetting(name, value) {
    if (name !== "welcomed" && !SETTINGS[name]?.includes(value)) fail(`Unknown setting: ${name}.`);
    this.settings[name] = value;
    if (name === "keep") for (const e of this.entries.values()) e.previous = e.previous.slice(0, value);
    this.save();
  }

  /** Cuántas contraseñas anteriores se borrarían guardando solo `keep` de cada entrada. */
  overflow(keep) {
    this.mustBeOpen();
    return [...this.entries.values()].reduce((sum, e) => sum + Math.max(0, e.previous.length - keep), 0);
  }

  /** Deja `value`, que se acaba de cambiar en `field`, entre las anteriores de su entrada. */
  retire(entry, field, value) {
    if (value !== "") entry.previous = [{ field, value, retired: this.now().toISOString() }, ...entry.previous].slice(0, this.settings.keep);
  }

  mustBeOpen() {
    if (this.locked) fail("The vault is locked.");
  }

  /** Escribe todo de una vez: primero a un archivo aparte y después lo reemplaza, así un corte no la deja a medias. */
  save() {
    const s = this.stored;
    const all = [...this.entries.values()];
    const shared = (e) => e.policy !== "none" && !e.deleted;
    if (this.agentsKey) {
      this.stubs = all.filter(shared).map(stub);
      s.agents = this.sealed(this.agentsKey, all.filter(shared), ASSOCIATED.agents);
    }
    if (this.master) {
      const hidden = all.filter((e) => !shared(e));
      this.hidden = hidden.filter((e) => !e.deleted).length;
      s.private = this.sealed(this.master, { entries: hidden, folders: this.folders }, ASSOCIATED.private);
      s.agentsKey.master = b64(cipher.seal(this.master, this.agentsKey, ASSOCIATED.agentsKey));
      s.master = s.pin ? null : b64(cipher.seal(this.system, this.master, ASSOCIATED.master));
    }
    if (s.agentsKey.system) s.agentsKey.system = b64(cipher.seal(this.system, this.agentsKey, ASSOCIATED.agentsKey));
    s.index = this.sealed(this.system, { settings: this.settings, hidden: this.hidden, entries: this.stubs }, ASSOCIATED.index);
    const { keystore, pin, codes, hello = null, master, agentsKey, index, agents } = s;
    const text = JSON.stringify({ schema: SCHEMA, keystore, pin, codes, hello, master, agentsKey, index, agents, private: s.private }, null, 2);
    const temp = `${this.file}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    try {
      // `flush`: que esté en el disco antes de reemplazar al otro; si no, un apagón puede dejar un archivo vacío.
      fs.writeFileSync(temp, text, { mode: 0o600, flush: true });
      replaceFile(temp, this.file);
    } catch (e) {
      fs.rmSync(temp, { force: true });
      throw e;
    }
  }

  // ── Lo de los agentes ──

  /** Las entradas que un agente puede ver. Cerrada, las del índice: sus campos dicen si tienen valor, no cuál. */
  visible() {
    return this.agentsKey ? [...this.entries.values()].filter((e) => e.policy !== "none" && !e.deleted) : this.stubs;
  }

  find(name) { return this.visible().find((e) => keyOf(e.name) === keyOf(name)); }

  entry(name) { return this.find(name) ?? fail(`There is no entry "${name}". Call vault_list to see them.`); }

  /** La entrada con sus valores, para usarla o cambiarla. Con `id`, que siga siendo la misma que se preguntó. */
  opened(name, id = null) {
    if (!this.agentsKey) fail("The permission ended. Try again.");
    const entry = this.entry(name);
    if (id !== null && entry.id !== id) fail(`The entry "${name}" changed meanwhile. Try again.`);
    return entry;
  }

  /** La entrada como la usa un agente: sin la clave de los códigos de verificación. */
  forAgents(entry) { return { ...entry, fields: sharedFields(entry) }; }

  /** Si al cambiar ese campo el valor de ahora queda entre los anteriores. */
  keeps(name, field) {
    const entry = this.find(name);
    return entry !== undefined && this.settings.keep > 0 && this.mainOf(entry) === field && entry.fields[field].type !== "file";
  }

  /** Hace todos los cambios de `work` y los guarda, o ninguno. */
  attempt(work) {
    const before = new Map(this.entries);
    try {
      work();
    } catch (e) {
      this.entries = before;
      throw e;
    }
    this.save();
  }

  /** Cómo se usa: con el PIN también para los agentes, nada se usa sin preguntar. */
  policyOf(entry) { return entry.policy === "allow" && this.agentsPin ? "ask" : entry.policy; }

  /** Lo que ve un agente: nombres, tipos y fechas, sin valores. `query` busca en nombres y descripciones. */
  list(query = "") {
    const q = String(query).trim().toLowerCase();
    // Las notas que escribió la persona no se le cuentan a un agente.
    const about = (e) => (e.notesBy === "agent" ? e.description : "");
    return this.visible()
      .filter((e) => !q || [e.name, about(e), ...Object.keys(sharedFields(e))].some((t) => t.toLowerCase().includes(q)))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((e) => ({
        name: e.name,
        description: about(e),
        fields: Object.entries(sharedFields(e)).map(([name, f]) => ({ name, type: f.type, set: f.value !== "", updated: f.updated })),
        hosts: e.hosts,
        policy: this.policyOf(e),
        expires: e.expires,
        expired: this.expired(e),
        updated: e.updated,
      }));
  }

  expired(entry) { return entry.expires !== null && expiryTime(entry.expires) <= this.now().getTime(); }

  /** Las entradas que ya vencieron o vencen dentro de `days` días. */
  expiring(days) {
    const limit = this.now().getTime() + days * DAY_MS;
    const known = this.locked ? this.visible() : [...this.entries.values()].filter((e) => !e.deleted);
    return known.filter((e) => e.expires !== null && expiryTime(e.expires) <= limit)
      .map((e) => ({ name: e.title, expires: e.expires, expired: this.expired(e) }));
  }

  /** Crea una entrada. `fields` es una lista de {name, type, value}; un campo sin valor queda para llenarse después. */
  create({ name, description = "", hosts = [], expires = null, policy = "ask", fields = [] }) {
    this.checkNew(name);
    this.checkTerms({ policy });
    if (!this.agentsKey) fail("The permission ended. Try again.");
    const entry = this.blank("api");
    Object.assign(entry, { name, title: name, description: checkDescription(description), notesBy: "agent", hosts: checkHosts(hosts), expires: checkExpires(expires), policy });
    this.applyFields(entry, fields, []);
    this.entries.set(entry.id, entry);
    return entry;
  }

  /** Que valgan los datos que da un agente, antes de molestar a la persona. */
  checkTerms({ description, hosts, expires, policy }) {
    if (description !== undefined) checkDescription(description);
    if (hosts !== undefined) checkHosts(hosts);
    if (expires !== undefined) checkExpires(expires);
    if (policy !== undefined && !POLICIES.includes(policy)) fail(`policy must be one of: ${POLICIES.join(", ")}.`);
  }

  checkField(name) {
    if (typeof name !== "string" || !FIELD_NAME.test(name)) fail("A field name must be 1 to 64 letters, digits or underscores, not starting with a digit.");
  }

  /**
   * Que un pedido nombre cada campo una vez y con texto. Lo que no es texto se compararía de una manera al preguntarle a la
   * persona y de otra al borrar: ["CLAVE"] no es "CLAVE", pero borra el mismo campo.
   */
  checkNames(set, remove) {
    if (!Array.isArray(set) || !Array.isArray(remove)) fail("fields, set and remove must be lists.");
    const names = [...set.map((f) => f?.name), ...remove];
    for (const name of names) this.checkField(name);
    const twice = names.find((name, i) => names.indexOf(name) !== i);
    if (twice !== undefined) fail(`The field ${twice} is there twice.`);
  }

  /** Que se pueda crear una entrada con ese nombre. */
  checkNew(name) {
    if (typeof name !== "string" || !ENTRY_NAME.test(name)) fail("name must be 1 to 64 letters, digits, dots, dashes or underscores.");
    if (this.find(name)) fail(`There is already an entry "${this.find(name).name}". Use vault_update_fields.`);
  }

  blank(kind) {
    if (this.count >= LIMITS.entries) fail(`The vault is full (${LIMITS.entries} entries).`, "full");
    const stamp = this.now().toISOString();
    return {
      id: crypto.randomUUID(), kind, name: "", title: "", folder: null, favorite: false, description: "", notesBy: "person", fields: {}, remind: 0, previous: [],
      hosts: [], expires: null, policy: "none", created: stamp, updated: stamp, deleted: null,
    };
  }

  /** Los campos con valor que `set` y `remove` cambiarían en una entrada: lo que hay que preguntarle a la persona. */
  replaced(name, set = [], remove = []) {
    this.checkNames(set, remove);
    const entry = this.find(name);
    if (!entry) return [];
    const touched = new Set([...set.map((f) => f.name), ...remove]);
    if (touched.has(CODE)) this.notCode(entry);
    return Object.keys(entry.fields).filter((f) => touched.has(f) && entry.fields[f].value !== "");
  }

  notCode(entry) {
    if (entry.kind === "login") fail(`${entry.name}.${CODE} belongs to the person: only they can change it.`);
  }

  /** Cambia una entrada: campos que pone o reemplaza (`set`), campos que quita (`remove`) y sus datos. */
  update(name, { set = [], remove = [], description, hosts, expires, policy }) {
    // Sobre una copia: si algo no vale, la entrada queda como estaba.
    const entry = structuredClone(this.opened(name));
    if (description !== undefined) {
      if (entry.notesBy === "person" && entry.description) fail(`The person wrote the notes of "${entry.name}": only they can change them.`);
      Object.assign(entry, { description: checkDescription(description), notesBy: "agent" });
    }
    if (hosts !== undefined) entry.hosts = checkHosts(hosts);
    if (expires !== undefined) entry.expires = checkExpires(expires);
    if (policy !== undefined) entry.policy = POLICIES.includes(policy) ? policy : fail(`policy must be one of: ${POLICIES.join(", ")}.`);
    this.applyFields(entry, set, remove);
    entry.updated = this.now().toISOString();
    this.entries.set(entry.id, entry);
    return entry;
  }

  /** Pone un solo campo, y crea la entrada si no existe. */
  put(name, field, type, value) {
    const spec = [{ name: field, type, value }];
    return this.find(name) ? this.update(name, { set: spec }) : this.create({ name, fields: spec });
  }

  applyFields(entry, set, remove) {
    this.checkNames(set, remove);
    const stamp = this.now().toISOString();
    for (const f of remove) {
      if (!Object.hasOwn(entry.fields, f)) fail(`The entry "${entry.name}" has no field "${f}".`);
    }
    if ([...remove, ...set.map((f) => f.name)].includes(CODE)) this.notCode(entry);
    const main = this.mainOf(entry);
    for (const f of remove) delete entry.fields[f];
    for (const f of set) {
      const before = Object.hasOwn(entry.fields, f.name) ? entry.fields[f.name] : null;
      const type = f.type ?? before?.type ?? "text";
      if (!Object.hasOwn(TYPES, type)) fail(`${entry.name}.${f.name}: type must be one of: ${Object.keys(TYPES).join(", ")}.`);
      const value = f.value === undefined || f.value === "" ? "" : checkValue(type, f.value, `${entry.name}.${f.name}`);
      // Vaciarlo es revocarlo: lo revocado no se guarda.
      if (f.name === main && before && before.type !== "file" && value !== "" && value !== before.value) this.retire(entry, f.name, before.value);
      entry.fields[f.name] = { ...before, type, value, updated: stamp, secret: before?.secret ?? true };
    }
    if (Object.keys(entry.fields).length > LIMITS.fields) fail(`An entry holds up to ${LIMITS.fields} fields.`);
  }

  // ── Lo de la persona ──

  /** Una entrada por su id, esté o no a la vista de los agentes. */
  get(id) {
    this.mustBeOpen();
    return this.entries.get(id) ?? null;
  }

  /** El campo principal: la contraseña, la clave o el texto. En una clave de API, el primero mientras no se diga otro. */
  mainOf(entry) {
    const name = MAIN[entry.kind] ?? (Object.hasOwn(entry.fields, entry.main ?? "") ? entry.main : Object.keys(entry.fields)[0]);
    return name !== undefined && Object.hasOwn(entry.fields, name) ? name : null;
  }

  /**
   * Guarda lo que llenó la persona. `form`: {id?, kind, title, folder, notes, policy, username, site, variable, expires, hosts,
   * secret, code, remind, custom: [{name?, label, value, secret}]}. Un valor que no viene (undefined) queda como estaba.
   */
  write(form) {
    this.mustBeOpen();
    const before = form.id ? this.entries.get(form.id) ?? fail("That entry is gone.") : null;
    const entry = before ? structuredClone(before) : this.blank(KINDS.includes(form.kind) ? form.kind : fail("Unknown kind."));
    const title = String(form.title ?? "").trim();
    if (!title || title.length > LIMITS.title) fail("The title is missing or too long.");
    if (title !== entry.title) Object.assign(entry, { title, name: nameFrom(title) });
    entry.folder = this.folders.some((f) => f.id === form.folder) ? form.folder : null;
    const notes = checkDescription(form.notes ?? "");
    if (notes !== entry.description) Object.assign(entry, { description: notes, notesBy: "person" });
    entry.policy = ALL_POLICIES.includes(form.policy) ? form.policy : fail("Unknown policy.");
    entry.hosts = checkHosts(form.hosts ?? []);
    // El formulario solo sabe el día: si no lo cambió, la hora que traía se queda.
    if (entry.kind === "api" && (form.expires || null) !== (entry.expires?.slice(0, 10) ?? null)) entry.expires = checkExpires(form.expires || null);
    if (entry.kind === "login" && form.remind !== undefined) entry.remind = REMINDERS.includes(form.remind) ? form.remind : fail("Unknown reminder.");
    entry.fields = this.fieldsOf(entry, before, form);
    const from = before && entry.kind !== "note" ? this.mainOf(before) : null;
    const main = this.mainOf(entry);
    // Si la persona le cambió el nombre a la variable, sus anteriores van con ella.
    if (from && main && from !== main) entry.previous = entry.previous.map((old) => (old.field === from ? { ...old, field: main } : old));
    const was = from ? before.fields[from] : null;
    if (was && was.type !== "file" && was.value !== entry.fields[main]?.value) this.retire(entry, main ?? from, was.value);
    entry.updated = this.now().toISOString();
    this.entries.set(entry.id, this.claim(entry));
    return entry;
  }

  fieldsOf(entry, before, form) {
    const old = before?.fields ?? {};
    const mainBefore = before ? this.mainOf(before) : null;
    const main = MAIN[entry.kind] ?? (String(form.variable ?? "").trim() || mainBefore || DEFAULT_VARIABLE);
    if (!FIELD_NAME.test(main)) fail("The variable name takes letters, digits and underscores.", "variable");
    const fields = {};
    const put = (name, from, given, extra, fixed = null) => {
      const kept = from !== null && Object.hasOwn(old, from) ? old[from] : null;
      // Un archivo no se escribe en el formulario: se elige aparte.
      const value = kept?.type === "file" || given === undefined ? undefined : String(given);
      if (value === undefined && !kept) return;
      const free = !kept || ["text", "url"].includes(kept.type);
      const type = fixed ?? (value === undefined || !free ? kept.type : name === MAIN.note && entry.kind === "note" ? "multiline" : typeFor(value));
      const next = value === undefined ? kept.value : value === "" ? "" : checked(type, value, name, extra.label ?? name);
      fields[name] = { type, value: next, updated: kept && kept.value === next ? kept.updated : this.now().toISOString(), ...extra };
    };
    if (entry.kind === "login" && String(form.username ?? "").trim()) put("USERNAME", "USERNAME", String(form.username).trim(), { secret: false });
    if (form.secret || mainBefore || entry.kind !== "login") put(main, mainBefore, form.secret, { secret: true });
    const code = form.code === undefined ? undefined : String(form.code).trim();
    if (code && !totp.parse(code)) fail("That is not a one-time code key.", "code");
    const coded = before !== null && hasCode(before);
    if (entry.kind === "login" && (code || (code === undefined && coded))) put(CODE, coded ? CODE : null, code, { secret: true }, "totp");
    if (entry.kind === "login" && String(form.site ?? "").trim()) put("URL", "URL", String(form.site).trim(), { secret: false });
    // Los nombres que ya estaban se respetan antes de inventar otros.
    const taken = new Set(entry.kind === "login" ? ["USERNAME", "URL", CODE, main] : [main]);
    const custom = (form.custom ?? []).filter((f) => String(f?.label ?? "").trim());
    const kept = (f) => typeof f.name === "string" && Object.hasOwn(old, f.name) && f.name !== mainBefore && !(coded && f.name === CODE) && labelOf(f.name, old[f.name]) === f.label.trim() && !taken.has(f.name);
    for (const f of custom) if (kept(f)) taken.add(f.name);
    for (const f of custom) {
      const label = f.label.trim();
      const stays = typeof f.name === "string" && taken.has(f.name) && Object.hasOwn(old, f.name) && labelOf(f.name, old[f.name]) === label && !Object.hasOwn(fields, f.name);
      const name = stays ? f.name : fieldFrom(label, taken);
      taken.add(name);
      put(name, typeof f.name === "string" ? f.name : null, f.value, { secret: !!f.secret, ...(name === label ? {} : { label }) });
    }
    if (Object.keys(fields).length > LIMITS.fields) fail(`An entry holds up to ${LIMITS.fields} fields.`);
    if (entry.kind === "api") entry.main = main;
    return fields;
  }

  /** Le asegura a una entrada un nombre que ninguna otra de los agentes tenga. */
  claim(entry) {
    if (entry.policy === "none" || entry.deleted) return entry;
    const taken = new Set(this.visible().filter((e) => e.id !== entry.id).map((e) => keyOf(e.name)));
    const base = entry.name;
    for (let n = 2; taken.has(keyOf(entry.name)); n++) entry.name = `${base}-${n}`;
    return entry;
  }

  /** Cambia datos sueltos de una entrada: `favorite`, `policy` o `deleted`. */
  mark(id, changes) {
    const entry = this.get(id) ?? fail("That entry is gone.");
    if (changes.policy !== undefined && !ALL_POLICIES.includes(changes.policy)) fail("Unknown policy.");
    return this.claim(Object.assign(entry, changes));
  }

  /** Vuelve a la contraseña anterior `index`; la de ahora queda entre las anteriores. */
  goBack(id, index) {
    const entry = this.get(id) ?? fail("That entry is gone.");
    const old = entry.previous[index];
    const now = Object.hasOwn(entry.fields, old.field ?? "") ? entry.fields[old.field] : null;
    if (!now || now.type === "file") fail("The field of that value is gone.", "previous");
    entry.previous = entry.previous.filter((p) => p !== old);
    this.retire(entry, old.field, now.value);
    const stamp = this.now().toISOString();
    entry.fields[old.field] = { ...now, type: typeFor(old.value), value: old.value, updated: stamp };
    entry.updated = stamp;
  }

  /** Pone una entrada que viene de un respaldo de la Bóveda. Cada dato se comprueba como si lo escribiera alguien. */
  adopt(raw, folder) {
    this.mustBeOpen();
    const entry = this.blank(KINDS.includes(raw?.kind) ? raw.kind : fail("Unknown kind."));
    const title = String(raw.title ?? "").trim();
    if (!title || title.length > LIMITS.title) fail("The title is missing or too long.");
    const date = (value, fallback) => (typeof value === "string" && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : fallback);
    const stamp = entry.created;
    const fields = {};
    for (const [name, f] of Object.entries(raw.fields ?? {})) {
      this.checkField(name);
      if (typeof f?.type !== "string" || !Object.hasOwn(TYPES, f.type)) fail("Unknown field type.");
      const value = f.value === "" ? "" : checkValue(f.type, f.type === "file" ? Buffer.from(String(f.value), "base64") : f.value, name);
      fields[name] = { type: f.type, value, updated: date(f.updated, stamp), secret: f.secret !== false };
      if (typeof f.label === "string" && f.label.trim()) fields[name].label = f.label.trim().slice(0, LIMITS.title);
    }
    if (Object.keys(fields).length > LIMITS.fields) fail(`An entry holds up to ${LIMITS.fields} fields.`);
    Object.assign(entry, {
      title, name: typeof raw.name === "string" && ENTRY_NAME.test(raw.name) ? raw.name : nameFrom(title), folder, favorite: raw.favorite === true, fields,
      description: checkDescription(raw.description ?? ""), notesBy: raw.notesBy === "agent" ? "agent" : "person", hosts: checkHosts(raw.hosts ?? []),
      expires: checkExpires(raw.expires ?? null), policy: ALL_POLICIES.includes(raw.policy) ? raw.policy : "none", remind: REMINDERS.includes(raw.remind) ? raw.remind : 0,
      created: date(raw.created, stamp), updated: date(raw.updated, stamp),
      // En la papelera, los 30 días empiezan de nuevo: si no, lo viejo se borraría al entrar.
      deleted: raw.deleted ? stamp : null,
      previous: (Array.isArray(raw.previous) ? raw.previous : []).filter((p) => typeof p?.value === "string" && p.value && p.value.length <= TYPES.multiline)
        .slice(0, this.settings.keep).map((p) => ({ field: typeof p.field === "string" ? p.field : null, value: p.value, retired: date(p.retired, null) })),
    });
    if (entry.kind === "api" && typeof raw.main === "string" && Object.hasOwn(fields, raw.main)) entry.main = raw.main;
    this.adapt(entry);
    this.entries.set(entry.id, this.claim(entry));
    return entry;
  }

  setFile(id, field, bytes) {
    const entry = this.get(id) ?? fail("That entry is gone.");
    const stamp = this.now().toISOString();
    Object.assign(entry.fields[field], { value: checkValue("file", bytes, field), updated: stamp });
    entry.updated = stamp;
  }

  trash(id) { return this.mark(id, { deleted: this.now().toISOString() }); }

  restore(id) { return this.mark(id, { deleted: null }); }

  purge(id) {
    if (!this.get(id)?.deleted) fail("Only what is in the trash is deleted for good.");
    this.entries.delete(id);
  }

  /** Los días que le quedan en la papelera. */
  daysInTrash(entry) {
    return Math.max(0, TRASH_DAYS - Math.floor((this.now().getTime() - new Date(entry.deleted).getTime()) / DAY_MS));
  }

  emptyTrash() {
    for (const [id, e] of this.entries) if (e.deleted && this.daysInTrash(e) === 0) this.entries.delete(id);
  }

  addFolder(name) {
    this.mustBeOpen();
    const folder = { id: crypto.randomUUID(), name: this.folderName(name) };
    if (this.folders.length >= LIMITS.folders) fail(`Up to ${LIMITS.folders} folders.`);
    this.folders.push(folder);
    return folder;
  }

  renameFolder(id, name) {
    this.mustBeOpen();
    const folder = this.folders.find((f) => f.id === id) ?? fail("That folder is gone.");
    folder.name = this.folderName(name, id);
  }

  /** Quita una carpeta; lo que tenía sigue en la bóveda, sin carpeta. */
  removeFolder(id) {
    this.mustBeOpen();
    this.folders = this.folders.filter((f) => f.id !== id);
    for (const e of this.entries.values()) if (e.folder === id) e.folder = null;
  }

  folderName(name, id = null) {
    const text = String(name ?? "").trim();
    if (!text || text.length > LIMITS.folder) fail("The folder name is missing or too long.");
    if (this.folders.some((f) => f.id !== id && f.name.toLowerCase() === text.toLowerCase())) throw new FolderTaken();
    return text;
  }
}

/** Ya hay una carpeta con ese nombre. */
class FolderTaken extends VaultError {
  constructor() { super("There is already a folder with that name."); }
}

/** Cómo se llama un campo para la persona. */
const labelOf = (name, field) => field.label ?? name;

/** Una entrada como queda en el índice: cada valor cambiado por una marca de que lo hay. */
function stub(entry) {
  const { id, kind, main, name, title, hosts, expires, policy, updated, notesBy } = entry;
  const fields = Object.fromEntries(Object.entries(sharedFields(entry)).map(([field, f]) => [field, { type: f.type, updated: f.updated, value: f.value === "" ? "" : SET }]));
  return { id, kind, main, name, title, hosts, expires, policy, updated, notesBy, description: notesBy === "agent" ? entry.description : "", fields };
}

module.exports = { Vault, VaultError, FolderTaken, FILE, TYPES, POLICIES, SETTINGS, CODE, hasCode, labelOf, expiryTime };
