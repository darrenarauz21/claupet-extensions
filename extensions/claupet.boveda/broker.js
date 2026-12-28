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
const { open } = require("./lib/browse");
const files = require("./lib/files");
const { connect } = require("./lib/host");
const { Clipboard } = require("./lib/clipboard");
const { Hello } = require("./lib/hello");
const { masker } = require("./lib/mask");
const { Permits, Declined, ISLAND, clip, plain, quote } = require("./lib/permits");
const { KINDS, probe } = require("./lib/probes");
const { Screen } = require("./lib/screen");
const runner = require("./lib/run");
const { UsageLog } = require("./lib/usage-log");
const { Vault, VaultError, TYPES, SETTINGS } = require("./lib/vault");

// Lo más que se lee de un archivo que nombra un agente: un .env o un campo file.
const MAX_FILE_BYTES = TYPES.file;
// Los usos que muestra /boveda.
const RECENT_IN_STATUS = 5;
// Los niveles de fortaleza que merecen un aviso al agente.
const WEAK = ["very-weak", "weak"];
// Caducidad: se avisa de lo que vence en estos días, se revisa cada tanto y la primera vez un rato después de abrir.
const EXPIRY = { days: 14, everyMs: 12 * 60 * 60 * 1000, firstMs: 60 * 1000 };
// Cada cuánto se mira si hay que cerrar la bóveda, y cuánto se deja descansar al sistema si no entregó la llave.
const SWEEP_MS = 5000;
const RETRY_MS = 60 * 1000;
// Cómo se presentan los agentes por MCP y cómo los conoce la persona.
const CLIENTS = [[/^claude/i, "Claude Code"], [/^codex/i, "Codex"], [/^gemini/i, "Gemini CLI"], [/copilot/i, "Copilot CLI"], [/^opencode/i, "OpenCode"]];
// Las API que vault_test conoce traen su host; las demás pruebas usan una dirección guardada.
const ADDRESS_KINDS = ["postgres", "mysql", "smtp", "ssh"];

