"use strict";
// Pruebas de la extensión claupet.lector: node --test tests
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { spawn } = require("child_process");

const EXT = path.join(__dirname, "..", "extensions", "claupet.lector");
const lector = require(path.join(EXT, "lector.js"));

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "lector-"));
}

/** Un zip mínimo con esos archivos (deflate o guardados), como un .docx. */
function zip(files, deflate = true) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content, "utf8");
    const packed = deflate ? zlib.deflateRawSync(data) : data;
    const nameBytes = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(deflate ? 8 : 0, 8);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(deflate ? 8 : 0, 10);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed);
    centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

const DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="x"><w:body>
<w:p><w:r><w:t>Informe de </w:t></w:r><w:r><w:t xml:space="preserve">ventas</w:t></w:r></w:p>
<w:p><w:r><w:t>Subieron un 10 % &amp; bajaron los costos.</w:t><w:tab/><w:t>Fin</w:t></w:r></w:p>
</w:body></w:document>`;

test("entiende el pedido: parar, idioma, archivo o texto", () => {
  const dir = tempDir();
  const file = path.join(dir, "notas.txt");
  fs.writeFileSync(file, "hola");
  assert.deepEqual(lector.parse("parar"), { stop: true });
  assert.deepEqual(lector.parse("  STOP "), { stop: true });
  assert.deepEqual(lector.parse(""), { language: null, file: null, text: "" });
  assert.deepEqual(lector.parse("[fr] Bonjour"), { language: "fr", file: null, text: "Bonjour" });
  assert.deepEqual(lector.parse("[pt-BR] Olá"), { language: "pt", file: null, text: "Olá" });
  assert.deepEqual(lector.parse(`"${file}"`), { language: null, file, text: "" });
  assert.deepEqual(lector.parse(`[en] ${file}`), { language: "en", file, text: "" });
  // Una ruta que no existe se lee como texto; un idioma que la voz no habla, no.
  assert.equal(lector.parse("C:\\no\\existe.txt").file, null);
  assert.throws(() => lector.parse("[zh] 你好"), /no habla/);
});

test("Markdown sin marcas ni bloques de código", () => {
  const md = "# Título\n\nUn **texto** con [enlace](https://x.y) y `código`.\n\n```js\nconst x = 1;\n```\n\n- uno\n- dos\n\n| a | b |\n|---|---|\n| 1 | 2 |";
  const out = lector.tidy(lector.fromMarkdown(md)).text;
  assert.ok(out.startsWith("Título\n\nUn texto con enlace y código."));
  assert.ok(!out.includes("const x"));
  assert.ok(!out.includes("**") && !out.includes("https://") && !out.includes("---"));
  assert.ok(out.includes("uno\ndos"));
});

test("HTML sin etiquetas, guiones ni estilos", () => {
  const html = "<html><head><title>t</title><style>p{}</style></head><body><h1>Hola &amp; adiós</h1><p>Uno<br>dos</p><script>alert(1)</script><p>&iquest;Tres&#63; &#x41;</p></body></html>";
  assert.equal(lector.tidy(lector.fromHtml(html)).text, "Hola & adiós\n\nUno\ndos\n\n¿Tres? A");
});

test("Word (.docx): cada párrafo en su línea, comprimido o no", () => {
  for (const deflate of [true, false]) {
    const docx = zip({ "[Content_Types].xml": "<x/>", "word/document.xml": DOCUMENT }, deflate);
    assert.equal(lector.tidy(lector.fromWord(docx)).text, "Informe de ventas\n\nSubieron un 10 % & bajaron los costos. Fin");
  }
  assert.throws(() => lector.fromWord(zip({ "otro.xml": "<x/>" })), /Word válido/);
});

test("lee los archivos que sabe y avisa de los que no", () => {
  const dir = tempDir();
  const write = (name, data) => { const f = path.join(dir, name); fs.writeFileSync(f, data); return f; };
  assert.equal(lector.readFile(write("a.txt", "\uFEFFhola")), "hola");
  assert.equal(lector.readFile(write("b.docx", zip({ "word/document.xml": DOCUMENT }))).includes("ventas"), true);
  assert.equal(lector.readFile(write("c.md", "## Hola")).trim(), "Hola");
  // Un archivo viejo en Windows-1252 se lee con sus tildes.
  assert.equal(lector.readFile(write("d.txt", Buffer.from([0x61, 0xF1, 0x6F]))), "año");
  assert.throws(() => lector.readFile(write("e.pdf", "%PDF")), /PDF todavía no/);
  assert.throws(() => lector.readFile(write("f.exe", "MZ")), /No sé leer/);
});

test("parte el texto en trozos cortos y cada título termina en punto", () => {
  const long = Array.from({ length: 40 }, (_, i) => `Frase número ${i} de un párrafo largo.`).join(" ");
  const parts = lector.pieces(`Capítulo uno\n\n${long}\n\nFin`);
  assert.equal(parts[0], "Capítulo uno.");
  assert.ok(parts.slice(1, -1).every((p) => p.length <= lector.PIECE));
  assert.equal(parts.at(-1), "Fin.");
  assert.equal(parts.slice(1, -1).join(" "), long);
  assert.equal(lector.minutes("x".repeat(8500)), 10);
  const { truncated } = lector.tidy("y".repeat(lector.MAX_CHARS + 10));
  assert.equal(truncated, true);
});

/** Habla con main.js como Claupet: initialize, un comando, y responde a lo que la extensión le pide. */
function session(onCall) {
  const child = spawn(process.execPath, [path.join(EXT, "main.js")], { stdio: ["pipe", "pipe", "pipe"] });
  let buf = Buffer.alloc(0);
  const waiting = new Map();
  let id = 100;
  const write = (msg) => {
    const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...msg }), "utf8");
    child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
    child.stdin.write(body);
  };
  child.stdout.on("data", (d) => {
    buf = Buffer.concat([buf, d]);
    for (;;) {
      const end = buf.indexOf("\r\n\r\n");
      if (end < 0) return;
      const length = Number(/Content-Length:\s*(\d+)/i.exec(buf.subarray(0, end).toString())[1]);
      if (buf.length < end + 4 + length) return;
      const msg = JSON.parse(buf.subarray(end + 4, end + 4 + length).toString("utf8"));
      buf = buf.subarray(end + 4 + length);
      if (msg.method) Promise.resolve(onCall(msg.method, msg.params)).then((result) => write({ id: msg.id, result: result ?? null }));
      else waiting.get(msg.id)?.(msg);
    }
  });
  const request = (method, params) => new Promise((resolve) => { const n = id++; waiting.set(n, resolve); write({ id: n, method, params }); });
  return { request, close: () => child.kill() };
}

test("«/leer texto» responde enseguida y lee con la voz, por partes y en el idioma pedido", async () => {
  const spoken = [];
  let done;
  const finished = new Promise((r) => { done = r; });
  const s = session((method, params) => {
    if (method === "voice/speak") { spoken.push(params); if (spoken.length === 2) done(); }
    return null;
  });
  try {
    await s.request("initialize", { language: "es", permissions: ["voice", "clipboard"] });
    const answer = await s.request("skill/command", { command: "leer", text: "[it] Buongiorno a tutti\n\nCome state?", language: "es" });
    assert.match(answer.result.reply, /^Leo su texto en voz alta: 2 partes/);
    await finished;
    assert.deepEqual(spoken, [{ text: "Buongiorno a tutti.", language: "it" }, { text: "Come state?", language: "it" }]);
    // Sin nada leyendo (ya respondió la voz de la última parte), «parar» lo dice.
    await new Promise((r) => setTimeout(r, 200));
    const stop = await s.request("skill/command", { command: "leer", text: "parar", language: "es" });
    assert.equal(stop.result.reply, "No estaba leyendo nada.");
  } finally {
    s.close();
  }
});

test("«/leer parar» corta la voz enseguida si Claupet tiene voice/stop", async () => {
  const calls = [];
  let release;
  const s = session((method) => {
    calls.push(method);
    // La primera parte «suena» hasta que llega voice/stop.
    if (method === "voice/speak") return new Promise((r) => { release = r; });
    if (method === "voice/stop") { release?.(null); return { stopped: true }; }
    return null;
  });
  try {
    await s.request("initialize", { language: "es", permissions: ["voice"], capabilities: { methods: ["voice/speak", "voice/stop"] } });
    await s.request("skill/command", { command: "leer", text: "Uno.\n\nDos.\n\nTres.", language: "es" });
    while (!calls.includes("voice/speak")) await new Promise((r) => setTimeout(r, 10));
    const stop = await s.request("skill/command", { command: "leer", text: "parar", language: "es" });
    assert.equal(stop.result.reply, "Listo: paré la lectura.");
    await new Promise((r) => setTimeout(r, 200));
    // Cortó la primera parte y no siguió con las demás.
    assert.deepEqual(calls, ["voice/speak", "voice/stop"]);
  } finally {
    s.close();
  }
});

test("sin voice/stop (un Claupet que no lo dice), «parar» espera a que termine la parte", async () => {
  const s = session((method) => (method === "voice/speak" ? new Promise(() => {}) : null));
  try {
    await s.request("initialize", { language: "es", permissions: ["voice"] });
    await s.request("skill/command", { command: "leer", text: "Uno.", language: "es" });
    const stop = await s.request("skill/command", { command: "leer", text: "parar", language: "es" });
    assert.equal(stop.result.reply, "Listo: paro al terminar esta parte.");
  } finally {
    s.close();
  }
});

test("«/leer» solo lee lo copiado; sin nada copiado, lo dice", async () => {
  let clipboard = "Lo que copié";
  const spoken = [];
  const s = session((method, params) => {
    if (method === "clipboard/read") return { text: clipboard };
    if (method === "voice/speak") spoken.push(params.text);
    return null;
  });
  try {
    await s.request("initialize", { language: "es", permissions: ["voice", "clipboard"] });
    const read = await s.request("skill/command", { command: "leer", text: "", language: "es" });
    assert.match(read.result.reply, /^Leo lo copiado/);
    clipboard = "";
    const empty = await s.request("skill/command", { command: "leer", text: "", language: "es" });
    assert.equal(empty.result.reply, "No hay nada que leer en lo copiado.");
    assert.deepEqual(spoken, ["Lo que copié."]);
  } finally {
    s.close();
  }
});
