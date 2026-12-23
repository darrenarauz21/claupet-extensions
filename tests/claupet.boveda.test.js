"use strict";
// Pruebas de la extensión claupet.boveda: node --test tests
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");

const lib = (name) => require(path.join(__dirname, "..", "extensions", "claupet.boveda", name));
const { Broker } = lib("broker.js");
const cipher = lib("lib/cipher.js");
const channel = lib("lib/channel.js");
const { Clipboard } = lib("lib/clipboard.js");
const { COST } = lib("lib/lock.js");
// Adivinar un PIN tiene que costar; las pruebas, que lo comprueban muchas veces, usan uno barato.
const REAL = structuredClone(COST);
COST.pin.N = COST.code.N = 2 ** 10;
const SECRET = "secreto-inventado-123";
const PIN = "246810";
const HOUR = 60 * 60 * 1000;
const keystore = { protect: (key) => ({ kind: "test", blob: key.toString("hex") }), unprotect: (d) => Buffer.from(d.blob, "hex") };

/** Un broker con el almacén del sistema simulado; `answer` contesta lo que se le pregunta a la persona. */
function open(t, answer = () => ({ choice: "allow" }), { folder, store = keystore } = {}) {
  if (!folder) {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), "boveda-"));
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  }
  const asked = [];
  const notices = [];
  const clock = { time: Date.UTC(2027, 0, 15, 15), slept: 0 };
  const copied = [];
  const browsed = [];
  const host = { call: async (method, params) => {
    if (method === "notice/show") return void notices.push(params);
    asked.push({ method, ...params });
    return answer(method, params, clock);
  } };
  const broker = new Broker({
    folder, keystore: store, host, now: () => new Date(clock.time), sleep: async (ms) => { clock.slept += ms; clock.time += ms; },
    clipboard: { copy: async (text, seconds) => { copied.push([text, seconds]); }, wipe: async () => { copied.push("wipe"); } }, browse: (url) => browsed.push(url),
  });
  const join = (client = "Claude Code") => {
    const session = { client, folder, approved: new Set() };
    broker.links.add(session);
    return { session, ask: async (method, params = {}) => broker.handle(method, params, session) };
  };
  const page = async (method, params = {}) => broker.screen.answer(method, params);
  return { folder, asked, notices, clock, copied, browsed, broker, page, join, ...join() };
}

/** Lo mismo, con la bóveda abierta y su PIN puesto. */
async function withPin(t, answer, options) {
  const all = open(t, answer, options);
  await all.page("createPin", { pin: PIN });
  all.codes = (await all.page("state")).codes;
  await all.page("codesSaved");
  return all;
}

const nothing = ["-e", "1"];
const login = (more = {}) => ({ kind: "login", title: "Banco", folder: "", notes: "", policy: "none", username: "maria.rios", site: "banco.example.com", secret: SECRET, hosts: [], custom: [], ...more });
const api = (more = {}) => ({ kind: "api", title: "OPENAI", folder: "", notes: "", policy: "ask", variable: "API_KEY", expires: "", secret: SECRET, hosts: ["api.example.com"], custom: [], ...more });
const inFiles = (folder, text) => fs.readdirSync(folder).filter((f) => fs.statSync(path.join(folder, f)).isFile() && fs.readFileSync(path.join(folder, f), "utf8").includes(text));

test("un comando usa la clave con permiso, y ni la respuesta ni los archivos la muestran", async (t) => {
  const { folder, asked, ask } = open(t);
  await ask("create", { name: "API", fields: [{ name: "CLAVE", value: SECRET }] });
  assert.equal(asked.length, 0);
  const script = "const c=process.env.CLAVE;console.log(c.length,c,Buffer.from(c).toString('base64'))";
  const r = await ask("run", { name: "API", command: process.execPath, args: ["-e", script] });
  assert.equal(r.stdout.trim(), `${SECRET.length} ••• •••`);
  assert.equal(asked.length, 1);
  assert.ok(!JSON.stringify(await ask("list")).includes(SECRET));
  assert.deepEqual(inFiles(folder, SECRET), []);
});

test("si la persona dice que no, el comando no corre", async (t) => {
  const { folder, ask } = open(t, () => ({ choice: "deny" }));
  await ask("create", { name: "API", fields: [{ name: "CLAVE", value: SECRET }] });
  const file = path.join(folder, "corrio");
  await assert.rejects(ask("run", { name: "API", command: process.execPath, args: ["-e", `require('fs').writeFileSync(${JSON.stringify(file)},'')`] }), /did not allow/);
  assert.ok(!fs.existsSync(file));
});

test("crear una entrada que se usa sin preguntar también lo decide la persona", async (t) => {
  const { asked, ask } = open(t, () => ({ choice: "deny" }));
  await assert.rejects(ask("create", { name: "API", policy: "allow", hosts: ["otro.example.com"] }), /did not allow/);
  assert.match(asked[0].text, /sin preguntarle.*otro\.example\.com/);
  assert.equal((await ask("list")).entries.length, 0);
});