const clientName = (name) => CLIENTS.find(([known]) => known.test(name))?.[1] ?? (clip(plain(name), ISLAND.title / 2) || "agent");
/** Lo que va en una dirección, sin sus %; tal cual si no se puede. */
function decoded(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

const samePath = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();

class Broker {
  constructor({ folder, keystore: store, host, language = "es", now = () => new Date(), sleep, clipboard = new Clipboard(), browse = open, hello = new Hello(), places = files }) {
    this.folder = folder;
    this.keystore = store;
    this.host = host;
    this.now = now;
    // Mientras la bóveda no se abrió no se sabe cuántos días eligió la persona: se guarda lo más que se puede.
    this.log = new UsageLog(folder, now, () => this.opened?.settings.days ?? Math.max(...SETTINGS.days));
    this.hello = hello;
    this.places = places;
    this.sessions = [];
    // Las conexiones de los agentes, cada una con lo que la persona le permitió.
    this.links = new Set();
    this.permits = new Permits(this, sleep);
    this.clipboard = clipboard;
    this.browse = browse;
    this.screen = new Screen(this);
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

  /**
   * La bóveda se abre la primera vez que se pide algo: abrirla puede preguntarle al sistema por la llave. Si no se pudo, no
   * se insiste con cada pedido.
   */
  vault() {
    if (this.opened) return this.opened;
    if (this.failure && this.now().getTime() - this.failure.at < RETRY_MS) throw this.failure.error;
    try {
      this.opened = Vault.open(this.folder, this.keystore, this.now);
      this.failure = null;
    } catch (error) {
      this.failure = { error, at: this.now().getTime() };
      throw error;
    }
    return this.opened;
  }

  /** Cierra lo que ya nadie está usando: la pantalla sin uso y, sin ningún permiso vigente, lo de los agentes. */
  sweep() {
    const vault = this.opened;
    if (!vault?.hasPin) return;
    const live = [...this.links].some((s) => this.permits.live(s));
    if (!vault.locked && this.screen.idle()) this.screen.lock();
    if (vault.locked) vault.relock(!live);
  }

  accept(socket) {
    let session = null;
    socket.on("error", () => socket.destroy());
    socket.on("close", () => {
      if (!session) return;
      session.closed = true;
      this.links.delete(session);
    });
    channel.receive(socket, async (message) => {
      if (!session) {
        if (message.method !== "hello" || !channel.sameToken(message.params?.token, this.token)) return socket.destroy();
        session = {
          client: clientName(String(message.params.client || "agent")),
          folder: String(message.params.folder || ""),
          // Las entradas que la persona ya dejó usar en esta sesión.
          approved: new Set(),
        };
        this.links.add(session);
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
    if (this.screen.renewing) throw new VaultError("The vault is waiting for the person to create a new PIN.");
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
    const id = () => this.opened?.find(params.name)?.id ?? null;
    const record = {
      id: typeof params.name === "string" ? id() : null,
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
      this.log.write({ ...record, id: record.id ?? id(), fields: result.fields ?? null, result: "ok" });
      return result;
    } catch (e) {
      this.log.write({ ...record, fields: null, result: e instanceof Declined ? "declined" : "error", error: e.message });
      throw e;
    }
  }

  /** Lo que se hizo, para la lista de usos: el comando que corrió, el sitio al que se llamó o el servicio que se probó. */
  what(action, params) {
    if (action === "run") return clip(plain([params.command, ...(Array.isArray(params.args) ? params.args : [])].join(" ")), ISLAND.title);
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

  /**
   * Le pregunta a la persona si deja cambiar o quitar valores que ya estaban. `fields` los dice de nuevo cada vez: mientras
   * ella contesta puede llenar otro. `agreed`: lo que ya permitió en este pedido. `kept`: si el valor de un campo queda
   * entre los anteriores.
   */
  async allowReplace(session, entry, fields, agreed = new Set(), kept = () => false) {
    for (;;) {
      const fresh = fields().filter((f) => !agreed.has(f));
      if (!fresh.length) return agreed;
      await this.permits.decide(session, this.wants(session, "cambiar", "change", entry),
        fresh.every(kept)
          ? this.say(`Va a reemplazar: ${fresh.join(", ")}. Lo que hay ahora queda entre las anteriores.`,
            `It will replace: ${fresh.join(", ")}. What is there now is kept among the previous ones.`)
          : this.say(`Va a reemplazar o quitar: ${fresh.join(", ")}. Lo que hay ahora se pierde.`,
            `It will replace or remove: ${fresh.join(", ")}. What is there now is lost.`));
      for (const f of fresh) agreed.add(f);
    }
  }

  /** El permiso para cambiar una entrada: lo que se pierde, lo que se amplía y el PIN, si a la sesión le falta. */
  async allowChange(session, name, fields, wider = () => {}, kept = () => false) {
    const agreed = await this.allowReplace(session, name, fields, new Set(), kept);
    await wider();
    await this.enter(session, "cambiar", "change", name);
    await this.allowReplace(session, name, fields, agreed, kept);
  }

  /**
   * Sumar hosts, alargar la caducidad o pasar la política a `allow` deja que las claves vayan a más lados, por más tiempo o
   * sin preguntar: lo decide la persona, no el agente.
   */
  async allowWider(session, entry, params) {
    const added = Array.isArray(params.hosts) ? params.hosts.map((h) => String(h).trim().toLowerCase()).filter((h) => !entry.hosts.includes(h)) : [];
    const freer = params.policy === "allow" && entry.policy !== "allow";
    const longer = params.expires !== undefined && entry.expires !== null && (params.expires === null || new Date(params.expires) > new Date(entry.expires));
    if (!added.length && !freer && !longer) return;
    const changes = [
      ...(added.length ? [this.say(`mandarla también a ${added.join(", ")}`, `also send it to ${added.join(", ")}`)] : []),
      ...(longer ? [this.say(params.expires === null ? "usarla sin que venza" : `usarla hasta el ${new Date(params.expires).toISOString().slice(0, 10)}`,
        params.expires === null ? "use it with no expiry" : `use it until ${new Date(params.expires).toISOString().slice(0, 10)}`)] : []),
      ...(freer ? [this.say("usarla sin preguntarle", "use it without asking you")] : []),
    ];
    await this.permits.decide(session, this.wants(session, "cambiar", "change", entry.name),
      this.say(`Quiere ${changes.join(" y ")}.`, `It wants to ${changes.join(" and ")}.`));
  }

  /** «Claude Code quiere cambiar OPENAI». */
  wants(session, es, en, name) { return this.say(`${session.client} quiere ${es} ${name}`, `${session.client} wants to ${en} ${name}`); }

  /** Antes de crear o cambiar algo sin perder nada: solo el PIN, si a la sesión le falta. */
  enter(session, es, en, name) {
    return this.permits.enter(session, this.wants(session, es, en, name), this.say("Se guarda cifrado.", "It is stored encrypted."));
  }

  /** Una entrada vencida no se usa. */
  usable(name) {
    const entry = this.vault().entry(name);
    if (this.vault().expired(entry)) throw new VaultError(`The entry "${entry.name}" expired on ${entry.expires.slice(0, 10)}. Ask the person to renew it.`);
    return this.vault().forAgents(entry);
  }

  /** Con el permiso dado, la entrada con sus valores: si mientras tanto venció o es otra, no se usa. */
  permitted(stub) {
    this.usable(stub.name);
    return this.vault().forAgents(this.vault().opened(stub.name, stub.id));
  }

  /** Lo que tapa en una respuesta o una salida los valores de la entrada. */
  masker(entry) {
    return masker(Object.values(entry.fields).flatMap((f) => {
      if (f.type === "file") return [Buffer.from(f.value, "base64").toString("utf8")];
      // De una dirección como postgres://ana:clave@host, también la clave sola.
      const inside = f.type === "url" && URL.canParse(f.value) ? new URL(f.value).password : "";
      return [f.value, ...(inside ? [inside, decoded(inside)] : [])];
    }));
  }

  /** Hace `work` con los valores de la entrada; si falla, el error sale tapado. */
  async guarded(entry, work) {
    try {
      return await work();
    } catch (e) {
      throw new VaultError(this.masker(entry)(e.message));
    }
  }

  /** El valor de un campo con valor. */
  value(entry, name) {
    const field = Object.hasOwn(entry.fields, String(name)) ? entry.fields[name] : null;
    if (!field) throw new VaultError(`The entry "${entry.name}" has no field ${name}.`);
    if (field.value === "") throw new VaultError(`The field ${name} has no value yet.`);
    return field.type === "file" ? Buffer.from(field.value, "base64").toString("utf8") : field.value;
  }

  async create(params, session) {
    const vault = this.vault();
    const fields = this.fieldsFrom(params.fields, session);
    vault.checkNew(params.name);
    vault.checkTerms(params);
    // Nacer con `allow` es lo mismo que pasar a `allow` después: lo decide la persona.
    if (params.policy === "allow") {
      await this.permits.decide(session, this.wants(session, "crear", "create", params.name),
        this.say(`Quiere usarla sin preguntarle. ${this.reach(params.hosts)}`, `It wants to use it without asking you. ${this.reach(params.hosts)}`));
    } else await this.enter(session, "crear", "create", params.name);
    const entry = vault.create({ ...params, fields });
    vault.save();
    return { created: entry.name, fields: Object.keys(entry.fields), weak: this.weak(fields) };
  }

  async update(params, session) {
    const vault = this.vault();
    const set = this.fieldsFrom(params.set, session);
    const remove = params.remove ?? [];
    const entry = vault.entry(params.name);
    vault.checkTerms(params);
    await this.allowChange(session, entry.name, () => vault.replaced(params.name, set, remove), () => this.allowWider(session, entry, params),
      (field) => vault.keeps(params.name, field) && set.some((f) => f.name === field && f.value));
    vault.opened(params.name, entry.id);
    const updated = vault.update(params.name, { ...params, set, remove });
    vault.save();
    return { updated: updated.name, fields: Object.keys(updated.fields), weak: this.weak(set) };
  }

  async generate(params, session) {
    const vault = this.vault();
    vault.checkField(params.field);
    if (!["password", "token"].includes(params.kind ?? "password")) throw new VaultError("kind must be password or token.");
    if (!vault.find(params.name)) vault.checkNew(params.name);
    await this.allowChange(session, params.name, () => vault.replaced(params.name, [{ name: params.field }]), undefined, (field) => vault.keeps(params.name, field));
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
    vault.checkField(params.field);
    if (params.type !== undefined && (!Object.hasOwn(TYPES, String(params.type)) || params.type === "file")) throw new VaultError("type is not one a person can type.");
    if (typeof params.reason !== "string" || !params.reason.trim()) throw new VaultError("reason is required: the person reads it.");
    const found = vault.find(params.name);
    if (!found) vault.checkNew(params.name);
    const terms = this.reach(found?.hosts) + (found && vault.policyOf(found) === "allow" ? this.say(" Se usa sin preguntarle.", " It is used without asking you.") : "")
      + (vault.replaced(params.name, [{ name: params.field }]).length ? this.say(" Reemplaza el valor de ahora.", " It replaces the current value.") : "");
    const why = quote(params.reason, ISLAND.quote);
    await this.permits.enter(session, this.wants(session, "pedirle un valor para", "ask you for a value for", params.name),
      this.say("Primero escriba su PIN; después, el valor.", "First type your PIN; then, the value."));
    const typed = await this.permits.ask(session, "island/ask", {
      title: this.say(`Bóveda: ${params.name} · ${params.field}`, `Vault: ${params.name} · ${params.field}`),
      // Las condiciones van primero: un motivo muy largo no las puede dejar fuera del recorte.
      text: this.say(`Se guarda cifrado y el agente no lo ve. ${terms} ${session.client} lo pide para: «${why}».`,
        `It is stored encrypted and the agent never sees it. ${terms} ${session.client} asks for it to: “${why}”.`),
      placeholder: this.say("El valor", "The value"),
      secret: true,
    });
    if (!typed) throw new Declined();
    const type = params.type ?? vault.find(params.name)?.fields[params.field]?.type ?? "text";
    const entry = vault.put(params.name, params.field, type, typed);
    vault.save();
    return { entry: entry.name, fields: [params.field], weak: this.weak([{ name: params.field, type, value: typed }]) };
  }

  async importEnv(params, session) {
    const vault = this.vault();
    const groups = dotenv.group(dotenv.parse(this.readFile(params.path, session).toString("utf8")));
    if (!groups.length) throw new VaultError("The file has no variables.");
    const replaced = () => groups.flatMap((g) => vault.replaced(g.name, g.fields).map((f) => `${g.name}.${f}`));
    const file = clip(plain(path.basename(params.path)), ISLAND.title / 2);
    const agreed = await this.allowReplace(session, file, replaced);
    await this.enter(session, "importar", "import", file);
    await this.allowReplace(session, file, replaced, agreed);
    vault.attempt(() => {
      for (const g of groups) {
        if (vault.find(g.name)) vault.update(g.name, { set: g.fields });
        else vault.create({ name: g.name, fields: g.fields });
      }
    });
    return {
      entries: groups.map((g) => ({ name: g.name, fields: g.fields.map((f) => f.name) })),
      fields: groups.flatMap((g) => g.fields.map((f) => `${g.name}.${f.name}`)),
    };
  }

  /** Un pedido HTTP con los valores puestos por el broker, solo a los hosts de la entrada. */
  async http(params, session) {
    // Primero se revisa con lo que dice el índice, sin valores: un pedido que no puede salir no llega a la persona.
    const stub = this.usable(params.name);
    const url = http.target(params.url, stub.hosts);
    const method = String(params.method ?? "GET").toUpperCase();
    this.message(params, stub);
    const where = quote(`${method} ${url.pathname}`, ISLAND.quote);
    await this.permits.use(session, stub, this.say(`Para llamar a ${url.host} (${where})`, `To call ${url.host} (${where})`), params.reason);
    const entry = this.permitted(stub);
    http.target(params.url, entry.hosts);
    const { headers, body, used } = this.message(params, entry);
    const r = await this.guarded(entry, () => {
      Object.assign(headers, this.signature(params.sign, entry, { url, method, headers, body }, used));
      return http.send({ url, method, headers, body });
    });
    const hide = this.masker(entry);
    return {
      status: r.status,
      headers: Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k, hide(v)])),
      body: hide(r.body),
      truncated: r.truncated,
      fields: [...used],
    };
  }

  /** Las cabeceras y el cuerpo de un pedido con los valores de la entrada puestos, y qué campos usó. */
  message(params, entry) {
    const used = new Set();
    const headers = {};
    if (params.headers !== undefined && (typeof params.headers !== "object" || Array.isArray(params.headers))) throw new VaultError("headers must be an object.");
    for (const [name, template] of Object.entries(params.headers ?? {})) headers[name] = http.fill(template, entry.fields, used);
    if (params.basic) {
      const pair = `${http.fill(params.basic.username ?? "", entry.fields, used)}:${http.fill(params.basic.password ?? "", entry.fields, used)}`;
      headers.Authorization = `Basic ${Buffer.from(pair).toString("base64")}`;
    }
    return { headers, used, body: params.body === undefined ? undefined : http.fill(params.body, entry.fields, used) };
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
    const stub = this.usable(params.name);
    const mapping = params.env ?? Object.fromEntries(
      (params.fields ?? Object.keys(stub.fields).filter((f) => stub.fields[f].value !== "")).map((f) => [f, f]));
    if (typeof mapping !== "object" || Array.isArray(mapping)) throw new VaultError("env must be an object: {VARIABLE: FIELD}.");
    for (const [variable, field] of Object.entries(mapping)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(variable)) throw new VaultError(`${variable} is not a valid variable name.`);
      this.value(stub, field);
    }
    const order = { command: params.command, args: params.args ?? [], shell: params.shell === true };
    runner.check({ ...order, variables: Object.fromEntries(Object.entries(mapping).map(([variable, field]) => [variable, stub.fields[field]])) });
    const line = quote([order.command, ...order.args].join(" "), ISLAND.text / 2);
    await this.permits.use(session, stub, this.say(`Para correr ${line}`, `To run ${line}`), params.reason);
    const entry = this.permitted(stub);
    const variables = {};
    for (const [variable, field] of Object.entries(mapping)) {
      this.value(entry, field);
      variables[variable] = entry.fields[field];
    }
    const r = await this.guarded(entry, () => runner.run({ ...order, cwd: session.folder || this.folder, variables, timeout: params.timeout }));
    const hide = this.masker(entry);
    return { code: r.code, signal: r.signal, timedOut: r.timedOut, stdout: hide(r.stdout), stderr: hide(r.stderr), truncated: r.truncated, fields: Object.values(mapping) };
  }

  /** Prueba si la clave de un campo sirve contra un servicio. */
  async test(params, session) {
    const stub = this.usable(params.name);
    if (!KINDS.includes(params.kind)) throw new VaultError(`kind must be one of: ${KINDS.join(", ")}.`);
    const address = ADDRESS_KINDS.includes(params.kind);
    const field = params.field ?? Object.keys(stub.fields).find((f) => stub.fields[f].value !== "" && (stub.fields[f].type === "url") === address);
    if (!field) throw new VaultError(`Say which field to test: the entry has no ${address ? "url" : "text"} field with a value.`);
    this.value(stub, field);
    if (params.key_field) this.value(stub, params.key_field);
    await this.permits.use(session, stub, this.say(`Para probar la conexión con ${params.kind}`, `To test the connection to ${params.kind}`), params.reason);
    const entry = this.permitted(stub);
    const value = this.value(entry, field);
    const key = params.key_field ? this.value(entry, params.key_field) : undefined;
    const result = await this.guarded(entry, () => probe(params.kind, value, key));
    return { ok: result.ok, detail: this.masker(entry)(result.detail), fields: [field, ...(params.key_field ? [params.key_field] : [])] };
  }

  /** Borra los valores de una entrada (todos o los de `fields`), con permiso de la persona. Los campos quedan, vacíos. */
  async revoke(params, session) {
    const vault = this.vault();
    const entry = vault.entry(params.name);
    const fields = params.fields ?? Object.entries(vault.forAgents(entry).fields).filter(([, f]) => f.value !== "").map(([name]) => name);
    if (!Array.isArray(fields) || !fields.length) throw new VaultError("There is nothing to revoke.");
    const set = fields.map((name) => ({ name, value: "" }));
    await this.allowChange(session, entry.name, () => vault.replaced(params.name, set));
    vault.opened(params.name, entry.id);
    vault.update(params.name, { set });
    vault.save();
    return { revoked: entry.name, fields };
  }

  /** Cierra sola la bóveda cuando nadie la usa. */
  watchUse() {
    setInterval(() => {
      try {
        this.sweep();
      } catch (e) {
        console.error(`sweep: ${e.message}`);
      }
    }, SWEEP_MS).unref();
  }

  /** Avisa a la persona de lo que vence pronto. Revisa al rato de abrir y después cada tanto. */
  watchExpiry() {
    const check = () => this.noticeExpiry().catch((e) => console.error(`expiry: ${e.message}`));
    setTimeout(check, EXPIRY.firstMs).unref();
    setInterval(check, EXPIRY.everyMs).unref();
  }

  async noticeExpiry() {
    const soon = this.vault().expiring(EXPIRY.days);
    this.log.prune();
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
    const lines = this.log.all().slice(0, RECENT_IN_STATUS).map((r) =>
      `${new Date(r.time).toLocaleString(this.say("es", "en"))} · ${r.client} · ${r.action} ${r.entry ?? ""} · ${r.result}`);
    const head = count === 1 ? this.say("La Bóveda tiene 1 entrada.", "The vault has 1 entry.") : this.say(`La Bóveda tiene ${count} entradas.`, `The vault has ${count} entries.`);
    return { reply: lines.length ? `${head}\n${this.say("Últimos usos:", "Last uses:")}\n${lines.join("\n")}` : head };
  }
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
      broker.watchUse();
      broker.hello.check().catch((e) => console.error(`hello: ${e.message}`));
      host.call("sessions/list", {}).then((list) => { broker.sessions = list; }, (e) => console.error(`sessions/list: ${e.message}`));
      return {};
    },
    "skill/command": (params) => {
      broker.setLanguage(params?.language);
      return broker.status();
    },
    "screen/request": (params) => {
      broker.setLanguage(params?.language);
      return broker.screen.answer(params?.method, params?.params ?? {});
    },
    "skill/event": (params) => broker?.onEvent(params),
    shutdown: async () => {
      await broker?.clipboard.wipe();
      await broker?.stop();
      return null;
    },
    exit: () => process.exit(0),
  }, () => process.exit(0));
}

if (require.main === module) main();

module.exports = { Broker };
