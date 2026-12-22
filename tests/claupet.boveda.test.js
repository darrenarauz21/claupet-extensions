"use strict";
// Pruebas de la extensión claupet.boveda: node --test tests
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { Broker } = require(path.join(__dirname, "..", "extensions", "claupet.boveda", "broker.js"));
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
  return { folder, asked, ask: async (method, params = {}) => broker.handle(method, params, session) };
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
