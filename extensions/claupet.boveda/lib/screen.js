"use strict";
// Lo que pide la pantalla de la Bóveda (ui/index.html) dentro de Claupet Console. Del otro lado está la persona, no un
// agente: lo que cambia aquí no pregunta en la isla, y es el único lugar por donde sale un valor (reveal, form y las
// copias), siempre porque ella lo pidió y con la bóveda abierta.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const backup = require("./backup");
const browse = require("./browse");
const dotenv = require("./dotenv");
const generate = require("./generate");
const keyward = require("./keyward");
const lock = require("./lock");
const totp = require("./totp");
const { HelloError } = require("./hello");
const { Vault, VaultError, FolderTaken, TYPES, SETTINGS, FILE, CODE, hasCode, labelOf, expiryTime } = require("./vault");

const DAY_MS = 24 * 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
// Desde cuándo se avisa que vence, y cuántos usos se muestran en una entrada y en cada página del historial.
const EXPIRY_DAYS = 14;
const USES = { shown: 3, page: 10 };
// Salud: desde cuántos días sin cambiar se avisa, qué fortaleza es poca y cuántas entradas se nombran si se repite.
const HEALTH = { oldDays: 365, weak: ["very-weak", "weak"], named: 3 };
// Lo que la página pregunta sola, sin que la persona haga nada: no cuenta como uso.
const QUIET = ["state", "code"];
const METHODS = ["state", "code", "copyCode", "helloUnlock", "hello", "losing", "clearHistory", "goBack", "exportDo", "exportShow", "touch", "retry", "startOver", "createPin", "skipPin", "unlock", "recover", "changePin", "verify", "offPin", "agentsPin",
  "newCodes", "copyCodes", "codesSaved", "lock", "setting", "reveal", "copy", "wipe", "open", "form", "save", "favorite", "policy", "trash", "restore",
  "purge", "addFolder", "renameFolder", "removeFolder", "generate", "strength", "pickFile", "importPick", "importOpen", "importDo", "importCancel"];

class Screen {
  constructor(broker) {
    this.broker = broker;
    this.touched = 0;
    // Mientras se espera a la persona en un diálogo del sistema, la bóveda no se cierra sola.
    this.waiting = 0;
    // Entró con un código: falta que ponga un PIN nuevo. `rescued`: además, el sistema no entregó la llave.
    this.renewing = false;
    this.rescued = false;
    // Los códigos recién hechos, hasta que diga que los guardó, y lo que se está importando.
    this.codes = null;
    this.incoming = null;
    // El archivo está dañado: ni un código lo abre.
    this.damaged = false;
    // El último respaldo que se guardó, y lo que se sabe de cada contraseña mientras no cambie.
    this.exported = null;
    this.levels = new WeakMap();
  }

  say(es, en) { return this.broker.say(es, en); }

  get vault() { return this.broker.vault(); }

  get clock() { return this.broker.now().getTime(); }

  async answer(method, params) {
    if (!METHODS.includes(method)) throw new VaultError(`Unknown request: ${method}`);
    if (!QUIET.includes(method)) this.touched = this.clock;
    return this[method](params);
  }

  /** La bóveda, si está abierta para la persona. */
  opened() {
    if (this.vault.locked || this.renewing) throw new VaultError(this.say("La Bóveda está cerrada.", "The vault is locked."));
    return this.vault;
  }

  entry(id) { return this.opened().get(id) ?? this.gone(); }

  gone() { throw new VaultError(this.say("Esa entrada ya no está.", "That entry is gone.")); }

  // ── Abrir y cerrar ──

  idle() { return this.waiting === 0 && this.clock - this.touched >= this.vault.settings.lock * MINUTE_MS; }

  lock() {
    this.incoming = null;
    if (this.renewing) {
      // Sin PIN nuevo no quedó nada escrito: la próxima vez se vuelve a abrir desde el archivo.
      if (this.rescued) this.broker.opened = null;
      this.renewing = this.rescued = false;
    }
    this.broker.opened?.relock(false);
    return {};
  }

  touch() { return {}; }

  retry() {
    this.broker.failure = null;
    return this.state({});
  }

  /** Empieza una bóveda nueva cuando no se pudo abrir la que hay, que queda aparte con otro nombre. */
  startOver() {
    if (!this.broker.failure) throw new VaultError(this.say("La Bóveda ya se puede abrir.", "The vault can be opened now."));
    const { folder } = this.broker;
    const stamp = this.broker.now().toISOString().replace(/\D/g, "").slice(0, 14);
    fs.renameSync(path.join(folder, FILE), path.join(folder, `boveda.ilegible-${stamp}.json`));
    this.broker.failure = null;
    this.damaged = false;
    this.vault;
    return {};
  }