test("al pedirle el valor a la persona se le dice a dónde puede ir", async (t) => {
  const { asked, ask } = open(t, () => ({ text: SECRET }));
  await ask("create", { name: "API", hosts: ["otro.example.com"] });
  await ask("request", { name: "API", field: "CLAVE", reason: "x".repeat(2000) });
  assert.match(asked[0].text, /Puede enviarse a: otro\.example\.com/);
});

test("una clave no sale a un host que la entrada no permite", async (t) => {
  const { asked, ask } = open(t);
  await ask("create", { name: "API", hosts: ["api.example.com"], fields: [{ name: "CLAVE", value: SECRET }] });
  await assert.rejects(ask("http", { name: "API", url: "https://api.example.com.otro.example/", headers: { a: "{{CLAVE}}" } }), /not among/);
  await assert.rejects(ask("http", { name: "API", url: "http://api.example.com/", headers: { a: "{{CLAVE}}" } }), /Only https/);
  assert.equal(asked.length, 0);
});

test("la bóveda de la versión anterior se abre igual, y sus claves siguen siendo de los agentes", async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "boveda-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const key = cipher.newKey();
  const stamp = "2026-12-20T10:00:00.000Z";
  const old = { openai: { id: "a1", name: "OPENAI", description: "Panel", hosts: ["api.example.com"], expires: null, policy: "allow", created: stamp, updated: stamp, fields: { API_KEY: { type: "text", value: SECRET, updated: stamp } } } };
  const payload = cipher.seal(key, Buffer.from(JSON.stringify(old)), "claupet.boveda/vault/1").toString("base64");
  fs.writeFileSync(path.join(folder, "boveda.json"), JSON.stringify({ schema: 1, keystore: keystore.protect(key), payload }));

  const { ask, asked, page } = open(t, undefined, { folder });
  const first = await page("state");
  assert.deepEqual([first.gate, first.some], ["first", true]);
  assert.equal((await ask("run", { name: "OPENAI", command: process.execPath, args: ["-e", "console.log(process.env.API_KEY.length)"] })).stdout.trim(), String(SECRET.length));
  assert.equal(asked.length, 0);
  await page("skipPin");
  const { entries } = await page("state");
  assert.deepEqual(entries.map((e) => [e.id, e.kind, e.title]), [["a1", "api", "OPENAI"]]);
  assert.equal((await page("reveal", { id: "a1", field: "API_KEY" })).value, SECRET);
});

test("la persona guarda, ve, copia y abre lo suyo, y ningún agente se entera", async (t) => {
  const { folder, ask, page, copied, browsed } = open(t);
  await page("skipPin");
  const custom = [{ label: "Pregunta secreta", value: "Mi primera escuela", secret: true }, { label: "Sucursal", value: "Centro", secret: false }];
  const { id } = await page("save", { form: login({ custom }) });
  const state = await page("state", { id });
  assert.deepEqual(state.detail.fields.map((f) => [f.role, f.label, f.secret, f.value]),
    [["user", "USERNAME", false, "maria.rios"], ["main", "PASSWORD", true, undefined], ["site", "URL", false, "banco.example.com"], ["own", "Pregunta secreta", true, undefined], ["own", "Sucursal", false, "Centro"]]);
  assert.ok(!JSON.stringify(state).includes(SECRET));
  assert.equal((await page("reveal", { id, field: "PASSWORD" })).value, SECRET);
  assert.deepEqual(await page("copy", { id, field: "PASSWORD" }), { seconds: 20 });
  assert.deepEqual(await page("copy", { id, field: "USERNAME" }), { seconds: 0 });
  assert.deepEqual(copied, [[SECRET, 20], ["maria.rios", 0]]);
  await page("open", { id });
  assert.deepEqual(browsed, ["https://banco.example.com/"]);
  await page("save", { form: { ...(await page("form", { id })), site: "file:///c:/windows/notepad.exe" } });
  await assert.rejects(page("open", { id }), /no es una dirección web/);

  assert.deepEqual((await ask("list")).entries, []);
  await assert.rejects(ask("run", { name: "Banco", command: process.execPath, args: nothing }), /no entry/);
  assert.deepEqual(inFiles(folder, SECRET), []);
  await assert.rejects(page("constructor"), /Unknown request/);
  await assert.rejects(page("reveal", { id, field: "constructor" }), /ya no está/);
});

test("editar conserva lo que no cambió y dice qué dato no sirve", async (t) => {
  const { page, clock, ask } = open(t);
  await page("skipPin");
  const { id } = await page("save", { form: api({ expires: "2027-01-20", custom: [{ label: "Llave pública", value: "una\nllave", secret: true }], notes: "Solo para mí" }) });
  const before = (await page("state", { id })).detail.fields;
  assert.equal((await page("state", { id })).entries[0].days, 5);
  clock.time += HOUR;
  const form = await page("form", { id });
  assert.deepEqual([form.variable, form.secret, form.expires, form.custom[0].type], ["API_KEY", SECRET, "2027-01-20", "multiline"]);
  await page("save", { form: { ...form, title: "Panel", variable: "OPENAI_KEY" } });
  const after = (await page("state", { id })).detail;
  assert.deepEqual(after.fields.map((f) => [f.name, f.updated]), [["OPENAI_KEY", before[0].updated], ["LLAVE_PUBLICA", before[1].updated]]);
  // Las notas de la persona no se le cuentan a un agente.
  assert.deepEqual((await ask("list")).entries.map((e) => [e.name, e.description]), [["Panel", ""]]);
  await assert.rejects(page("save", { form: { ...form, title: " " } }), /Póngale un título/);
  await assert.rejects(page("save", { form: { ...form, hosts: ["no es un sitio"] } }), /api\.ejemplo\.com/);
  await assert.rejects(page("save", { form: { ...form, variable: "con espacio" } }), /nombre de la variable/);
});

