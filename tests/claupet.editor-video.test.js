"use strict";
// Pruebas de la extensión claupet.editor-video: node --test tests
// No necesitan ffmpeg ni red: validan el manifiesto, arrancan el servidor MCP y
// editan un proyecto mínimo (editar no arma video).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const readline = require("readline");

const EXT = path.join(__dirname, "..", "extensions", "claupet.editor-video");
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
const SERVIDOR = path.join(EXT, "tutorial-studio", "mcp", "editor.mjs");

const textos = (t) => (typeof t === "string" ? [t] : Object.values(t));

test("el manifiesto declara el servidor y el especialista dentro de los límites", () => {
  assert.equal(manifest.schema, 1);
  assert.match(manifest.id, /^[a-z0-9-]{1,39}\.[a-z0-9-]{1,63}$/);
  assert.match(manifest.version, /^\d+\.\d+\.\d+/);
  assert.deepEqual(manifest.provides, ["mcp", "agent"]);
  for (const t of textos(manifest.name)) assert.ok(t.length <= 60);
  for (const t of textos(manifest.description)) assert.ok(t.length <= 400, `descripción de ${t.length}`);

  const nombres = Object.keys(manifest.mcp);
  for (const n of nombres) {
    assert.match(n, /^[a-z][a-z0-9_-]{0,31}$/);
    assert.ok(!n.startsWith("claupet"));
  }
  const servidor = manifest.mcp["tutorial-editor"];
  assert.equal(servidor.program, "node");
  const archivo = servidor.args[0].replace("{package}", EXT);
  assert.ok(fs.existsSync(archivo), "el servidor está en el paquete");

  assert.ok(manifest.agents.length >= 1 && manifest.agents.length <= 16);
  for (const a of manifest.agents) {
    assert.match(a.id, /^[a-zA-Z][a-zA-Z0-9_]{0,31}$/);
    for (const t of textos(a.name)) assert.ok(t.length <= 60);
    for (const t of textos(a.role)) assert.ok(t.length <= 120);
    assert.ok(a.instructions.length <= 8000, `instrucciones de ${a.instructions.length}`);
    for (const h of a.tools) assert.ok(h === "canvas" || nombres.includes(h), `herramienta ${h}`);
  }
});

test("la clave de ElevenLabs es un ajuste secreto que solo va por el entorno", () => {
  const ajuste = (manifest.settings || []).find((x) => x.key === "elevenlabsKey");
  assert.ok(ajuste, "falta el ajuste");
  assert.equal(ajuste.type, "secret");
  assert.equal(ajuste.default, undefined);
  const servidor = manifest.mcp["tutorial-editor"];
  assert.equal(servidor.env.ELEVENLABS_API_KEY, "{setting:elevenlabsKey}");
  assert.ok(!servidor.args.some((a) => a.includes("{setting:")), "una clave nunca va en los argumentos");
  assert.ok((manifest.permissions || []).includes("network:api.elevenlabs.io"));
});

test("pide el permiso de voz para narrar con la voz de Claupet", () => {
  assert.ok((manifest.permissions || []).includes("voice"));
});

test("las palabras de Claupet pasan a la alineación por carácter que lee el editor", async () => {
  const lib = (f) => import(require("url").pathToFileURL(path.join(EXT, "tutorial-studio", "scripts", "lib", f)).href);
  const { alineacionDesdePalabras } = await lib("voz-claupet.mjs");
  const texto = "Hola mundo.\n\nOtra escena.";
  const palabras = [
    { text: "Hola", start: 0, end: 0.4 }, { text: "mundo.", start: 0.5, end: 1.1 },
    { text: "Otra", start: 1.8, end: 2.1 }, { text: "escena.", start: 2.1, end: 2.8 },
  ];
  const a = alineacionDesdePalabras(texto, palabras);
  assert.equal(a.characters.join(""), texto);
  assert.equal(a.character_start_times_seconds[0], 0);
  assert.equal(a.character_end_times_seconds[3], 0.4);
  assert.equal(a.character_end_times_seconds.at(-1), 2.8);
  // El editor la lee igual que la de ElevenLabs: cuatro palabras en dos escenas, cortadas en la pausa.
  const fs2 = require("fs");
  const archivo = path.join(fs2.mkdtempSync(path.join(os.tmpdir(), "voz-claupet-")), "uno.json");
  fs2.writeFileSync(archivo, JSON.stringify({ texto, duracion: 2.8, alignment: a }));
  const { leerNarracion, calcularCortes } = await lib("narracion.mjs");
  const n = leerNarracion(archivo);
  assert.deepEqual(n.palabras.map((p) => [p.texto, p.parrafo]), [["Hola", 0], ["mundo.", 0], ["Otra", 1], ["escena.", 1]]);
  assert.equal(calcularCortes(n)[0].fin, 1.45);
  assert.throws(() => alineacionDesdePalabras("una dos", [{ text: "una", start: 0, end: 1 }]), /2 palabras/);
});

