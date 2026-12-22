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
  // La red es general: el servidor de ACE-Step lo elige la persona.
  assert.ok((manifest.permissions || []).includes("network"));
});

test("el servidor de ACE-Step es un ajuste con dirección local por defecto y clave secreta", () => {
  const url = (manifest.settings || []).find((x) => x.key === "acestepUrl");
  const clave = (manifest.settings || []).find((x) => x.key === "acestepKey");
  assert.equal(url.type, "string");
  assert.equal(url.default, "http://127.0.0.1:8001");
  assert.equal(clave.type, "secret");
  assert.equal(clave.default, undefined);
  const env = manifest.mcp["tutorial-editor"].env;
  assert.equal(env.ACESTEP_API_URL, "{setting:acestepUrl}");
  assert.equal(env.ACESTEP_API_KEY, "{setting:acestepKey}");
});

test("las etiquetas de los ajustes caben en el límite de Claupet (80)", () => {
  for (const s of manifest.settings || [])
    for (const t of textos(s.label)) assert.ok(t.length <= 80, `${s.key}: etiqueta de ${t.length}`);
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
    for (const t of ["timeline_read", "voice_words", "clip_update", "clip_split", "clip_move", "clip_add", "clip_remove", "voice_add", "voice_update", "voice_split", "voice_remove", "replacements_set", "voice_settings", "voice_generate", "render", "frame_capture", "editor_open",
      "template_list", "template_add", "template_update", "brand_settings", "film_create", "film_check", "film_frames", "film_render",
      "commercial_create", "commercial_frames", "commercial_render", "audio_providers", "music_generate", "sound_generate"]) {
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

// --- Plantillas de motion y film ------------------------------------------------

const importar = (rel) => import(require("url").pathToFileURL(path.join(EXT, "tutorial-studio", rel)).href);

// Un contexto 2D de mentira: acepta cualquier llamada y mide el texto por largo.
function contextoFalso() {
  const gradiente = { addColorStop() {} };
  const objetivo = {
    canvas: { width: 480, height: 270 },
    measureText: (t) => ({ width: String(t).length * 20 }),
    createConicGradient: () => gradiente,
    createLinearGradient: () => gradiente,
    createRadialGradient: () => gradiente,
  };
  return new Proxy(objetivo, {
    get: (o, k) => (k in o ? o[k] : () => {}),
    set: (o, k, v) => { o[k] = v; return true; },
  });
}

test("cada plantilla dibuja de principio a fin sin fallar, con la marca por defecto y con una de dos colores", async () => {
  const { PLANTILLAS, textosCompletos } = await importar("motion/catalogo.js");
  const { normalizarMarca } = await importar("motion/marca.js");
  for (const marca of [normalizarMarca({}), normalizarMarca({ nombre: "Acme", colores: ["#112233", "#FFEEDD"] })]) {
    for (const p of PLANTILLAS) {
      const textos = textosCompletos(p.id, Object.fromEntries(p.campos.map((c) => [c.clave, "x".repeat(c.max)])));
      for (const duracion of [p.duracion.minimo, p.duracion.base, p.duracion.base * 2]) {
        const entorno = { duracion, textos, marca, logo: null, familia: "sans-serif", semilla: 7, auxiliar: () => contextoFalso() };
        for (let t = 0; t <= duracion; t += 0.25) p.dibujar(contextoFalso(), t, entorno);
      }
    }
  }
});

test("el catálogo valida los textos y la duración de cada plantilla", async () => {
  const { erroresTextos, erroresDuracion, textosCompletos, describirPlantillas } = await importar("motion/catalogo.js");
  assert.deepEqual(describirPlantillas().map((p) => p.id), ["apertura", "rejilla", "cortina", "aurora", "cierre"]);
  assert.deepEqual(erroresTextos("apertura", { titulo: "Hola" }), []);
  assert.match(erroresTextos("apertura", {}).join(), /titulo falta/);
  assert.match(erroresTextos("apertura", { titulo: "a\nb" }).join(), /saltos de línea/);
  assert.match(erroresTextos("cierre", { otro: "x" }).join(), /no es un campo/);
  assert.match(erroresTextos("nada", {}).join(), /no existe/);
  assert.match(erroresDuracion("cortina", 1).join(), /entre 2 y 60/);
  assert.equal(textosCompletos("cortina", { titulo: "Uno" }).etiqueta, "Capítulo");
  assert.equal(textosCompletos("cortina", { titulo: "Uno" }, "en").etiqueta, "Chapter");
});

test("agrega y cambia plantillas en el montaje y protege la marca", async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "editor-video-"));
  const proyecto = proyectoMinimo(raiz);
  fs.writeFileSync(path.join(raiz, "secreto.svg"), "<svg/>");
  const s = arrancar(raiz);
  try {
    await s.llamar("initialize", {});
    let r = await s.herramienta("template_list", { project: "tutoriales/demo" });
    assert.ok(!r.error, r.texto);
    assert.equal(JSON.parse(r.texto).plantillas.length, 5);

    r = await s.herramienta("template_add", { project: "tutoriales/demo", revision: 0, template: "apertura", index: 0, texts: { titulo: "Bienvenida" } });
    assert.ok(!r.error, r.texto);
    r = await s.herramienta("template_update", { project: "tutoriales/demo", revision: 1, id: "apertura", template: "cortina", duration: 3, texts: { etiqueta: "Parte 1" } });
    assert.ok(!r.error, r.texto);
    let edicion = JSON.parse(fs.readFileSync(path.join(proyecto, "edicion.json"), "utf8"));
    assert.deepEqual(edicion.clips[0], { id: "apertura", plantilla: "cortina", duracion: 3, textos: { titulo: "Bienvenida", etiqueta: "Parte 1" } });

    r = await s.herramienta("clip_update", { project: "tutoriales/demo", revision: 2, id: "apertura", start: 1 });
    assert.ok(r.error);
    assert.match(r.texto, /no tiene toma/);
    r = await s.herramienta("clip_split", { project: "tutoriales/demo", revision: 2, id: "apertura", at: 1 });
    assert.ok(r.error);
    r = await s.herramienta("template_add", { project: "tutoriales/demo", revision: 2, template: "aurora" });
    assert.ok(r.error);
    assert.match(r.texto, /titulo falta/);
    r = await s.herramienta("template_add", { project: "tutoriales/demo", revision: 2, template: "cierre", duration: 1 });
    assert.ok(r.error);

    r = await s.herramienta("brand_settings", { project: "tutoriales/demo", colors: ["#123"] });
    assert.ok(r.error);
    r = await s.herramienta("brand_settings", { project: "tutoriales/demo", logo: "../../secreto.svg" });
    assert.ok(r.error);
    assert.match(r.texto, /dentro del proyecto/);
    r = await s.herramienta("brand_settings", { project: "tutoriales/demo", name: "Acme", colors: ["#0EA5E9", "#F43F5E"] });
    assert.ok(!r.error, r.texto);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(proyecto, "marca.json"), "utf8")), { nombre: "Acme", colores: ["#0EA5E9", "#F43F5E"] });
    edicion = JSON.parse(fs.readFileSync(path.join(proyecto, "edicion.json"), "utf8"));
    assert.equal(edicion.revision, 2, "la marca no toca la edición");
  } finally {
    await s.cerrar();
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

test("crea y valida un film de producto dentro de la carpeta de trabajo", async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "editor-video-"));
  const s = arrancar(raiz);
  try {
    await s.llamar("initialize", {});
    let r = await s.herramienta("film_create", { project: "films/lanzamiento", title: "Lanzamiento" });
    assert.ok(!r.error, r.texto);
    assert.match(r.texto, /24\.20 s/);
    r = await s.herramienta("film_create", { project: "films/lanzamiento" });
    assert.ok(r.error);
    assert.match(r.texto, /ya existe/);
    r = await s.herramienta("film_create", { project: path.join(os.tmpdir(), "fuera-" + process.pid) });
    assert.ok(r.error);
    assert.match(r.texto, /fuera de la carpeta de trabajo/);

    const archivo = path.join(raiz, "films", "lanzamiento", "film.json");
    const film = JSON.parse(fs.readFileSync(archivo, "utf8"));
    film.escenas[1].plantilla = "nada";
    film.audio = { musica: "../../otra.mp3" };
    fs.writeFileSync(archivo, JSON.stringify(film));
    r = await s.herramienta("film_check", { project: "films/lanzamiento" });
    assert.ok(r.error);
    assert.match(r.texto, /plantilla "nada" no existe/);
    assert.match(r.texto, /audio\.musica/);
  } finally {
    await s.cerrar();
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

// --- Comercial y sonido ------------------------------------------------------------

const http = require("http");

// Un servidor que imita a ACE-Step (con clave) y a ElevenLabs.
function servidorDeSonido() {
  const mp3 = Buffer.from("ID3audio-de-prueba");
  const pedidos = [];
  let consultas = 0;
  const srv = http.createServer((req, res) => {
    let cuerpo = "";
    req.on("data", (d) => (cuerpo += d));
    req.on("end", () => {
      const u = new URL(req.url, "http://x");
      pedidos.push({ ruta: u.pathname, cuerpo: cuerpo ? JSON.parse(cuerpo) : null, auth: req.headers.authorization, xi: req.headers["xi-api-key"] });
      const json = (c, o) => { res.writeHead(c, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); };
      if (u.pathname === "/health") return json(200, { status: "ok" });
      if (u.pathname === "/v1/sound-generation" || u.pathname === "/v1/music") {
        if (req.headers["xi-api-key"] !== "clave-el") return json(401, { detail: "bad" });
        res.writeHead(200, { "Content-Type": "audio/mpeg" }); return res.end(mp3);
      }
      if (req.headers.authorization !== "Bearer secreta") return json(401, { detail: "Missing ai_token or Authorization header" });
      if (u.pathname === "/release_task") return json(200, { data: { task_id: "t1", status: "queued", queue_position: 1 }, code: 200 });
      if (u.pathname === "/query_result") {
        consultas += 1;
        const result = JSON.stringify([{ file: "/v1/audio?path=%2Ftmp%2Fx.mp3", status: 1, metas: { bpm: 125 } }]);
        return json(200, { data: [{ task_id: "t1", status: consultas < 2 ? 0 : 1, result }] });
      }
      if (u.pathname === "/v1/audio") { res.writeHead(200, { "Content-Type": "audio/mpeg" }); return res.end(mp3); }
      json(404, { detail: "no" });
    });
  });
  return new Promise((ok) => srv.listen(0, "127.0.0.1", () => ok({ srv, pedidos, url: `http://127.0.0.1:${srv.address().port}` })));
}

test("genera música con ACE-Step y efectos con ElevenLabs, y deja la ficha de cada audio", async () => {
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "editor-video-"));
  const sonido = await servidorDeSonido();
  const env = { ...process.env, ACESTEP_API_URL: sonido.url, ACESTEP_API_KEY: "secreta", ELEVENLABS_API_KEY: "clave-el", ELEVENLABS_API_BASE: sonido.url };
  const s = arrancar(raiz, env);
  try {
    await s.llamar("initialize", {});
    let r = await s.herramienta("film_create", { project: "films/uno" });
    assert.ok(!r.error, r.texto);
    r = await s.herramienta("audio_providers", {});
    assert.match(r.texto, /listo · acestep/);
    r = await s.herramienta("music_generate", { project: "films/uno", name: "tema", prompt: "synth pop energético", duration: 13, bpm: 125, key: "C Major" });
    assert.ok(!r.error, r.texto);
    const alta = sonido.pedidos.find((p) => p.ruta === "/release_task");
    assert.equal(alta.auth, "Bearer secreta");
    assert.equal(alta.cuerpo.lyrics, "[Instrumental]");
    assert.equal(alta.cuerpo.bpm, 125);
    assert.equal(alta.cuerpo.audio_duration, 13);
    const ficha = JSON.parse(fs.readFileSync(path.join(raiz, "films", "uno", "audio", "tema.json"), "utf8"));
    assert.equal(ficha.proveedor, "acestep");
    assert.equal(ficha.pedido.descripcion, "synth pop energético");
    assert.ok(fs.statSync(path.join(raiz, "films", "uno", "audio", "tema.mp3")).size > 0);

    r = await s.herramienta("music_generate", { project: "films/uno", name: "tema", prompt: "otra", duration: 13 });
    assert.ok(r.error);
    assert.match(r.texto, /ya existe/);
    r = await s.herramienta("music_generate", { project: "films/uno", name: "el", provider: "elevenlabs", prompt: "x", duration: 20, bpm: 90 });
    assert.ok(r.error);
    assert.match(r.texto, /solo lo acepta ACE-Step/);
    r = await s.herramienta("sound_generate", { project: "films/uno", name: "clic", prompt: "clic suave", duration: 1 });
    assert.ok(!r.error, r.texto);
    assert.equal(sonido.pedidos.find((p) => p.ruta === "/v1/sound-generation").cuerpo.duration_seconds, 1);
    r = await s.herramienta("sound_generate", { project: "films/uno", name: "../fuera", prompt: "x" });
    assert.ok(r.error);
  } finally {
    await s.cerrar();
    sonido.srv.close();
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

test("no manda la clave de ACE-Step por http a otro equipo", async () => {
  const { configAceStep } = await importar("scripts/lib/sonido/acestep.mjs");
  const antes = { u: process.env.ACESTEP_API_URL, k: process.env.ACESTEP_API_KEY };
  try {
    process.env.ACESTEP_API_KEY = "secreta";
    process.env.ACESTEP_API_URL = "http://10.0.0.5:8001";
    assert.throws(() => configAceStep(), /https/);
    process.env.ACESTEP_API_URL = "https://musica.example.com";
    assert.equal(configAceStep().base, "https://musica.example.com");
    process.env.ACESTEP_API_URL = "http://127.0.0.1:8001";
    assert.equal(configAceStep().clave, "secreta");
    process.env.ACESTEP_API_URL = "file:///etc/passwd";
    assert.throws(() => configAceStep(), /http/);
  } finally {
    for (const [k, v] of [["ACESTEP_API_URL", antes.u], ["ACESTEP_API_KEY", antes.k]]) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});

test("el comercial valida su brief, toma la marca del proyecto y no trae logos de terceros", async () => {
  const { normalizarComercial, construirHtml } = await importar("scripts/lib/comercial.mjs");
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "editor-video-"));
  try {
    const marca = { existe: true, marca: { nombre: "Pulse", colores: ["#E8453C", "#FFD23F", "#3DDC97"] }, archivos: { logo: null } };
    const c = normalizarComercial({ event: "Pulse", unitPrice: 35, currency: "€" }, raiz, marca);
    assert.equal(c.brief.brand, "Pulse");
    assert.equal(c.brief.blue, "#e8453c");
    assert.equal(c.brief.lime, "#ffd23f");
    assert.throws(() => normalizarComercial({ unitPrice: 120 }, raiz, marca), /unitPrice/);
    assert.throws(() => normalizarComercial({ currency: "¥" }, raiz, marca), /currency/);
    assert.throws(() => normalizarComercial({ otro: 1 }, raiz, marca), /no es un campo/);
    assert.throws(() => normalizarComercial({ musica: "../../fuera.mp3" }, raiz, marca), /musica/);
    assert.throws(() => normalizarComercial({ escena: "../fuera.js" }, raiz, marca), /escena/);
    assert.throws(() => normalizarComercial({ escena: "escena.txt" }, raiz, marca), /escena/);
    fs.writeFileSync(path.join(raiz, "propia.js"), "window.ESCENA_PROPIA=1");
    const propia = normalizarComercial({ escena: "propia.js" }, raiz, marca);
    assert.ok(construirHtml({ ...propia, marca }).includes("window.ESCENA_PROPIA=1"));
    const html = construirHtml({ ...c, marca });
    assert.ok(!/stripe/i.test(html.replace(/three\.js[\s\S]*?<\/script>/, "")), "no hay rastro de la marca del ejemplo");
    assert.ok(html.includes('"idioma":"es"'));
    const recursos = fs.readdirSync(path.join(EXT, "tutorial-studio", "comercial"));
    assert.ok(!recursos.some((f) => /word\.svg|stripe/i.test(f)));
    for (const l of ["three-license.txt", "inter-license.txt", "CREDITOS.md"]) assert.ok(recursos.includes(l), "falta " + l);
  } finally {
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});

test("la película de agentes tiene sus propios campos, su fuente y su cierre con la marca", async () => {
  const { comercialDeEjemplo, normalizarComercial, construirHtml } = await importar("scripts/lib/comercial.mjs");
  const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "editor-video-"));
  try {
    const marca = { existe: true, marca: { nombre: "Nimbus", colores: ["#3DDC97", "#FFD23F"] }, archivos: { logo: null } };
    const c = normalizarComercial({ ...comercialDeEjemplo({ pelicula: "agentes" }), producto: "Console" }, raiz, marca);
    assert.equal(c.pelicula, "agentes");
    assert.equal(c.brief.brand, "Nimbus");
    assert.equal(c.brief.acento, "#3ddc97");
    assert.throws(() => normalizarComercial({ pelicula: "otra" }, raiz, marca), /pelicula/);
    assert.throws(() => normalizarComercial({ pelicula: "agentes", unitPrice: 20 }, raiz, marca), /no es un campo/);
    assert.throws(() => normalizarComercial({ pelicula: "agentes", lema: "x".repeat(49) }, raiz, marca), /lema/);
    assert.throws(() => normalizarComercial({ pelicula: "agentes", acento: "rojo" }, raiz, marca), /acento/);
    const html = construirHtml({ ...c, marca });
    assert.ok(html.includes("<title>Nimbus Console</title>"));
    assert.ok(html.includes("font-family:Mono"));
    assert.ok(!html.includes("WebGLRenderer"), "no carga Three.js");
    assert.equal(normalizarComercial({}, raiz, marca).pelicula, "venta");
    assert.ok(fs.existsSync(path.join(EXT, "tutorial-studio", "comercial", "agentes", "jetbrains-mono-license.txt")));
  } finally {
    fs.rmSync(raiz, { recursive: true, force: true });
  }
});