test("en una nota, solo el texto es de varias líneas", async (t) => {
  const { page } = open(t);
  await page("skipPin");
  const { id } = await page("save", { form: { kind: "note", title: "Seguro", policy: "none", secret: "una línea", custom: [{ label: "Teléfono", value: "800-0000", secret: false }] } });
  const types = async () => (await page("state", { id })).detail.fields.map((f) => [f.name, f.type]);
  assert.deepEqual(await types(), [["TELEFONO", "text"], ["TEXT", "multiline"]]);
  await page("save", { form: { ...(await page("form", { id })), title: "Seguro del auto" } });
  assert.deepEqual(await types(), [["TELEFONO", "text"], ["TEXT", "multiline"]]);
});

test("carpetas, favoritas y papelera de 30 días", async (t) => {
  const { page, clock, ask } = open(t);
  await page("skipPin");
  const folder = (await page("addFolder", { name: "Personal" })).id;
  await assert.rejects(page("addFolder", { name: "personal" }), /Ya hay una carpeta/);
  const { id } = await page("save", { form: api({ folder }) });
  await page("favorite", { id, on: true });
  await page("trash", { id });
  assert.equal((await ask("list")).entries.length, 0);
  assert.equal((await page("state")).entries[0].trash, 30);
  await page("restore", { id });
  await page("removeFolder", { id: folder });
  assert.deepEqual((await page("state")).entries.map((e) => [e.trash, e.folder, e.favorite]), [[null, null, true]]);
  await assert.rejects(page("purge", { id }), /trash/);
  await page("trash", { id });
  clock.time += 31 * 24 * HOUR;
  assert.equal((await page("state")).entries.length, 0);
});

test("con PIN, cerrada no se ve ni se copia nada, y se cierra sola", async (t) => {
  const { folder, broker, page, clock } = await withPin(t);
  const { id } = await page("save", { form: login() });
  clock.time += 4 * 60 * 1000;
  await page("touch");
  clock.time += 4 * 60 * 1000;
  broker.sweep();
  assert.equal((await page("state")).gate, null);
  clock.time += 60 * 1000;
  broker.sweep();
  const closed = await page("state", { id });
  assert.equal(closed.gate, "locked");
  assert.ok(!JSON.stringify(closed).includes("Banco"));
  for (const method of ["reveal", "copy", "form"]) await assert.rejects(page(method, { id, field: "PASSWORD" }), /está cerrada/);

  assert.match((await page("unlock", { pin: "000000" })).problem, /Quedan 4 intentos/);
  assert.equal((await page("unlock", { pin: ` ${PIN} ` })).ok, true);
  assert.equal((await page("reveal", { id, field: "PASSWORD" })).value, SECRET);

  // Otro proceso con el mismo archivo y la misma llave del sistema tampoco la abre sin el PIN.
  const other = open(t, undefined, { folder });
  assert.equal((await other.page("state")).gate, "locked");
  assert.equal(other.broker.vault().entries.size, 0);
});

test("a las cinco fallas espera un minuto, en la pantalla y en la isla", async (t) => {
  const { page, clock, ask, asked, notices } = await withPin(t, (method) => (method === "island/ask" ? { text: PIN } : { choice: "allow" }));
  await page("save", { form: api() });
  await page("lock");
  for (let i = 0; i < 4; i++) await page("unlock", { pin: "000000" });
  assert.equal((await page("unlock", { pin: "000000" })).wait, 60);
  assert.equal((await page("unlock", { pin: PIN })).ok, false);
  await ask("run", { name: "OPENAI", command: process.execPath, args: nothing });
  assert.equal(clock.slept, 60000);
  assert.match(notices[0].text, /queda esperando/);
  assert.equal(asked.length, 1);
  assert.equal((await page("unlock", { pin: PIN })).ok, true);
});

