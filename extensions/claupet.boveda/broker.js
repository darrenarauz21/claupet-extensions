"use strict";
// El broker de la Bóveda. Claupet lo abre con la app (la habilidad escucha el evento `session`) y tiene la bóveda
// abierta. El servidor MCP de cada sesión le pide las cosas por el canal local; el broker le pregunta a la persona en
// la isla cuando hace falta y anota cada uso. Los valores no salen de este proceso.
const fs = require("fs");
const net = require("net");
const path = require("path");
const channel = require("./lib/channel");
const dotenv = require("./lib/dotenv");
const generate = require("./lib/generate");
const http = require("./lib/http");
const keystore = require("./lib/keystore");
const sign = require("./lib/sign");
const { connect } = require("./lib/host");
const { masker } = require("./lib/mask");
const { probe } = require("./lib/probes");
const screen = require("./lib/screen");
const { run } = require("./lib/run");
const { UsageLog } = require("./lib/usage-log");
const { Vault, VaultError, TYPES } = require("./lib/vault");

// Lo más que se lee de un archivo que nombra un agente: un .env o un campo file.
const MAX_FILE_BYTES = TYPES.file;
// Los usos que muestra /boveda.
const RECENT_IN_STATUS = 5;
// Los límites de la isla (island/choose e island/ask).
const ISLAND = { title: 80, text: 1000 };
// Los niveles de fortaleza que merecen un aviso al agente.
const WEAK = ["very-weak", "weak"];
// Caducidad: se avisa de lo que vence en estos días, se revisa cada tanto y la primera vez un rato después de abrir.
const EXPIRY = { days: 14, everyMs: 12 * 60 * 60 * 1000, firstMs: 60 * 1000 };
// Las API que vault_test conoce traen su host; las demás pruebas usan una dirección guardada.
const ADDRESS_KINDS = ["postgres", "mysql", "smtp", "ssh"];

const clip = (text, max) => (text.length > max ? text.slice(0, max - 1) + "…" : text);
const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

class Broker {
  constructor({ folder, keystore: store, host, language = "es", now = () => new Date() }) {
    this.folder = folder;
    this.keystore = store;
    this.host = host;
    this.now = now;
    this.log = new UsageLog(folder, now);
    this.sessions = [];
    this.setLanguage(language);
  }

  setLanguage(language) {
    this.es = !String(language ?? "es").toLowerCase().startsWith("en");
  }

  /** Lo que se le dice a la persona, en su idioma. A los agentes se les contesta en inglés. */
  say(es, en) { return this.es ? es : en; }