  acceptable(pin) {
    if (!lock.acceptable(pin)) throw new VaultError(this.say(`Lleva de ${lock.MIN_LENGTH} a ${lock.MAX_LENGTH} caracteres.`, `It takes ${lock.MIN_LENGTH} to ${lock.MAX_LENGTH} characters.`));
  }

  /** El primer PIN, o el nuevo después de entrar con un código. */
  async createPin({ pin }) {
    if (this.vault.hasPin && !this.renewing) throw new VaultError(this.say("Ya hay un PIN.", "There is already a PIN."));
    this.acceptable(pin);
    this.codes = (await this.vault.setPin(pin)) ?? this.codes;
    this.renewing = this.rescued = false;
    this.forget();
    return {};
  }

  skipPin() {
    this.opened().setSetting("welcomed", true);
    return {};
  }

  /** Comprueba el PIN y dice qué pasó: `problem` si no era, y desde cuándo se puede volver a intentar. */
  async tried(pin) {
    let ok;
    try {
      ok = await this.broker.permits.check(pin, true);
    } catch (e) {
      throw this.broken(e);
    }
    return ok ? { ok } : { ok, problem: this.broker.permits.wait ? null : this.broker.permits.wrong(), wait: this.broker.permits.wait };
  }

  /** Lo que se le dice cuando la llave era, pero el archivo no abre. */
  broken(e) {
    console.error(`vault: ${e.message}`);
    return new VaultError(this.say("El archivo de la Bóveda está dañado. No se borró nada.", "The vault file is damaged. Nothing was deleted."));
  }

  unlock({ pin }) { return this.tried(pin); }

  /** Espera a la persona en una ventana del sistema sin que la bóveda se cierre sola. */
  async during(work) {
    this.waiting++;
    try {
      return await work();
    } finally {
      this.waiting--;
      this.touched = this.clock;
    }
  }

  /** Lo que contestó Windows Hello, o null si la persona lo cerró. */
  async asked(work) {
    try {
      return await this.during(work);
    } catch (e) {
      if (!(e instanceof HelloError)) throw e;
      if (e.cancelled) return null;
      console.error(e.message);
      throw new VaultError(this.say("Windows Hello no respondió. Use su PIN o contraseña.", "Windows Hello did not answer. Use your PIN or password."));
    }
  }

  async helloUnlock() {
    const { vault } = this;
    const { hello } = vault;
    if (!hello) throw new VaultError(this.say("Windows Hello está apagado.", "Windows Hello is off."));
    const signature = await this.asked(() => this.broker.hello.sign(hello.name, hello.text));
    if (!signature) return { ok: false };
    let ok;
    try {
      // En fila con el PIN de los agentes: al terminar de probar uno, vuelve a cerrar lo que encontró cerrado.
      ok = await this.broker.permits.serial(() => vault.admitHello(signature));
    } catch (e) {
      throw this.broken(e);
    }
    return ok ? { ok } : { ok, problem: this.say("Windows Hello cambió en este equipo. Use su PIN o contraseña.", "Windows Hello changed on this computer. Use your PIN or password.") };
  }

  /** Encenderlo pide el PIN de ahora y después a Windows; apagarlo, nada. */
  async hello({ on, pin }) {
    this.opened();
    const { hello } = this.broker;
    if (on !== true) {
      const before = this.vault.hello;
      this.vault.removeHello();
      if (before) this.dropHello(before.name);
      return { ok: true };
    }
    const answer = await this.tried(pin);
    if (!answer.ok) return answer;
    const name = `Claupet - ${crypto.randomBytes(8).toString("hex")}`;
    const text = crypto.randomBytes(32).toString("base64");
    const signature = await this.asked(() => hello.create(name, text));
    if (!signature) return { ok: true, cancelled: true };
    const before = this.vault.hello;
    this.opened().setHello(name, text, signature);
    if (before) this.dropHello(before.name);
    return { ok: true };
  }

  /** Quita de Windows una clave que ya no se usa. Si no se puede, sola no abre nada. */
  dropHello(name) { this.broker.hello.remove(name).catch((e) => console.error(e.message)); }