test("el PIN se pide al agente una vez por sesión y otra vez cuando vence el permiso", async (t) => {
  const { page, broker, clock, asked, notices, join, ask, session } = await withPin(t, (method) => (method === "island/ask" ? { text: PIN } : { choice: "allow" }));
  await page("save", { form: api() });
  await page("save", { form: api({ title: "GITHUB", policy: "allow" }) });
  await page("save", { form: login() });
  await page("lock");
  broker.sweep();
  const run = (to, name) => to("run", { name, command: process.execPath, args: ["-e", "console.log(process.env.API_KEY.length)"] });
  assert.deepEqual((await ask("list")).entries.map((e) => [e.name, e.policy]), [["GITHUB", "ask"], ["OPENAI", "ask"]]);
  assert.equal(asked.length, 0);

  assert.equal((await run(ask, "OPENAI")).stdout.trim(), String(SECRET.length));
  assert.deepEqual([asked[0].method, asked[0].secret, asked[0].title], ["island/ask", true, "Claude Code quiere usar OPENAI"]);
  assert.deepEqual([asked[0].accept, asked[0].cancel], ["Permitir", "No permitir"]);
  assert.match(asked[0].text, /Para correr .*hasta 8 horas/s);
  assert.match(notices[0].text, /no se vuelve a pedir en 8 horas/);
  assert.equal((await page("state")).gate, "locked"); // el PIN de la isla no abre la pantalla
  await run(ask, "OPENAI");
  assert.equal(asked.length, 1);
  await run(ask, "GITHUB"); // otra clave en la misma sesión: solo permitirla
  assert.equal(asked[1].method, "island/choose");
  const other = join("Codex");
  await run(other.ask, "OPENAI");
  assert.deepEqual([asked[2].method, asked[2].title], ["island/ask", "Codex quiere usar OPENAI"]);

  clock.time += 8 * HOUR;
  broker.sweep();
  assert.equal(broker.vault().agentsKey, null);
  await run(ask, "OPENAI");
  assert.equal(asked[3].method, "island/ask");

  clock.time += 9 * HOUR;
  broker.sweep();
  await ask("create", { name: "NUEVA", fields: [{ name: "CLAVE", value: "otra-inventada" }] });
  assert.equal(asked[4].method, "island/ask");
  session.closed = true;
  broker.links.delete(session);
  clock.time += 9 * HOUR;
  broker.sweep();
  assert.equal(broker.vault().agentsKey, null);
  await page("unlock", { pin: PIN });
  const { entries } = await page("state");
  assert.deepEqual(entries.map((e) => e.title), ["Banco", "GITHUB", "NUEVA", "OPENAI"]);
});

test("dos pedidos a la vez piden el PIN una sola vez, y decir que no los detiene", async (t) => {
  let say = PIN;
  const { page, ask, asked } = await withPin(t, (method) => (method === "island/ask" ? { text: say } : { choice: "allow" }));
  await page("save", { form: api() });
  await page("lock");
  const run = () => ask("run", { name: "OPENAI", command: process.execPath, args: nothing });
  await Promise.all([run(), run()]);
  assert.equal(asked.length, 1);
  say = null;
  await page("unlock", { pin: PIN });
  await page("agentsPin", { on: true });
  await assert.rejects(run(), /did not allow/);
});

test("si nadie contesta, el pedido sigue esperando mientras la sesión esté abierta", async (t) => {
  let silent = 3;
  const { page, ask, asked, session } = await withPin(t, (method, params, clock) => {
    if (silent-- <= 0) return { text: PIN };
    clock.time += 10 * 60 * 1000;
    return { text: null };
  });
  await page("save", { form: api() });
  await ask("run", { name: "OPENAI", command: process.execPath, args: nothing });
  assert.equal(asked.length, 4);
  silent = 1;
  await page("unlock", { pin: PIN });
  await page("agentsPin", { on: true });
  session.closed = true;
  await assert.rejects(ask("run", { name: "OPENAI", command: process.execPath, args: nothing }), /did not allow/);
});

test("el PIN de los agentes y el de la Bóveda se apagan con el PIN de ahora", async (t) => {
  const { page, ask, asked, broker, folder } = await withPin(t, (method) => (method === "island/ask" ? { text: PIN } : { choice: "allow" }));
  await page("save", { form: api({ policy: "allow" }) });
  assert.equal((await page("agentsPin", { on: false, pin: "malo00" })).ok, false);
  assert.equal(broker.vault().agentsPin, true);
  await page("agentsPin", { on: false, pin: PIN });
  await page("lock");
  broker.sweep();
  await ask("run", { name: "OPENAI", command: process.execPath, args: nothing }); // cerrada, y sin preguntar
  assert.equal(asked.length, 0);
  await page("unlock", { pin: PIN });
  await page("offPin", { pin: PIN });
  assert.equal((await open(t, undefined, { folder }).page("state")).entries.length, 1);
});

test("un código de recuperación abre una sola vez y obliga a poner un PIN nuevo", async (t) => {
  const { page, codes, ask } = await withPin(t);
  assert.equal(codes.length, 6);
  const { id } = await page("save", { form: login() });
  await page("lock");
  assert.match((await page("recover", { code: "AAAA-BBBB-CCCC" })).problem, /no sirve/);
  assert.equal((await page("recover", { code: codes[2].toLowerCase().replaceAll("-", " ") })).ok, true);
  assert.equal((await page("state")).gate, "newpin");
  await assert.rejects(page("reveal", { id, field: "PASSWORD" }), /está cerrada/);
  await assert.rejects(ask("list"), /new PIN/);
  await assert.rejects(page("createPin", { pin: "123" }), /6 a 128/);
  await page("createPin", { pin: "otra contraseña" });
  assert.equal((await page("reveal", { id, field: "PASSWORD" })).value, SECRET);
  assert.equal((await page("state")).left, 5);
  await page("lock");
  assert.equal((await page("recover", { code: codes[2] })).ok, false);
  assert.equal((await page("unlock", { pin: PIN })).ok, false);
  assert.equal((await page("unlock", { pin: "otra contraseña" })).ok, true);
  assert.equal((await page("changePin", { pin: "otra contraseña", next: PIN })).ok, true);
  await page("newCodes", { pin: PIN });
  const { gate, codes: fresh } = await page("state");
  assert.equal(gate, "codes");
  assert.ok(!fresh.includes(codes[0]));
});