test("el paquete no lleva los archivos propios de Claude Code", () => {
  assert.ok(!fs.existsSync(path.join(EXT, "tutorial-studio", ".claude-plugin")));
  assert.ok(!fs.existsSync(path.join(EXT, "tutorial-studio", ".mcp.json")));
});

// --- Servidor MCP -------------------------------------------------------------

function arrancar(cwd, env = process.env) {
  const p = spawn(process.execPath, [SERVIDOR], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
  const esperando = new Map();
  readline.createInterface({ input: p.stdout }).on("line", (l) => {
    const m = JSON.parse(l);
    const ok = esperando.get(m.id);
    if (ok) { esperando.delete(m.id); ok(m); }
  });
  let id = 0;
  const llamar = (method, params) => new Promise((ok) => {
    const i = ++id;
    esperando.set(i, ok);
    p.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: i, method, params }) + "\n");
  });
  const herramienta = async (name, args) => {
    const r = await llamar("tools/call", { name, arguments: args });
    return { error: !!r.result.isError, texto: r.result.content[0].text };
  };
  const cerrar = () => new Promise((ok) => { p.on("close", ok); p.stdin.end(); });
  return { llamar, herramienta, cerrar };
}

function proyectoMinimo(raiz) {
  const dir = path.join(raiz, "tutoriales", "demo");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "guion.json"), JSON.stringify({
    titulo: "Prueba",
    url: "sitio/index.html",
    escenas: [
      { id: "uno", narracion: "Hola.", pasos: [{ wait: 100 }] },
      { id: "dos", narracion: "Chao.", pasos: [{ wait: 100 }] },
    ],
  }));
  return dir;
}

test("el servidor MCP arranca y lista las herramientas del editor", async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "editor-video-"));
  const s = arrancar(raiz);
  try {
    const ini = await s.llamar("initialize", { protocolVersion: "2025-06-18" });
    assert.equal(ini.result.serverInfo.name, "tutorial-studio-editor");
    const lista = (await s.llamar("tools/list", {})).result.tools.map((t) => t.name);
    for (const t of ["timeline_read", "voice_words", "clip_update", "clip_split", "clip_move", "clip_add", "clip_remove", "voice_add", "voice_update", "voice_split", "voice_remove", "replacements_set", "voice_settings", "voice_generate", "render", "frame_capture", "editor_open"]) {
      assert.ok(lista.includes(t), `falta ${t}`);
    }
  } finally {
    await s.cerrar();
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

test("edita el montaje con control de revisión y rechaza lo que no corresponde", async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "editor-video-"));
  const fuera = fs.mkdtempSync(path.join(os.tmpdir(), "editor-video-fuera-"));
  const proyecto = proyectoMinimo(raiz);
  proyectoMinimo(fuera);
  const s = arrancar(raiz);
  try {
    await s.llamar("initialize", {});
    let r = await s.herramienta("clip_update", { project: "tutoriales/demo", revision: 0, id: "dos", transition: "corte" });
    assert.ok(!r.error, r.texto);
    assert.match(r.texto, /revisión 1/);

    r = await s.herramienta("clip_move", { project: "tutoriales/demo", revision: 0, id: "dos", to_index: 0 });
    assert.ok(r.error);
    assert.match(r.texto, /cambió mientras tanto/);

    r = await s.herramienta("clip_split", { project: "tutoriales/demo", revision: 1, id: "uno", at: 2 });
    assert.ok(!r.error, r.texto);
    const edicion = JSON.parse(fs.readFileSync(path.join(proyecto, "edicion.json"), "utf8"));
    assert.deepEqual(edicion.clips.map((c) => c.id), ["uno", "uno-b", "dos"]);
    assert.equal(edicion.clips[1].transicion, "corte");

    r = await s.herramienta("clip_update", { project: "tutoriales/demo", revision: "2", id: "uno" });
    assert.ok(r.error);
    assert.match(r.texto, /revision/);

    r = await s.herramienta("voice_settings", { project: "tutoriales/demo", scene: "dos", speed: 0.9, style: 0.3 });
    assert.ok(!r.error, r.texto);
    const guion = JSON.parse(fs.readFileSync(path.join(proyecto, "guion.json"), "utf8"));
    assert.deepEqual(guion.escenas.find((e) => e.id === "dos").voz_ajustes, { velocidad: 0.9, estilo: 0.3 });
    r = await s.herramienta("voice_settings", { project: "tutoriales/demo", speed: 3 });
    assert.ok(r.error);

    r = await s.herramienta("clip_remove", { project: path.join(fuera, "tutoriales", "demo"), revision: 0, id: "uno" });
    assert.ok(r.error);
    assert.match(r.texto, /fuera de la carpeta de trabajo/);
    assert.ok(!fs.existsSync(path.join(fuera, "tutoriales", "demo", "edicion.json")));
  } finally {
    await s.cerrar();
    fs.rmSync(raiz, { recursive: true, force: true });
    fs.rmSync(fuera, { recursive: true, force: true });
  }
});