  verify({ pin }) {
    this.opened();
    return this.tried(pin);
  }

  recover({ code }) { return this.broker.permits.serial(() => this.redeem(code)); }

  async redeem(code) {
    const { broker } = this;
    let ok;
    if (broker.failure) {
      let vault;
      try {
        vault = await Vault.recover(broker.folder, broker.keystore, code, broker.now);
      } catch (e) {
        this.damaged = true;
        throw this.broken(e);
      }
      ok = vault !== null;
      if (ok) Object.assign(broker, { opened: vault, failure: null });
      this.rescued = ok;
    } else {
      try {
        ok = await this.vault.redeem(code);
      } catch (e) {
        throw this.broken(e);
      }
    }
    if (!ok) return { ok, problem: this.say("Ese código no sirve.", "That code does not work.") };
    this.renewing = true;
    return { ok };
  }

  async changePin({ pin, next }) {
    this.opened();
    this.acceptable(next);
    const answer = await this.tried(pin);
    if (answer.ok) await this.opened().setPin(next);
    return answer;
  }

  async offPin({ pin }) {
    this.opened();
    const answer = await this.tried(pin);
    if (answer.ok) {
      const { hello } = this.opened();
      this.opened().removePin();
      if (hello) this.dropHello(hello.name);
      this.codes = null;
      this.forget();
    }
    return answer;
  }

  /** Encenderlo no pide nada; apagarlo, el PIN de ahora. */
  async agentsPin({ on, pin }) {
    this.opened();
    const answer = on === true ? { ok: true } : await this.tried(pin);
    if (answer.ok) {
      this.opened().setAgentsPin(on === true);
      this.forget();
    }
    return answer;
  }

  /** Cambió cómo se les pregunta a los agentes: lo que ya tenían permitido empieza de nuevo. */
  forget() {
    for (const session of this.broker.links) {
      session.grantedAt = undefined;
      session.approved.clear();
    }
  }

  async newCodes({ pin }) {
    this.opened();
    const answer = await this.tried(pin);
    if (answer.ok) this.codes = await this.opened().renewCodes();
    return answer;
  }

  copyCodes() {
    this.opened();
    return this.toClipboard((this.codes ?? []).join("\n"), true);
  }

  codesSaved() {
    this.codes = null;
    return {};
  }

  setting({ name, value }) {
    if (!Object.hasOwn(SETTINGS, String(name))) throw new VaultError(`Unknown setting: ${name}`);
    this.opened().setSetting(name, value);
    if (name === "days") this.broker.log.prune();
    return {};
  }

  /** Cuánto se borraría al bajar un límite: usos del historial o contraseñas anteriores. */
  losing({ name, value }) {
    this.opened();
    if (!["days", "keep"].includes(name) || !SETTINGS[name].includes(value)) throw new VaultError(`Unknown setting: ${name}`);
    return { count: name === "days" ? this.broker.log.older(value) : this.vault.overflow(value) };
  }

  // ── Lo que se ve ──

  /** Todo lo que dibuja la página, sin ningún valor secreto. `id`: la entrada elegida. `log`: qué página del historial. */
  state({ id, log }) {
    let vault;
    try {
      vault = this.vault;
    } catch (e) {
      console.error(`vault: ${e.message}`);
      return { gate: "error", recover: this.hasCodes() };
    }
    const { permits } = this.broker;
    const gate = this.renewing ? "newpin" : vault.locked ? "locked" : this.codes ? "codes" : vault.settings.welcomed ? null : "first";
    const base = { gate, wait: permits.wait, pin: vault.hasPin, settings: vault.settings,
      // Cerrada, si estaba encendido es que el equipo lo tiene.
      hello: { on: vault.hello !== null && this.broker.hello.windows, can: this.broker.hello.ready } };
    if (gate) return { ...base, codes: gate === "codes" ? this.codes : [], some: vault.count > 0 };
    vault.emptyTrash();
    const entries = [...vault.entries.values()].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
    const chosen = entries.find((e) => e.id === id);
    return {
      ...base, agents: vault.agentsPin, left: vault.codes, folders: vault.folders,
      entries: entries.map((e) => this.row(vault, e)),
      detail: chosen ? this.detail(vault, chosen) : null, health: this.health(entries),
      ...(log ? { log: this.history(vault, log) } : {}),
    };
  }

  // ── Salud ──

  level(field) {
    if (!this.levels.has(field)) this.levels.set(field, generate.strength(field.value).level);
    return this.levels.get(field);
  }