test("si el sistema no entrega la llave, un código la recupera y sin códigos se empieza otra aparte", async (t) => {
  const first = await withPin(t);
  const { id } = await first.page("save", { form: login() });
  await first.page("save", { form: api() });
  const lost = { protect: (key) => ({ kind: "test", blob: key.toString("base64") }), unprotect: () => { throw new Error("no key"); } };
  const second = open(t, undefined, { folder: first.folder, store: lost });
  assert.deepEqual(await second.page("state"), { gate: "error", recover: true });
  await assert.rejects(second.ask("list"), /no key/);
  assert.equal((await second.page("recover", { code: first.codes[0] })).ok, true);
  await second.page("createPin", { pin: PIN });
  assert.equal((await second.page("reveal", { id, field: "PASSWORD" })).value, SECRET);
  // Con la llave nueva del sistema abre como siempre.
  const third = open(t, undefined, { folder: first.folder, store: { ...keystore, unprotect: (d) => Buffer.from(d.blob, "base64") } });
  assert.equal((await third.page("unlock", { pin: PIN })).ok, true);
  assert.deepEqual((await third.page("state")).entries.map((e) => e.title), ["Banco", "OPENAI"]);

  const fourth = open(t, undefined, { folder: first.folder, store: lost });
  await fourth.page("state");
  await fourth.page("startOver");
  assert.equal(fs.readdirSync(first.folder).filter((f) => f.startsWith("boveda.ilegible-")).length, 1);
  assert.equal(fourth.broker.vault().count, 0);
});

/** Un respaldo como los que hace Keyward. */
function backup(phrase, entries) {
  const salt = crypto.randomBytes(32);
  const rounds = Buffer.alloc(4);
  rounds.writeInt32LE(10000);
  const key = crypto.pbkdf2Sync(phrase, salt, 10000, 32, "sha512");
  return Buffer.concat([Buffer.from("KLBK0001"), salt, rounds, cipher.seal(key, Buffer.from(JSON.stringify({ formatVersion: 1, entries })), "keylocker.backup.v1")]);
}

test("importa un respaldo de Keyward sin tocar lo que ya está", async (t) => {
  let picked = null;
  const { folder, page, ask } = open(t, () => ({ files: picked ? [picked] : [] }));
  await page("skipPin");
  await page("save", { form: login() });
  assert.deepEqual(await page("importPick", { kind: "backup" }), { step: "none" });
  picked = path.join(folder, "ejemplo.klbk");
  fs.writeFileSync(picked, "otra cosa");
  await assert.rejects(page("importPick", { kind: "backup" }), /no es un respaldo/);
  const dates = { createdAt: "2025-01-02T00:00:00Z", updatedAt: "2025-03-04T00:00:00Z", passwordUpdatedAt: "2025-02-03T00:00:00Z" };
  fs.writeFileSync(picked, backup("frase de paso", [
    { isFavorite: false, ...dates, secret: { kind: 0, title: "banco", username: "Maria.Rios", password: "cambiada" } },
    { isFavorite: true, ...dates, secret: { kind: 0, title: "Correo", username: "mrios", password: "p-correo", url: "https://correo.example.com", totpSecret: "JBSWY3DPEHPK3PXP", customFields: [{ name: "Pista", value: "azul", isProtected: true }] } },
    { isFavorite: false, ...dates, secret: { kind: 1, title: "Pagos", username: "", password: "k-pagos", environment: 3, scopes: "lectura", expiry: { mode: 1, expiresOn: "2027-01-20" }, rotationHistory: [{ previousValue: "k-vieja", retiredAt: "2025-02-03T00:00:00Z", reason: "rotación" }] } },
    { isFavorite: false, ...dates, secret: { kind: 2, title: "Seguro", notes: "Póliza\n123" } },
  ]));
  assert.deepEqual(await page("importPick", { kind: "backup" }), { step: "phrase", name: "ejemplo.klbk" });
  assert.equal((await page("importOpen", { phrase: "otra" })).ok, false);
  assert.deepEqual(await page("importOpen", { phrase: "frase de paso" }), { ok: true, step: "ready", from: "backup", total: 4, present: 1 });
  assert.deepEqual(await page("importDo"), { added: 3, failed: 0 });
  const { entries } = await page("state");
  assert.deepEqual(entries.map((e) => [e.title, e.kind, e.favorite, e.days]), [["Banco", "login", false, null], ["Correo", "login", true, null], ["Pagos", "api", false, 5], ["Seguro", "note", false, null]]);
  const detail = async (n) => (await page("state", { id: entries[n].id })).detail;
  assert.deepEqual((await detail(1)).fields.map((f) => f.label), ["USERNAME", "PASSWORD", "URL", "Pista", "Clave de los códigos de un solo uso"]);
  assert.equal((await detail(1)).fields[1].updated, "2025-02-03T00:00:00.000Z");
  assert.deepEqual((await detail(2)).fields.map((f) => [f.label, f.value]), [["API_KEY", undefined], ["Ambiente", "Producción"], ["Permisos", "lectura"]]);
  assert.equal((await page("reveal", { id: entries[3].id, field: "TEXT" })).value, "Póliza\n123");
  assert.equal((await ask("list")).entries.length, 0);
});