  start() {
    fs.mkdirSync(this.folder, { recursive: true });
    this.token = channel.writeToken(this.folder);
    const where = channel.endpoint(this.folder);
    // Un socket de Unix que quedó de una vez que el broker se cerró de golpe impide escuchar.
    if (process.platform !== "win32") fs.rmSync(where, { force: true });
    this.server = net.createServer((socket) => this.accept(socket));
    return new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(where, resolve);
    });
  }

  stop() {
    return new Promise((resolve) => (this.server ? this.server.close(() => resolve()) : resolve()));
  }

  /** La bóveda se abre la primera vez que se pide algo: abrirla puede preguntarle al sistema por la llave. */
  vault() {
    this.opened ??= Vault.open(this.folder, this.keystore, this.now);
    return this.opened;
  }

  accept(socket) {
    let session = null;
    socket.on("error", () => socket.destroy());
    channel.receive(socket, async (message) => {
      if (!session) {
        if (message.method !== "hello" || !channel.sameToken(message.params?.token, this.token)) return socket.destroy();
        session = {
          client: clip(String(message.params.client || "agent"), ISLAND.title),
          folder: String(message.params.folder || ""),
          // Las entradas con política ask que la persona ya dejó usar en esta sesión.
          approved: new Set(),
        };
        return channel.send(socket, { id: message.id, result: {} });
      }
      try {
        channel.send(socket, { id: message.id, result: await this.handle(message.method, message.params ?? {}, session) });
      } catch (e) {
        channel.send(socket, { id: message.id, error: { message: e.message } });
      }
    });
  }

  handle(method, params, session) {
    switch (method) {
      case "list": return { entries: this.vault().list(params.query) };
      case "create": return this.logged(session, "create", params, () => this.create(params, session));
      case "update": return this.logged(session, "update", params, () => this.update(params, session));
      case "generate": return this.logged(session, "generate", params, () => this.generate(params, session));
      case "request": return this.logged(session, "request", params, () => this.request(params, session));
      case "import": return this.logged(session, "import", params, () => this.importEnv(params, session));
      case "http": return this.logged(session, "http", params, () => this.http(params, session));
      case "run": return this.logged(session, "run", params, () => this.run(params, session));
      case "test": return this.logged(session, "test", params, () => this.test(params, session));
      case "revoke": return this.logged(session, "revoke", params, () => this.revoke(params, session));
      default: throw new VaultError(`Unknown request: ${method}`);
    }
  }

  /** Hace `work` y anota el uso, salga bien o no. */
  async logged(session, action, params, work) {
    const record = {
      client: session.client,
      session: this.sessionTitle(session.folder),
      folder: session.folder,
      action,
      entry: typeof params.name === "string" ? params.name : null,
      reason: typeof params.reason === "string" ? clip(params.reason, ISLAND.text) : null,
      what: this.what(action, params),
    };
    try {
      const result = await work();
      this.log.write({ ...record, fields: result.fields ?? null, result: "ok" });
      return result;
    } catch (e) {
      this.log.write({ ...record, fields: null, result: e instanceof Declined ? "declined" : "error", error: e.message });
      throw e;
    }
  }

  /** Lo que se hizo, para la lista de usos: el comando que corrió, el sitio al que se llamó o el servicio que se probó. */
  what(action, params) {
    if (action === "run") return clip([params.command, ...(Array.isArray(params.args) ? params.args : [])].join(" "), ISLAND.title);
    if (action === "test") return clip(String(params.kind ?? ""), ISLAND.title);
    if (action !== "http") return null;
    try {
      return clip(new URL(params.url).host, ISLAND.title);
    } catch {
      return null;
    }
  }

  sessionTitle(folder) {
    const matches = folder ? this.sessions.filter((s) => s.folder && samePath(s.folder, folder)) : [];
    return matches.length === 1 ? matches[0].title : null;
  }

  /** Lleva la lista de sesiones al día con el evento `session`, para anotar en qué sesión se usó cada cosa. */
  onEvent({ event, data } = {}) {
    if (event !== "session" || !data?.id) return;
    this.sessions = [...this.sessions.filter((s) => s.id !== data.id), data];
  }

  /** Lee un archivo que nombra el agente, relativo a la carpeta de su sesión. */
  readFile(file, session) {
    if (typeof file !== "string" || !file.trim()) throw new VaultError("file must be a path.");
    const full = path.resolve(session.folder || this.folder, file);
    let size;
    try {
      size = fs.statSync(full).size;
    } catch {
      throw new VaultError(`Cannot read ${full}.`);
    }
    if (size > MAX_FILE_BYTES) throw new VaultError(`${full} is larger than ${MAX_FILE_BYTES} bytes.`);
    return fs.readFileSync(full);
  }

  /** Los campos de un pedido, con el contenido de los que nombran un archivo (`file`) en vez de un valor. */
  fieldsFrom(list, session) {
    if (list === undefined) return [];
    if (!Array.isArray(list)) throw new VaultError("fields and set must be lists.");
    return list.map((f) => (f?.file === undefined ? f : { name: f.name, type: "file", value: this.readFile(f.file, session) }));
  }

  /** Los campos con valor que escribió alguien y son fáciles de adivinar. */
  weak(fields) {
    return fields
      .filter((f) => typeof f.value === "string" && (f.type ?? "text") === "text" && f.value)
      .filter((f) => WEAK.includes(generate.strength(f.value).level))
      .map((f) => f.name);
  }

  /** Le pregunta a la persona si deja cambiar o quitar valores que ya estaban. */
  async allowReplace(session, entry, fields) {
    if (!fields.length) return;
    const allowed = await this.confirm(
      this.say(`Bóveda: ${entry}`, `Vault: ${entry}`),
      this.say(`${session.client} quiere reemplazar o quitar: ${fields.join(", ")}. Lo que hay ahora se pierde.`,
        `${session.client} wants to replace or remove: ${fields.join(", ")}. What is there now is lost.`),
    );
    if (!allowed) throw new Declined();
  }

  /**
   * Sumar hosts o pasar la política a `allow` deja que las claves vayan a más lados o sin preguntar: lo decide la
   * persona, no el agente.
   */
  async allowWider(session, entry, params) {
    const added = Array.isArray(params.hosts) ? params.hosts.map((h) => String(h).trim().toLowerCase()).filter((h) => !entry.hosts.includes(h)) : [];
    const freer = params.policy === "allow" && entry.policy !== "allow";
    if (!added.length && !freer) return;
    const changes = [
      ...(added.length ? [this.say(`mandarla también a ${added.join(", ")}`, `also send it to ${added.join(", ")}`)] : []),
      ...(freer ? [this.say("usarla sin preguntarte", "use it without asking you")] : []),
    ];
    const allowed = await this.confirm(this.say(`Bóveda: ${entry.name}`, `Vault: ${entry.name}`),
      this.say(`${session.client} quiere ${changes.join(" y ")}.`, `${session.client} wants to ${changes.join(" and ")}.`));
    if (!allowed) throw new Declined();
  }

  /** Antes de usar una entrada: que no esté vencida y, con política ask, que la persona la deje usar en esta sesión. */
  async allowUse(session, entry, what, reason) {
    if (this.vault().expired(entry)) throw new VaultError(`The entry "${entry.name}" expired on ${entry.expires.slice(0, 10)}. Ask the person to renew it.`);
    if (entry.policy === "allow" || session.approved.has(entry.id)) return;
    const why = typeof reason === "string" && reason.trim() ? this.say(` Para: ${reason.trim()}.`, ` For: ${reason.trim()}.`) : "";
    const allowed = await this.confirm(this.say(`Bóveda: usar ${entry.name}`, `Vault: use ${entry.name}`),
      this.say(`${session.client} quiere usar ${entry.name} en: ${what}.${why} Si permites, puede usarla el resto de esta sesión.`,
        `${session.client} wants to use ${entry.name} in: ${what}.${why} If you allow it, it can use it for the rest of this session.`));
    if (!allowed) throw new Declined();
    session.approved.add(entry.id);
  }

  /** Lo que tapa en una respuesta o una salida los valores de la entrada. */
  masker(entry) {
    return masker(Object.values(entry.fields).map((f) => (f.type === "file" ? Buffer.from(f.value, "base64").toString("utf8") : f.value)));
  }

  /** El valor de un campo con valor. */
  value(entry, name) {
    const field = entry.fields[name];
    if (!field) throw new VaultError(`The entry "${entry.name}" has no field ${name}.`);
    if (field.value === "") throw new VaultError(`The field ${name} has no value yet.`);
    return field.type === "file" ? Buffer.from(field.value, "base64").toString("utf8") : field.value;
  }

  async confirm(title, text) {
    let answer;
    try {
      answer = await this.host.call("island/choose", {
        title: clip(title, ISLAND.title),
        text: clip(text, ISLAND.text),
        options: [{ id: "allow", label: this.say("Permitir", "Allow") }, { id: "deny", label: this.say("No", "Deny") }],
        default: "deny",
      });
    } catch (e) {
      throw new VaultError(`Could not ask the person: ${e.message}`);
    }
    return answer?.choice === "allow";
  }

  async create(params, session) {
    const vault = this.vault();
    const fields = this.fieldsFrom(params.fields, session);
    // Nacer con `allow` es lo mismo que pasar a `allow` después: lo decide la persona.
    if (params.policy === "allow") {
      const name = String(params.name ?? "");
      const allowed = await this.confirm(this.say(`Bóveda: ${name}`, `Vault: ${name}`),
        this.say(`${session.client} quiere crear ${name} y usarla sin preguntarte. ${this.reach(params.hosts)}`,
          `${session.client} wants to create ${name} and use it without asking you. ${this.reach(params.hosts)}`));
      if (!allowed) throw new Declined();
    }
    const entry = vault.create({ ...params, fields });
    vault.save();
    return { created: entry.name, fields: Object.keys(entry.fields), weak: this.weak(fields) };
  }

  async update(params, session) {
    const vault = this.vault();
    const set = this.fieldsFrom(params.set, session);
    const remove = params.remove ?? [];
    const entry = vault.entry(params.name);
    await this.allowReplace(session, entry.name, vault.replaced(params.name, set, remove));
    await this.allowWider(session, entry, params);
    const updated = vault.update(params.name, { ...params, set, remove });
    vault.save();
    return { updated: updated.name, fields: Object.keys(updated.fields), weak: this.weak(set) };
  }

  async generate(params, session) {
    const vault = this.vault();
    if (typeof params.field !== "string") throw new VaultError("field is required.");
    if (!["password", "token"].includes(params.kind ?? "password")) throw new VaultError("kind must be password or token.");
    await this.allowReplace(session, params.name, vault.replaced(params.name, [{ name: params.field }]));
    let made;
    try {
      made = params.kind === "token" ? generate.token(params) : generate.password(params);
    } catch (e) {
      throw new VaultError(e.message);
    }
    const entry = vault.put(params.name, params.field, "text", made.value);
    vault.save();
    return { entry: entry.name, fields: [params.field], bits: made.bits };
  }

  /** A dónde puede ir una clave por HTTP, dicho para la persona. */
  reach(hosts) {
    return Array.isArray(hosts) && hosts.length
      ? this.say(`Puede enviarse a: ${hosts.join(", ")}.`, `It may be sent to: ${hosts.join(", ")}.`)
      : this.say("No puede enviarse a ningún host.", "It may not be sent to any host.");
  }

  /** La persona escribe el valor en la isla: el agente nunca lo tiene. */
  async request(params, session) {
    const vault = this.vault();
    if (typeof params.field !== "string") throw new VaultError("field is required.");
    if (typeof params.reason !== "string" || !params.reason.trim()) throw new VaultError("reason is required: the person reads it.");
    const found = vault.find(params.name);
    const terms = this.reach(found?.hosts) + (found?.policy === "allow" ? this.say(" Se usa sin preguntarte.", " It is used without asking you.") : "");
    let answer;
    try {
      answer = await this.host.call("island/ask", {
        title: clip(this.say(`Bóveda: ${params.name} · ${params.field}`, `Vault: ${params.name} · ${params.field}`), ISLAND.title),
        // Las condiciones van primero: un motivo muy largo no las puede dejar fuera del recorte.
        text: clip(this.say(`Se guarda cifrado y el agente no lo ve. ${terms} ${session.client} lo pide para: ${params.reason.trim()}.`,
          `It is stored encrypted and the agent never sees it. ${terms} ${session.client} asks for it to: ${params.reason.trim()}.`), ISLAND.text),
        placeholder: this.say("El valor", "The value"),
      });
    } catch (e) {
      throw new VaultError(`Could not ask the person: ${e.message}`);
    }
    if (typeof answer?.text !== "string" || !answer.text) throw new Declined();
    const type = params.type ?? vault.find(params.name)?.fields[params.field]?.type ?? "text";
    const entry = vault.put(params.name, params.field, type, answer.text);
    vault.save();
    return { entry: entry.name, fields: [params.field], weak: this.weak([{ name: params.field, type, value: answer.text }]) };
  }

  async importEnv(params, session) {
    const vault = this.vault();
    const groups = dotenv.group(dotenv.parse(this.readFile(params.path, session).toString("utf8")));
    if (!groups.length) throw new VaultError("The file has no variables.");
    const replaced = groups.flatMap((g) => vault.replaced(g.name, g.fields).map((f) => `${g.name}.${f}`));
    await this.allowReplace(session, path.basename(String(params.path)), replaced);
    for (const g of groups) {
      if (vault.find(g.name)) vault.update(g.name, { set: g.fields });
      else vault.create({ name: g.name, fields: g.fields });
    }
    vault.save();
    return {
      entries: groups.map((g) => ({ name: g.name, fields: g.fields.map((f) => f.name) })),
      fields: groups.flatMap((g) => g.fields.map((f) => `${g.name}.${f.name}`)),
    };
  }

  /** Un pedido HTTP con los valores puestos por el broker, solo a los hosts de la entrada. */
  async http(params, session) {
    const entry = this.vault().entry(params.name);
    const url = http.target(params.url, entry.hosts);
    const method = String(params.method ?? "GET").toUpperCase();
    const used = new Set();
    const headers = {};
    if (params.headers !== undefined && (typeof params.headers !== "object" || Array.isArray(params.headers))) throw new VaultError("headers must be an object.");
    for (const [name, template] of Object.entries(params.headers ?? {})) headers[name] = http.fill(template, entry.fields, used);
    if (params.basic) {
      const pair = `${http.fill(params.basic.username ?? "", entry.fields, used)}:${http.fill(params.basic.password ?? "", entry.fields, used)}`;
      headers.Authorization = `Basic ${Buffer.from(pair).toString("base64")}`;
    }
    const body = params.body === undefined ? undefined : http.fill(params.body, entry.fields, used);
    Object.assign(headers, this.signature(params.sign, entry, { url, method, headers, body }, used));
    await this.allowUse(session, entry, `${method} ${url.origin}${url.pathname}`, params.reason);
    const r = await http.send({ url, method, headers, body });
    const hide = this.masker(entry);
    return {
      status: r.status,
      headers: Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k, hide(v)])),
      body: hide(r.body),
      truncated: r.truncated,
      fields: [...used],
    };
  }

  /** Las cabeceras de la firma que pide `spec`, calculada con los campos de la entrada. */
  signature(spec, entry, request, used) {
    if (spec === undefined) return {};
    const field = (name, fallback) => {
      const key = name ?? fallback;
      used.add(key);
      return this.value(entry, key);
    };
    try {
      switch (spec?.type) {
        case "hmac": return sign.hmacHeaders(spec, field(spec.key_field, "SECRET"), request, this.now());
        case "aws-sigv4": return sign.sigv4Headers(spec, {
          accessKey: field(spec.access_key_field, "AWS_ACCESS_KEY_ID"),
          secretKey: field(spec.secret_field, "AWS_SECRET_ACCESS_KEY"),
          sessionToken: spec.session_token_field ? field(spec.session_token_field) : undefined,
        }, request, this.now());
        case "http-signature": return sign.httpSignatureHeaders(spec, field(spec.key_field, "SECRET"), request, this.now());
        default: throw new VaultError("sign.type must be hmac, aws-sigv4 or http-signature.");
      }
    } catch (e) {
      throw e instanceof sign.SignError ? new VaultError(e.message) : e;
    }
  }

  /** Corre un programa con campos de la entrada en el entorno, en la carpeta de la sesión, y tapa su salida. */
  async run(params, session) {
    const entry = this.vault().entry(params.name);
    const mapping = params.env ?? Object.fromEntries(
      (params.fields ?? Object.keys(entry.fields).filter((f) => entry.fields[f].value !== "")).map((f) => [f, f]));
    if (typeof mapping !== "object" || Array.isArray(mapping)) throw new VaultError("env must be an object: {VARIABLE: FIELD}.");
    const variables = {};
    for (const [variable, field] of Object.entries(mapping)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable)) throw new VaultError(`${variable} is not a valid variable name.`);
      this.value(entry, field);
      variables[variable] = entry.fields[field];
    }
    const line = [params.command, ...(params.args ?? [])].join(" ");
    await this.allowUse(session, entry, clip(line, ISLAND.text / 2), params.reason);
    const r = await run({ command: params.command, args: params.args, shell: params.shell === true, cwd: session.folder || this.folder, variables, timeout: params.timeout });
    const hide = this.masker(entry);
    return { code: r.code, signal: r.signal, timedOut: r.timedOut, stdout: hide(r.stdout), stderr: hide(r.stderr), truncated: r.truncated, fields: Object.values(mapping) };
  }

  /** Prueba si la clave de un campo sirve contra un servicio. */
  async test(params, session) {
    const entry = this.vault().entry(params.name);
    const address = ADDRESS_KINDS.includes(params.kind);
    const field = params.field ?? Object.keys(entry.fields).find((f) => entry.fields[f].value !== "" && (entry.fields[f].type === "url") === address);
    if (!field) throw new VaultError(`Say which field to test: the entry has no ${address ? "url" : "text"} field with a value.`);
    const value = this.value(entry, field);
    const key = params.key_field ? this.value(entry, params.key_field) : undefined;
    await this.allowUse(session, entry, this.say(`probar la conexión con ${params.kind}`, `testing the connection to ${params.kind}`), params.reason);
    let result;
    try {
      result = await probe(params.kind, value, key);
    } catch (e) {
      throw new VaultError(e.message);
    }
    return { ok: result.ok, detail: this.masker(entry)(result.detail), fields: [field, ...(params.key_field ? [params.key_field] : [])] };
  }

  /** Borra los valores de una entrada (todos o los de `fields`), con permiso de la persona. Los campos quedan, vacíos. */
  async revoke(params, session) {
    const vault = this.vault();
    const entry = vault.entry(params.name);
    const fields = params.fields ?? Object.keys(entry.fields).filter((f) => entry.fields[f].value !== "");
    if (!Array.isArray(fields) || !fields.length) throw new VaultError("There is nothing to revoke.");
    const set = fields.map((name) => ({ name, value: "" }));
    await this.allowReplace(session, entry.name, vault.replaced(params.name, set));
    vault.update(params.name, { set });
    vault.save();
    return { revoked: entry.name, fields };
  }

  /** Avisa a la persona de lo que vence pronto. Revisa al rato de abrir y después cada tanto. */
  watchExpiry() {
    const check = () => this.noticeExpiry().catch((e) => console.error(`expiry: ${e.message}`));
    setTimeout(check, EXPIRY.firstMs).unref();
    setInterval(check, EXPIRY.everyMs).unref();
  }

  async noticeExpiry() {
    const soon = this.vault().expiring(EXPIRY.days);
    if (!soon.length) return;
    const names = soon.map((e) => `${e.name} (${e.expires.slice(0, 10)})`).join(", ");
    await this.host.call("notice/show", {
      title: clip(this.say("Bóveda: claves por vencer", "Vault: secrets expiring"), ISLAND.title),
      text: clip(this.say(`Vencidas o por vencer: ${names}.`, `Expired or expiring: ${names}.`), 300),
    });
  }

  /** Lo que contesta /boveda: cuántas entradas hay y los últimos usos. */
  status() {
    const count = this.vault().count;
    const lines = this.log.recent(RECENT_IN_STATUS).map((r) =>
      `${new Date(r.time).toLocaleString(this.say("es", "en"))} · ${r.client} · ${r.action} ${r.entry ?? ""} · ${r.result}`);
    const head = this.say(`La Bóveda tiene ${count} entradas.`, `The vault has ${count} entries.`);
    return { reply: lines.length ? `${head}\n${this.say("Últimos usos:", "Last uses:")}\n${lines.join("\n")}` : head };
  }
}

/** La persona dijo que no, o cerró la pregunta. */
class Declined extends VaultError {
  constructor() { super("The person did not allow it."); }
}

function main() {
  let broker = null;
  const host = connect(process.stdin, process.stdout, {
    async initialize(params) {
      broker = new Broker({
        folder: params?.extension?.dataFolder || process.env.CLAUPET_DATA || process.cwd(),
        keystore: keystore.forPlatform(),
        host,
        language: params?.language,
      });
      await broker.start();
      broker.watchExpiry();
      host.call("sessions/list", {}).then((list) => { broker.sessions = list; }, (e) => console.error(`sessions/list: ${e.message}`));
      return {};
    },
    "skill/command": (params) => {
      broker.setLanguage(params?.language);
      return broker.status();
    },
    "screen/request": (params) => {
      broker.setLanguage(params?.language);
      return screen.answer(broker, params?.method, params?.params ?? {});
    },
    "skill/event": (params) => broker?.onEvent(params),
    shutdown: async () => {
      await broker?.stop();
      return null;
    },
    exit: () => process.exit(0),
  }, () => process.exit(0));
}

if (require.main === module) main();

module.exports = { Broker };