  /** Lo que conviene mirar, una vez cada entrada y con sus motivos; lo que apura va primero. */
  health(entries) {
    const live = entries.filter((e) => !e.deleted);
    const logins = live.map((e) => [e, e.kind === "login" ? e.fields[this.vault.mainOf(e)] : null]).filter(([, f]) => f && f.value !== "" && f.type !== "file");
    const same = new Map();
    for (const [e, f] of logins) same.set(f.value, [...(same.get(f.value) ?? []), e]);
    const passwords = new Map(logins);
    return live.map((e) => {
      const why = {};
      const days = this.daysLeft(e);
      if (days !== null) why.days = days;
      const field = passwords.get(e);
      if (field) {
        const age = (this.clock - Date.parse(field.updated)) / DAY_MS;
        if (e.remind && age > e.remind) why.due = field.updated;
        const others = same.get(field.value).filter((x) => x !== e).map((x) => x.title);
        if (others.length) why.same = { titles: others.slice(0, HEALTH.named), more: Math.max(0, others.length - HEALTH.named) };
        if (HEALTH.weak.includes(this.level(field))) why.weak = true;
        if (!why.due && age > HEALTH.oldDays) why.old = field.updated;
      }
      const rank = ["days", "due", "same", "weak", "old"].findIndex((name) => why[name] !== undefined);
      return { id: e.id, title: e.title, kind: e.kind, why, rank };
    }).filter((x) => x.rank >= 0).sort((a, b) => a.rank - b.rank);
  }

  // ── Historial ──

  /** Con qué se reconoce una entrada en el registro: su id o, en lo que se anotó sin él, su nombre. */
  usedKey(u) { return u.id ?? (u.entry ? `name:${String(u.entry).toLowerCase()}` : null); }

  use(u) { return { time: u.time, client: u.client, action: u.action, what: u.what ?? null, result: u.result }; }