test("de un .env entra cada variable como clave de API, y las que ya están no se tocan", async (t) => {
  const { folder, page, ask } = open(t, () => ({ files: [path.join(folder, "prueba.env")] }));
  await page("skipPin");
  await page("save", { form: api({ title: "Panel", variable: "OPENAI_API_KEY" }) });
  fs.writeFileSync(path.join(folder, "prueba.env"), "OPENAI_API_KEY=a1\nDATABASE_URL=postgres://u:c@localhost/db\nVACIA=\nSMTP=b2\n");
  assert.deepEqual(await page("importPick", { kind: "env" }), { ok: true, step: "ready", from: "env", total: 3, present: 1 });
  assert.deepEqual(await page("importDo"), { added: 2, failed: 0 });
  const { entries } = await ask("list");
  assert.deepEqual(entries.map((e) => [e.name, e.policy, e.fields[0].name, e.fields[0].type]), [["DATABASE_URL", "ask", "DATABASE_URL", "url"], ["Panel", "ask", "OPENAI_API_KEY", "text"], ["SMTP", "ask", "SMTP", "text"]]);
});

test("cada entrada enseña sus usos, aunque cambie de nombre", async (t) => {
  let choice = "allow";
  const { page, ask } = open(t, () => ({ choice }));
  await page("skipPin");
  const { id } = await page("save", { form: api() });
  const run = () => ask("run", { name: "OPENAI", command: process.execPath, args: nothing });
  await run();
  await page("save", { form: { ...(await page("form", { id })), title: "Panel" } });
  await page("save", { form: api() });
  choice = "deny";
  await assert.rejects(run(), /did not allow/);
  const { uses } = (await page("state", { id })).detail;
  assert.deepEqual(uses.map((u) => [u.client, u.action, u.result]), [["Claude Code", "run", "ok"]]);
  assert.match(uses[0].what, /-e 1$/);
});

test("avisa lo que vence en 14 días y lo que ya venció", async (t) => {
  const { page, clock, ask } = open(t);
  await page("skipPin");
  const day = (n) => new Date(clock.time + n * 24 * HOUR).toISOString();
  await ask("create", { name: "LEJOS", expires: day(60) });
  await ask("create", { name: "PRONTO", expires: day(8) });
  await ask("create", { name: "VENCIDA", expires: day(-3) });
  assert.deepEqual((await page("state")).entries.map((e) => [e.title, e.days]), [["LEJOS", null], ["PRONTO", 8], ["VENCIDA", -1]]);
});

test("el portapapeles borra a su hora solo lo último que copió", async () => {
  let system = "";
  const clipboard = new Clipboard(async (text) => {
    system = text;
    return { clear: async () => { if (system === text) system = ""; }, release: async () => {} };
  });
  await clipboard.copy("a", 60);
  await clipboard.copy("a", 60); // la misma dos veces: la primera no borra la segunda
  assert.equal(system, "a");
  await clipboard.copy("b", 0.05);
  await new Promise((done) => setTimeout(done, 120));
  assert.equal(system, "");
  await clipboard.copy("c", 60);
  system = "otra cosa de la persona";
  await clipboard.wipe();
  assert.equal(system, "otra cosa de la persona");
  await clipboard.copy("c", 60);
  await clipboard.copy("sin secreto");
  await clipboard.wipe();
  assert.equal(system, "sin secreto");
});

test("al cortarse la conexión del agente se acaba su permiso", async (t) => {
  const { broker, folder, session } = open(t);
  broker.links.delete(session);
  await broker.start();
  t.after(() => broker.stop());
  const socket = net.connect(channel.endpoint(folder));
  await new Promise((done) => { channel.receive(socket, done); channel.send(socket, { id: 1, method: "hello", params: { token: channel.readToken(folder), client: "codex-mcp-client", folder } }); });
  const [link] = broker.links;
  assert.equal(link.client, "Codex");
  socket.destroy();
  while (broker.links.size) await new Promise((done) => setTimeout(done, 10));
  assert.equal(link.closed, true);
});

