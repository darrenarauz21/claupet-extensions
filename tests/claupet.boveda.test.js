"use strict";
// Pruebas de la extensión claupet.boveda: node --test tests
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { Broker } = require(path.join(__dirname, "..", "extensions", "claupet.boveda", "broker.js"));
const screen = require(path.join(__dirname, "..", "extensions", "claupet.boveda", "lib", "screen.js"));
const SECRET = "secreto-inventado-123";

/** Un broker con el almacén del sistema simulado; `answer` contesta lo que se le pregunta a la persona. */
function open(t, answer = () => ({ choice: "allow" })) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "boveda-"));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const asked = [];
  const keystore = { protect: (key) => ({ kind: "test", blob: key.toString("hex") }), unprotect: (d) => Buffer.from(d.blob, "hex") };
  const host = { call: async (method, params) => { asked.push({ method, ...params }); return answer(method); } };
  const broker = new Broker({ folder, keystore, host });
  const session = { client: "prueba", folder, approved: new Set() };
  return { folder, asked, broker, ask: async (method, params = {}) => broker.handle(method, params, session) };
}

test("un comando usa la clave con permiso, y ni la respuesta ni los archivos la muestran", async (t) => {
  const { folder, asked, ask } = open(t);
  await ask("create", { name: "API", fields: [{ name: "CLAVE", value: SECRET }] });
  assert.equal(asked.length, 0);
  const script = "const c=process.env.CLAVE;console.log(c.length,c,Buffer.from(c).toString('base64'))";
  const r = await ask("run", { name: "API", command: process.execPath, args: ["-e", script] });
  assert.equal(r.stdout.trim(), `${SECRET.length} ••• •••`);
  assert.equal(asked.length, 1);
  assert.ok(!JSON.stringify(await ask("list")).includes(SECRET));
  for (const f of fs.readdirSync(folder)) assert.ok(!fs.readFileSync(path.join(folder, f), "utf8").includes(SECRET), f);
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
  assert.match(asked[0].text, /sin preguntarte.*otro\.example\.com/);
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

test("la pantalla crea, reemplaza y muestra los usos sin recibir nunca un valor", async (t) => {
  const { broker, asked, ask } = open(t);
  const page = (method, params = {}) => screen.answer(broker, method, params);
  assert.deepEqual(await page("list"), { entries: [] });
  assert.deepEqual(await page("create", { name: "github-deploy", value: SECRET }), { name: "github-deploy" });
  await assert.rejects(page("create", { name: "GitHub-Deploy", value: "otro" }), /Ya hay una clave/);
  await assert.rejects(page("create", { name: "con espacio", value: "otro" }), /El nombre lleva/);
  await assert.rejects(page("create", { name: "VACIA", value: "" }), /Falta el valor/);

  await ask("run", { name: "github-deploy", command: process.execPath, args: ["-e", "1"] });
  await page("policy", { name: "github-deploy", policy: "allow" });
  await page("replace", { name: "github-deploy", field: "GITHUB_DEPLOY", value: SECRET + "-2" });
  assert.equal(broker.value(broker.vault().entry("github-deploy"), "GITHUB_DEPLOY"), SECRET + "-2");
  assert.equal(asked.length, 1); // solo por el comando: lo que hace la persona no se le pregunta

  const shown = await page("detail", { name: "github-deploy" });
  assert.equal(shown.policy, "allow");
  assert.deepEqual(shown.fields.map((f) => [f.name, f.set]), [["GITHUB_DEPLOY", true]]);
  assert.equal(shown.uses.length, 1);
  assert.deepEqual([shown.uses[0].client, shown.uses[0].action, shown.uses[0].result], ["prueba", "run", "ok"]);
  assert.match(shown.uses[0].what, /-e 1$/);
  assert.ok(!JSON.stringify([shown, await page("list")]).includes(SECRET));
  await assert.rejects(page("constructor"), /Unknown request/);
  await assert.rejects(page("replace", { name: "github-deploy", field: "constructor", value: "x" }), /ya no está/);
});

test("la pantalla importa un .env sin tocar lo que ya estaba", async (t) => {
  const picked = { files: [] };
  const { folder, broker } = open(t, () => picked);
  const page = (method, params = {}) => screen.answer(broker, method, params);
  assert.deepEqual(await page("import"), { cancelled: true });
  await page("create", { name: "SOLA", value: SECRET });
  const env = path.join(folder, "prueba.env");
  fs.writeFileSync(env, "SOLA=otra\nOPENAI_API_KEY=a1\nOPENAI_ORG=b2\n");
  picked.files = [env];
  assert.deepEqual(await page("import"), { name: "OPENAI", added: 1 });
  assert.equal(broker.value(broker.vault().entry("SOLA"), "SOLA"), SECRET);
  await assert.rejects(page("import"), /ya estaban/);
});

test("la pantalla avisa lo que vence en 14 días y lo que ya venció", async (t) => {
  const { broker, ask } = open(t);
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString();
  await ask("create", { name: "LEJOS", expires: day(60) });
  await ask("create", { name: "PRONTO", expires: day(8.5) });
  await ask("create", { name: "VENCIDA", expires: day(-3) });
  assert.deepEqual((await screen.answer(broker, "list", {})).entries.map((e) => [e.name, e.days]), [["LEJOS", null], ["PRONTO", 9], ["VENCIDA", 0]]);
});