  /** Una página del historial, y con qué se puede filtrar. */
  history(vault, { page, client, entry }) {
    const all = this.broker.log.all();
    const title = (u) => vault.entries.get(u.id)?.title ?? u.entry ?? "";
    const entries = new Map();
    for (const u of all) if (this.usedKey(u) && !entries.has(this.usedKey(u))) entries.set(this.usedKey(u), title(u));
    const found = all.filter((u) => (!client || u.client === client) && (!entry || this.usedKey(u) === entry));
    const last = Math.max(0, Math.ceil(found.length / USES.page) - 1);
    const at = Math.min(last, Math.max(0, Number.isInteger(page) ? page : 0));
    return {
      all: all.length, total: found.length, page: at, last, from: at * USES.page,
      uses: found.slice(at * USES.page, (at + 1) * USES.page).map((u) => ({ ...this.use(u), title: title(u) })),
      clients: [...new Set(all.map((u) => u.client))].sort(),
      entries: [...entries].map(([key, name]) => ({ key, name })).sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  clearHistory() {
    this.opened();
    this.broker.log.clear();
    return {};
  }

  hasCodes() {
    if (this.damaged) return false;
    try {
      return (Vault.read(this.broker.folder)?.codes ?? []).length > 0;
    } catch {
      return false; // el archivo tampoco se puede leer
    }
  }

  row(vault, e) {
    const main = vault.mainOf(e);
    const plain = (name) => (e.kind === "login" && e.fields[name]?.secret === false ? e.fields[name].value : "");
    return {
      id: e.id, kind: e.kind, title: e.title, user: plain("USERNAME"), site: plain("URL"), folder: e.folder, favorite: e.favorite,
      days: this.daysLeft(e), trash: e.deleted ? vault.daysInTrash(e) : null,
      copy: e.kind !== "note" && main !== null && e.fields[main].type !== "file" && e.fields[main].value !== "" ? main : null,
    };
  }

  /** Los días que faltan para que venza (0: vence hoy, -1: ya venció); null si no vence pronto. */
  daysLeft(entry) {
    if (!entry.expires) return null;
    const until = expiryTime(entry.expires);
    if (until <= this.clock) return -1;
    const midnight = (time) => new Date(time).setHours(0, 0, 0, 0);
    const days = Math.round((midnight(until - 1) - midnight(this.clock)) / DAY_MS);
    return days <= EXPIRY_DAYS ? days : null;
  }

  detail(vault, e) {
    const main = vault.mainOf(e);
    const role = (name) => (name === main ? "main" : e.kind === "login" && name === "USERNAME" ? "user" : name === CODE && hasCode(e) ? "code" : e.kind === "login" && name === "URL" ? "site" : "own");
    // La nota se lee al final; lo demás, en el orden de la maqueta.
    const order = e.kind === "note" ? ["own", "main"] : ["user", "main", "code", "site", "own"];
    const fields = Object.entries(e.fields).map(([name, f]) => ({
      name, label: labelOf(name, f), role: role(name), type: f.type, secret: f.secret, set: f.value !== "", updated: f.updated,
      ...(f.secret ? {} : { value: f.value }),
      ...(e.kind === "login" && name === main && f.value ? { strength: this.level(f) } : {}),
    })).sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
    const uses = this.broker.log.all().filter((u) => (u.id ? u.id === e.id : String(u.entry ?? "").toLowerCase() === e.name.toLowerCase()));
    return {
      id: e.id, name: e.name, notes: e.description, policy: e.policy, hosts: e.hosts, fields, remind: e.kind === "login" ? e.remind : 0,
      uses: uses.slice(0, USES.shown).map((u) => this.use(u)), usedKey: uses.length ? this.usedKey(uses[0]) : null,
      previous: e.kind === "note" ? [] : e.previous.slice(0, vault.settings.keep).map((p, index) => ({ index, retired: p.retired })),
    };
  }

  /** Un campo con valor, que no sea un archivo. */
  field(id, name) {
    const e = this.entry(id);
    const field = Object.hasOwn(e.fields, String(name)) ? e.fields[name] : null;
    if (!field?.value || field.type === "file") this.gone();
    return field;
  }

  /** Una contraseña anterior. `retired` confirma que sigue siendo la que se ve: mientras tanto pudo entrar otra. */
  previous(id, { index, retired }) {
    const old = this.entry(id).previous[index];
    if (!old || old.retired !== retired) this.gone();
    return old;
  }

  reveal({ id, field, previous }) { return { value: (previous ? this.previous(id, previous) : this.field(id, field)).value }; }

  copy({ id, field, previous }) {
    const { value, secret } = previous ? { ...this.previous(id, previous), secret: true } : this.field(id, field);
    return this.toClipboard(value, secret);
  }

  goBack({ id, previous }) {
    this.previous(id, previous);
    try {
      return this.change(id, (vault) => vault.goBack(id, previous.index));
    } catch (e) {
      throw e.about === "previous" ? new VaultError(this.say("Su campo ya no está en esta entrada. Puede copiarla.", "Its field is no longer in this entry. You can copy it.")) : e;
    }
  }

  /** El código de verificación de ahora. */
  code({ id }) {
    const e = this.entry(id);
    if (!hasCode(e)) this.gone();
    return totp.code(e.fields[CODE].value, this.clock);
  }

  copyCode({ id }) { return this.toClipboard(this.code({ id }).value, true); }

  async toClipboard(text, secret) {
    const seconds = secret ? this.vault.settings.wipe : 0;
    try {
      await this.broker.clipboard.copy(text, seconds);
    } catch (e) {
      console.error(`clipboard: ${e.message}`);
      throw new VaultError(this.say("No se pudo copiar. Inténtelo otra vez.", "It could not be copied. Try again."));
    }
    return { seconds };
  }

  async wipe() {
    await this.broker.clipboard.wipe();
    return {};
  }

  open({ id }) {
    const url = browse.address(this.entry(id).fields.URL?.value);
    if (!url) throw new VaultError(this.say("Ese sitio no es una dirección web.", "That site is not a web address."));
    this.broker.browse(url);
    return {};
  }

  // ── Cambiar ──

  /** Una entrada como la llena el editor, con sus valores. */
  form({ id }) {
    const e = this.entry(id);
    const main = this.vault.mainOf(e);
    const fixed = e.kind === "login" ? ["USERNAME", "URL", ...(hasCode(e) ? [CODE] : [])] : [];
    const shown = (f) => (f.type === "file" ? undefined : f.value);
    return {
      id: e.id, kind: e.kind, title: e.title, folder: e.folder ?? "", notes: e.description, policy: e.policy, hosts: e.hosts,
      username: e.fields.USERNAME && e.kind === "login" ? e.fields.USERNAME.value : "", site: e.fields.URL && e.kind === "login" ? e.fields.URL.value : "",
      variable: e.kind === "api" ? main ?? "" : "", expires: e.expires?.slice(0, 10) ?? "", secret: main ? shown(e.fields[main]) : "", code: hasCode(e) ? e.fields[CODE].value : "", remind: e.remind, type: main ? e.fields[main].type : "text",
      custom: Object.entries(e.fields).filter(([name]) => name !== main && !fixed.includes(name))
        .map(([name, f]) => ({ name, label: labelOf(name, f), value: shown(f), secret: f.secret, type: f.type })),
    };
  }

  save({ form }) {
    const vault = this.opened();
    if (!String(form?.title ?? "").trim()) throw new VaultError(this.say("Póngale un título.", "Give it a title."));
    if (form.id) this.entry(form.id);
    let entry;
    try {
      entry = vault.write(form);
    } catch (e) {
      if (e.about === "code") return { problem: this.explain(e.about) };
      throw e instanceof VaultError ? new VaultError(this.explain(e.about)) : e;
    }
    vault.save();
    return { id: entry.id };
  }

  explain(about) {
    if (about?.startsWith("field:")) {
      const label = about.slice("field:".length);
      return this.say(`Ese valor no sirve para ${label}.`, `That value does not fit ${label}.`);
    }
    switch (about) {
      case "hosts": return this.say("Los sitios van como api.ejemplo.com, separados por comas.", "Sites go like api.example.com, separated by commas.");
      case "code": return this.say("Esa clave no es válida. Cópiela otra vez del sitio.", "That key is not valid. Copy it again from the site.");
      case "variable": return this.say("El nombre de la variable lleva letras, números y guiones bajos.", "The variable name takes letters, digits and underscores.");
      case "full": return this.say("La Bóveda está llena.", "The vault is full.");
      default: return this.say("Hay un dato demasiado largo o que no sirve.", "Something is too long or not valid.");
    }
  }

  /** Cambia algo de una entrada y lo guarda. */
  change(id, work) {
    this.entry(id);
    work(this.vault);
    this.vault.save();
    return {};
  }

  favorite({ id, on }) { return this.change(id, (vault) => vault.mark(id, { favorite: on === true })); }

  policy({ id, policy }) { return this.change(id, (vault) => vault.mark(id, { policy })); }

  trash({ id }) { return this.change(id, (vault) => vault.trash(id)); }

  restore({ id }) { return this.change(id, (vault) => vault.restore(id)); }

  purge({ id }) { return this.change(id, (vault) => vault.purge(id)); }

  addFolder({ name }) { return this.folder((vault) => vault.addFolder(name)); }

  renameFolder({ id, name }) { return this.folder((vault) => vault.renameFolder(id, name)); }

  removeFolder({ id }) { return this.folder((vault) => vault.removeFolder(id)); }

  folder(work) {
    const vault = this.opened();
    let made;
    try {
      made = work(vault);
    } catch (e) {
      if (e instanceof FolderTaken) throw new VaultError(this.say("Ya hay una carpeta con ese nombre.", "There is already a folder with that name."));
      throw e instanceof VaultError ? new VaultError(this.say("Escriba un nombre, de hasta 40 letras.", "Type a name, up to 40 letters.")) : e;
    }
    vault.save();
    return { id: made?.id ?? null };
  }

  generate({ length, symbols }) { return { value: generate.password({ length, symbols: symbols !== false }).value }; }

  strength({ value }) { return { level: generate.strength(value).level }; }

  // ── Archivos ──

  async pick(title, filters) {
    return this.during(async () => (await this.broker.host.call("files/pick", { title, multiple: false, ...(filters ? { filters } : {}) }))?.files?.[0] ?? null);
  }

  read(file, max) {
    if (fs.statSync(file).size > max) throw new VaultError(this.say("Ese archivo pesa demasiado.", "That file is too large."));
    return fs.readFileSync(file);
  }

  /** Cambia el archivo guardado en un campo por otro que elige la persona. */
  async pickFile({ id, field }) {
    const e = this.entry(id);
    if (!Object.hasOwn(e.fields, String(field)) || e.fields[field].type !== "file") this.gone();
    const file = await this.pick(this.say(`Archivo para ${labelOf(field, e.fields[field])}`, `File for ${labelOf(field, e.fields[field])}`));
    if (!file) return { cancelled: true };
    const bytes = this.read(file, TYPES.file);
    return this.change(id, (vault) => vault.setFile(id, field, bytes));
  }

  // ── Exportar ──

  /** Guarda un respaldo cifrado en Descargas. Con PIN, lo pide: lleva todo. */
  async exportDo({ pin, phrase }) {
    const vault = this.opened();
    if (!backup.acceptable(phrase)) throw new VaultError(this.say("Lleva 12 caracteres o más.", "It takes 12 characters or more."));
    if (vault.hasPin) {
      const answer = await this.tried(pin);
      if (!answer.ok) return answer;
    }
    const entries = [...this.opened().entries.values()];
    const content = { schema: 1, folders: vault.folders, entries };
    const bytes = await this.during(() => backup.seal(phrase, content));
    const file = this.place(bytes);
    this.exported = file;
    return { ok: true, name: path.basename(file), folder: path.basename(path.dirname(file)), count: entries.length, trash: entries.some((e) => e.deleted) };
  }

  /** Escribe un respaldo en Descargas sin pisar otro del mismo día. */
  place(bytes) {
    const folder = this.broker.places.downloads();
    const now = this.broker.now();
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
    for (let n = 1; ; n++) {
      const file = path.join(folder, `boveda-${day}${n === 1 ? "" : `-${n}`}.keyward`);
      try {
        fs.writeFileSync(file, bytes, { flag: "wx", mode: 0o600, flush: true });
        return file;
      } catch (e) {
        if (e.code === "EEXIST") continue;
        console.error(`export: ${e.message}`);
        throw new VaultError(this.say("No se pudo guardar en Descargas.", "It could not be saved in Downloads."));
      }
    }
  }

  exportShow() {
    if (this.exported) this.broker.places.show(this.exported);
    return {};
  }

  // ── Importar ──

  async importPick({ kind }) {
    this.opened();
    this.incoming = null;
    if (kind === "own") {
      const file = await this.pick(this.say("Elija un respaldo de la Bóveda", "Choose a vault backup"), [{ name: "Keyward", extensions: ["keyward"] }]);
      if (!file) return { step: "none" };
      const bytes = this.read(file, backup.MAX_BYTES);
      if (!backup.isBackup(bytes)) throw new VaultError(this.say("Ese archivo no es un respaldo de la Bóveda.", "That file is not a vault backup."));
      this.incoming = { bytes, own: true };
      return { step: "phrase", name: path.basename(file) };
    }
    if (kind === "backup") {
      const file = await this.pick(this.say("Elija un respaldo de Keyward", "Choose a Keyward backup"), [{ name: "Keyward", extensions: ["klbk"] }]);
      if (!file) return { step: "none" };
      const bytes = this.read(file, keyward.MAX_BYTES);
      if (!keyward.isBackup(bytes)) throw new VaultError(this.say("Ese archivo no es un respaldo de Keyward.", "That file is not a Keyward backup."));
      this.incoming = { bytes, name: path.basename(file) };
      return { step: "phrase", name: this.incoming.name };
    }
    const file = await this.pick(this.say("Elija un .env", "Choose a .env"));
    if (!file) return { step: "none" };
    // Si una variable se repite, vale la última, como en cualquier .env.
    const found = new Map(dotenv.parse(this.read(file, TYPES.file).toString("utf8")).filter((v) => v.value !== "").map((v) => [v.name, v.value]));
    if (!found.size) throw new VaultError(this.say("Ese archivo no tiene variables.", "That file has no variables."));
    return this.ready([...found].map(([name, value]) => ({ form: { kind: "api", title: name.slice(0, 80), variable: name, secret: value, policy: "ask" } })), "env");
  }

  async importOpen({ phrase }) {
    const bytes = this.incoming?.bytes;
    if (!bytes) throw new VaultError(this.say("Elija el archivo otra vez.", "Choose the file again."));
    if (this.incoming.own) return this.openOwn(bytes, phrase);
    const date = (value) => (value && !Number.isNaN(Date.parse(value)) ? new Date(value).toISOString() : null);
    let items;
    try {
      items = (await keyward.open(bytes, phrase))?.map((entry) => ({
        form: keyward.form(entry, (es, en) => this.say(es, en)),
        favorite: entry.isFavorite === true, created: date(entry.createdAt), updated: date(entry.updatedAt), changed: date(entry.passwordUpdatedAt),
        previous: (entry.secret?.rotationHistory ?? []).map((h) => ({ value: h.previousValue, retired: date(h.retiredAt), reason: h.reason ?? null })),
      }));
    } catch (e) {
      console.error(`import: ${e.message}`);
      throw new VaultError(this.say("Ese respaldo está dañado.", "That backup is damaged."));
    }
    if (!items) return { ok: false, problem: this.say("Esa frase no abre el respaldo.", "That phrase does not open the backup.") };
    return this.ready(items, "backup");
  }

  async openOwn(bytes, phrase) {
    let content;
    try {
      content = await backup.open(bytes, phrase);
      if (content && !(Array.isArray(content.entries) && Array.isArray(content.folders) && content.entries.every((e) => e && typeof e === "object"))) throw new Error("unexpected content");
    } catch (e) {
      console.error(`import: ${e.message}`);
      throw new VaultError(this.say("Ese respaldo está dañado.", "That backup is damaged."));
    }
    if (!content) return { ok: false, problem: this.say("Esa frase no abre el respaldo.", "That phrase does not open the backup.") };
    const items = content.entries.map((raw) => ({ raw, form: { kind: raw.kind, title: String(raw.title ?? ""), username: raw.fields?.USERNAME?.value } }));
    const answer = this.ready(items, "own");
    this.incoming.folders = content.folders;
    return { ...answer, folders: content.folders.length };
  }

  /** Deja listo lo que se va a importar, sin lo que ya está: mismo tipo, título y usuario, o la misma variable. */
  ready(items, from) {
    const vault = this.opened();
    const key = (kind, title, user) => JSON.stringify([kind, title.toLowerCase(), String(user ?? "").trim().toLowerCase()]);
    const here = new Set();
    const variables = new Set();
    const gone = new Set();
    for (const e of vault.entries.values()) {
      if (e.deleted) {
        gone.add(key(e.kind, e.title, e.kind === "login" ? e.fields.USERNAME?.value : ""));
        continue;
      }
      here.add(key(e.kind, e.title, e.kind === "login" ? e.fields.USERNAME?.value : ""));
      if (e.kind === "api") for (const name of Object.keys(e.fields)) variables.add(name);
    }
    // Lo que en el respaldo estaba en la papelera también se busca en la de aquí: si no, entraría otra vez cada vez.
    const known = ({ form, raw }) => [here, ...(raw?.deleted ? [gone] : [])].some((set) => set.has(key(form.kind, form.title, form.kind === "login" ? form.username : ""))) || (from === "env" && variables.has(form.variable));
    const fresh = items.filter((item) => !known(item));
    this.incoming = { fresh };
    return { ok: true, step: "ready", from, total: items.length, present: items.length - fresh.length };
  }

  importDo() {
    const vault = this.opened();
    const { fresh, folders } = this.incoming ?? {};
    if (!fresh) throw new VaultError(this.say("Elija el archivo otra vez.", "Choose the file again."));
    let failed = 0;
    let added = 0;
    const attempt = (work) => {
      try {
        work();
        added++;
      } catch (e) {
        if (!(e instanceof VaultError)) throw e;
        failed++;
      }
    };
    const place = folders ? this.matchFolders(vault, folders) : null;
    if (place) for (const { raw } of fresh) attempt(() => vault.adopt(raw, place.get(raw.folder) ?? null));
    else for (const { form, favorite, created, updated, changed, previous } of fresh) {
      attempt(() => {
        const entry = vault.write(form);
        entry.favorite = favorite === true;
        if (created) entry.created = created;
        if (updated) entry.updated = updated;
        if (changed && vault.mainOf(entry)) entry.fields[vault.mainOf(entry)].updated = changed;
        if (previous?.length) {
          entry.previous = previous.filter((p) => typeof p.value === "string" && p.value)
            .sort((a, b) => String(b.retired ?? "").localeCompare(String(a.retired ?? ""))).slice(0, vault.settings.keep);
        }
      });
    }
    vault.save();
    this.incoming = null;
    return { added, failed };
  }

  /** A qué carpeta de aquí va cada una del respaldo: la del mismo nombre, o una nueva. */
  matchFolders(vault, folders) {
    const place = new Map();
    for (const folder of folders) {
      const name = String(folder?.name ?? "").trim();
      const here = vault.folders.find((f) => f.name.toLowerCase() === name.toLowerCase());
      try {
        place.set(folder?.id, (here ?? vault.addFolder(name)).id);
      } catch (e) {
        if (!(e instanceof VaultError)) throw e; // sin carpeta, sus entradas quedan en Todas
      }
    }
    return place;
  }

  importCancel() {
    this.incoming = null;
    return {};
  }
}

module.exports = { Screen };