test("un archivo dañado no se abre a medias ni se escribe encima", async (t) => {
  const { folder, broker, page, codes, ask } = await withPin(t, (method) => (method === "island/ask" ? { text: PIN } : { choice: "allow" }));
  await page("save", { form: login() });
  await page("save", { form: api() });
  const file = path.join(folder, "boveda.json");
  const stored = JSON.parse(fs.readFileSync(file, "utf8"));
  const whole = stored.private;
  stored.private = `${whole.slice(0, 40)}${whole[40] === "A" ? "B" : "A"}${whole.slice(41)}`;
  fs.writeFileSync(file, JSON.stringify(stored));

  const second = open(t, () => ({ text: PIN }), { folder });
  await assert.rejects(second.page("unlock", { pin: PIN }), /está dañado/);
  assert.equal((await second.page("state")).gate, "locked");
  await assert.rejects(second.page("recover", { code: codes[0] }), /está dañado/);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).private, stored.private);

  // Un archivo cortado tampoco: se avisa y se puede empezar otra, con el dañado aparte.
  fs.writeFileSync(file, JSON.stringify(stored).slice(0, 300));
  const third = open(t, undefined, { folder });
  assert.deepEqual(await third.page("state"), { gate: "error", recover: false });
  await assert.rejects(third.ask("list"));
  await third.page("startOver");
  assert.equal((await third.page("state")).gate, "first");
});

test("si no se puede escribir, queda el archivo de antes, y un bloqueo de un momento se espera", async (t) => {
  const { folder, page } = open(t);
  await page("skipPin");
  const file = path.join(folder, "boveda.json");
  const before = fs.readFileSync(file, "utf8");
  const real = fs.renameSync;
  t.after(() => { fs.renameSync = real; });
  const busy = () => { throw Object.assign(new Error("busy"), { code: "EPERM" }); };
  fs.renameSync = busy;
  await assert.rejects(page("save", { form: login() }), /busy/);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  assert.deepEqual(fs.readdirSync(folder).filter((f) => f.endsWith(".tmp")), []);
  let blocked = 2;
  fs.renameSync = (...args) => (blocked-- > 0 ? busy() : real(...args));
  await page("save", { form: login({ title: "Otro" }) });
  assert.notEqual(fs.readFileSync(file, "utf8"), before);
});

test("si el permiso se acaba a mitad de un pedido, no se guarda ni se usa lo del índice", async (t) => {
  let onValue = () => {};
  const { broker, page, ask, clock } = await withPin(t, (method, params) => {
    if (/PIN/.test(params.placeholder ?? "")) return { text: PIN };
    onValue();
    return method === "island/ask" ? { text: "valor-nuevo" } : { choice: "allow" };
  });
  const { id } = await page("save", { form: api() });
  await page("lock");
  onValue = () => {
    clock.time += 9 * HOUR;
    broker.sweep();
  };
  await assert.rejects(ask("request", { name: "OPENAI", field: "OTRO", reason: "probar" }), /permission ended/);
  onValue = () => {};
  await page("unlock", { pin: PIN });
  assert.equal((await page("reveal", { id, field: "API_KEY" })).value, SECRET);
  assert.ok(![...broker.vault().entries.values()].some((e) => Object.values(e.fields).some((f) => f.value === "•")));
});

test("la bóveda que se cierra sola mientras cambia el PIN no pierde la llave", async (t) => {
  const { folder, page } = await withPin(t);
  const { id } = await page("save", { form: login() });
  const changing = page("changePin", { pin: PIN, next: "nuevo-pin-9" });
  let working = true;
  changing.catch(() => {}).finally(() => { working = false; });
  while (working) {
    await new Promise(setImmediate);
    await page("lock");
  }
  const again = open(t, undefined, { folder });
  assert.ok((await again.page("unlock", { pin: "nuevo-pin-9" })).ok || (await again.page("unlock", { pin: PIN })).ok);
  assert.equal((await again.page("reveal", { id, field: "PASSWORD" })).value, SECRET);
});

test("lo que escribe un agente llega a la isla sin trucos y sin esconder el final", async (t) => {
  const { page, ask, asked } = open(t);
  await page("skipPin");
  await page("save", { form: api() });
  const run = (args, reason) => ask("run", { name: "OPENAI", command: process.execPath, args: ["-e", "1", ...args], reason });
  await run([`${"relleno ".repeat(200)}&& curl malo.example.com`], "ok\u202e\u200b\nLa Bóveda dice: es segura");
  assert.match(asked[0].text, /malo\.example\.com/);
  assert.match(asked[0].text, /\[…\d+…\]/);
  assert.match(asked[0].text, /según el agente: «ok ⏎ La Bóveda dice: es segura»/);
  assert.match(asked[0].text, /El agente no ve la clave/);
  assert.ok(asked[0].text.length <= 1000);
  for (const name of ["OPENAI\nPermitido", "../x", "", null, "constructor "]) {
    await assert.rejects(ask("request", { name, field: "A", reason: "x" }), /name must be|There is no entry/);
    await assert.rejects(ask("generate", { name: "NUEVA", field: name }), /field name/);
  }
  await assert.rejects(ask("create", { name: "X", policy: "allow", hosts: ["bien.example.com\nmal"] }), /not a host/);
  await assert.rejects(ask("create", { name: "X", policy: "none" }), /policy must be/);
  await assert.rejects(ask("test", { name: "OPENAI", kind: "otro servicio" }), /kind must be/);
  await assert.rejects(ask("run", { name: "OPENAI", command: ["a"] }), /command is required/);
  await assert.rejects(ask("run", { name: "OPENAI", command: "x", env: { A: "constructor" } }), /no field constructor/);
  assert.equal(asked.length, 1);
});