test("en un worktree de sesión, busca el proyecto en la carpeta principal del repositorio", async () => {
  // Un worktree como los que abre Claupet, armado a mano (sin git): la copia
  // tiene un archivo .git que apunta a .git/worktrees/<nombre> del principal.
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "editor-video-wt-"));
  const principal = path.join(base, "repo");
  const sesion = path.join(base, "repo-sesion");
  const datosGit = path.join(principal, ".git", "worktrees", "repo-sesion");
  fs.mkdirSync(datosGit, { recursive: true });
  fs.writeFileSync(path.join(datosGit, "commondir"), "../..\n");
  fs.mkdirSync(sesion, { recursive: true });
  fs.writeFileSync(path.join(sesion, ".git"), `gitdir: ${datosGit}\n`);
  const proyecto = proyectoMinimo(principal);
  const otro = fs.mkdtempSync(path.join(os.tmpdir(), "editor-video-otro-"));
  proyectoMinimo(otro);

  const s = arrancar(sesion);
  try {
    await s.llamar("initialize", {});
    let r = await s.herramienta("clip_update", { project: "tutoriales/demo", revision: 0, id: "dos", transition: "corte" });
    assert.ok(!r.error, r.texto);
    assert.ok(fs.existsSync(path.join(proyecto, "edicion.json")), "guardó en la carpeta principal");
    assert.ok(!fs.existsSync(path.join(sesion, "tutoriales")), "no tocó la copia");

    r = await s.herramienta("clip_update", { project: proyecto, revision: 1, id: "uno", transition: "corte" });
    assert.ok(!r.error, r.texto);

    r = await s.herramienta("clip_remove", { project: path.join(otro, "tutoriales", "demo"), revision: 0, id: "uno" });
    assert.ok(r.error);
    assert.match(r.texto, /carpeta principal del repositorio/);
  } finally {
    await s.cerrar();
    fs.rmSync(base, { recursive: true, force: true });
    fs.rmSync(otro, { recursive: true, force: true });
  }
});

test("voice_generate dice qué falta si no hay voz de Claupet ni clave de ElevenLabs", async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "editor-video-"));
  proyectoMinimo(raiz);
  const env = { ...process.env };
  delete env.CLAUPET_EXE;
  delete env.ELEVENLABS_API_KEY;
  const s = arrancar(raiz, env);
  try {
    await s.llamar("initialize", {});
    let r = await s.herramienta("voice_generate", { project: "tutoriales/demo" });
    assert.ok(r.error);
    assert.match(r.texto, /voz de Claupet/);
    r = await s.herramienta("voice_generate", { project: "tutoriales/demo", scenes: ["tres"] });
    assert.ok(r.error);
    assert.match(r.texto, /no es una escena/);
    assert.ok(!fs.existsSync(path.join(raiz, "tutoriales", "demo", "audio", "uno.mp3")));
  } finally {
    await s.cerrar();
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});