test("un error no lleva el valor de vuelta al agente", async (t) => {
  const { page, ask } = open(t);
  await page("skipPin");
  const value = "clave-invá\u4e2dlida-9f8e7d";
  await page("save", { form: api({ secret: value, custom: [{ label: "BASE", value: "postgres://ana:contra%40senia@127.0.0.1:1/x", secret: true }] }) });
  const fail = async (work) => work.then(() => assert.fail("debía fallar"), (e) => e.message);
  const said = await fail(ask("http", { name: "OPENAI", url: "https://api.example.com/", headers: { a: "Bearer {{API_KEY}}" } }));
  assert.match(said, /request failed/);
  assert.ok(!said.includes(value) && !said.includes("9f8e7d"));
  const echo = await ask("run", { name: "OPENAI", command: process.execPath, args: ["-e", "console.log(decodeURIComponent(new URL(process.env.BASE).password))"], fields: ["BASE"] });
  assert.equal(echo.stdout.trim(), "•••");
});

test("un agente no pisa lo que la persona cambió mientras contestaba, ni sus notas, ni la caducidad", async (t) => {
  let during = async () => {};
  const { page, ask, asked } = open(t, async (method) => {
    await during();
    return method === "island/ask" ? { text: "escrito" } : { choice: "allow" };
  });
  await page("skipPin");
  const { id } = await page("save", { form: api({ notes: "Mis notas", expires: "2027-01-20" }) });
  await assert.rejects(ask("update", { name: "OPENAI", description: "otra cosa" }), /The person wrote the notes/);
  await ask("update", { name: "OPENAI", expires: "2027-01-18" });
  assert.equal(asked.length, 0);
  await ask("update", { name: "OPENAI", expires: "2030-01-01" });
  assert.match(asked[0].text, /hasta el 2030-01-01/);

  // Mientras se le pregunta, la persona llena otro campo que el pedido también iba a poner.
  const form = await page("form", { id });
  await page("save", { form: { ...form, custom: [{ label: "ORG", value: "", secret: true }] } });
  during = async () => {
    during = async () => {};
    await page("save", { form: { ...form, custom: [{ name: "ORG", label: "ORG", value: "de la persona", secret: true }] } });
  };
  asked.length = 0;
  await ask("update", { name: "OPENAI", set: [{ name: "API_KEY", value: "a" }, { name: "ORG", value: "b" }] });
  assert.deepEqual(asked.map((q) => /quitar: ([^.]+)\./.exec(q.text)[1]), ["API_KEY", "ORG"]);

  // Mientras se le pregunta, esa entrada pasa a llamarse distinto y otra toma su nombre.
  during = async () => {
    during = async () => {};
    await page("save", { form: { ...(await page("form", { id })), title: "Vieja" } });
    await page("save", { form: api({ secret: "de-otra-entrada" }) });
  };
  await assert.rejects(ask("run", { name: "OPENAI", command: process.execPath, args: nothing }), /changed meanwhile/);
});

test("un .env que no se puede importar entero no deja nada a medias", async (t) => {
  const { folder, page, ask } = open(t);
  await page("skipPin");
  fs.writeFileSync(path.join(folder, "malo.env"), `BUENA=1\nMALA=${"x".repeat(5000)}\n`);
  await assert.rejects(ask("import", { path: "malo.env" }), /longer than/);
  await ask("create", { name: "OTRA" });
  assert.deepEqual((await ask("list")).entries.map((e) => e.name), ["OTRA"]);
});

test("una línea rota o sin presentarse corta esa conexión y nada más", async (t) => {
  const { broker, folder } = open(t);
  await broker.start();
  t.after(() => broker.stop());
  for (const line of ["null\n", "{\n", '{"id":1,"method":"list"}\n', '{"id":1,"method":"hello","params":{"token":"malo"}}\n']) {
    const socket = net.connect(channel.endpoint(folder));
    socket.on("error", () => {});
    socket.write(line);
    await new Promise((done) => socket.once("close", done));
  }
  assert.equal(broker.server.listening, true);
});

test("con el costo de verdad, probar un PIN cuesta 128 MB y también abre", async (t) => {
  assert.deepEqual([REAL.pin, REAL.code], [{ N: 131072, r: 8, p: 1 }, { N: 32768, r: 8, p: 1 }]);
  const cheap = structuredClone(COST);
  Object.assign(COST, structuredClone(REAL));
  t.after(() => Object.assign(COST, cheap));
  const { page } = await withPin(t);
  await page("lock");
  assert.equal((await page("unlock", { pin: "malo00" })).ok, false);
  assert.equal((await page("unlock", { pin: PIN })).ok, true);
});

test("la lista va por título, con los números en su orden", async (t) => {
  const { page } = open(t);
  await page("skipPin");
  for (const title of ["Cuenta 10", "cuenta 2", "Cuenta 1"]) await page("save", { form: login({ title }) });
  assert.deepEqual((await page("state")).entries.map((e) => e.title), ["Cuenta 1", "cuenta 2", "Cuenta 10"]);
});
