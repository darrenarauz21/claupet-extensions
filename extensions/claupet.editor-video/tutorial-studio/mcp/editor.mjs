#!/usr/bin/env node
// editor.mjs — servidor MCP (stdio) para editar el montaje de un tutorial.
//
// Trabaja sobre <proyecto>/edicion.json (formato en
// skills/tutorial/referencia-edicion.md), el mismo archivo que cambia la
// persona desde el editor. Cada cambio pide la `revision` que se leyó: si el
// archivo cambió entre medio, falla en vez de pisar el cambio del otro.
//
// Sin dependencias: solo Node y los módulos de scripts/lib. Renderizar y
// capturar cuadros necesitan lo que instala preparar.mjs (ffmpeg y Chromium).
//
// Herramientas:
//   timeline_read    escenas, clips, línea de tiempo estimada y estado del render
//   voice_words      palabras de la voz de una escena, con su tiempo
//   clip_update      recortar, tramo de voz, transición, pausas, ajuste, subtítulos
//   clip_split       partir un clip en dos
//   clip_move        cambiar un clip de lugar
//   clip_add         agregar una escena (o repetirla) como clip
//   clip_remove      sacar un clip
//   replacements_set grafías fonéticas → palabra real en los subtítulos
//   render           borrador rápido o video final
//   frame_capture    un cuadro del video o de una toma, como imagen
//   editor_open      abre la página del editor en el navegador

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { compactar, guardarEdicion, leerEdicion } from '../scripts/lib/edicion.mjs';
import { abrirProyecto, entradaMp4 } from '../scripts/lib/montaje.mjs';
import { actualizarClip, agregarClip, fijarReemplazos, moverClip, partirClip, quitarClip } from '../scripts/lib/operaciones.mjs';
import { NOMBRE_VALIDO, estadoRender, lanzarRender, palabrasDeEscena, vistaProyecto } from '../scripts/lib/proyecto.mjs';
import { abrirEditor, abrirNavegador, cerrarEditores } from '../scripts/lib/servidor-editor.mjs';
import { archivoDelProyecto, estaDentro, worktreeGit } from '../scripts/lib/seguro.mjs';

const VERSION = '0.1.0';
const ANCHO_CAPTURA = 960;
const PREPARAR = fileURLToPath(new URL('../scripts/preparar.mjs', import.meta.url));

class ErrorUsuario extends Error {}

// --- Esquemas -----------------------------------------------------------------

const PROYECTO = { type: 'string', description: 'Carpeta del proyecto (la que tiene guion.json), por ejemplo tutoriales/<slug>. Tiene que estar en la carpeta de trabajo de la sesión o, si la sesión es un worktree de git, en la carpeta principal del repositorio, donde se busca una ruta relativa que no esté en la copia.' };
const REVISION = { type: 'integer', minimum: 0, description: 'La "revision" que devolvió timeline_read. Si el archivo cambió desde entonces, el cambio falla y hay que volver a leer.' };
const ID = { type: 'string', description: 'id del clip.' };
const segundos = (d) => ({ type: 'number', minimum: 0, description: d });

const HERRAMIENTAS = [
  {
    name: 'timeline_read',
    description: 'Lee el montaje de un tutorial: escenas del guion (con duración de la toma y de la voz), clips de edicion.json con todos sus valores, línea de tiempo estimada (inicio y fin de cada clip en el video) y si el borrador y el video final están al día. Úsala antes de cualquier cambio: da la "revision" que piden las demás.',
    inputSchema: { type: 'object', properties: { project: PROYECTO }, required: ['project'] },
  },
  {
    name: 'voice_words',
    description: 'Palabras de la voz de una escena con su tiempo (s desde el inicio del audio). Sirve para elegir dónde cortar la voz (voice_start, voice_end, voice_at) y para escribir subtítulos a mano.',
    inputSchema: { type: 'object', properties: { project: PROYECTO, scene: { type: 'string', description: 'id de la escena del guion.' } }, required: ['project', 'scene'] },
  },
  {
    name: 'clip_update',
    description: 'Cambia un clip. Solo se tocan los campos que se pasan. Los tiempos de start/end son segundos de la TOMA (video/<escena>.mp4) y los de voice_start/voice_end, segundos de la VOZ (audio/<escena>.mp3).',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROYECTO,
        revision: REVISION,
        id: ID,
        start: segundos('Dónde empieza el clip dentro de la toma.'),
        end: { type: ['number', 'null'], minimum: 0, description: 'Dónde termina dentro de la toma; null = hasta el final.' },
        voice: { type: 'boolean', description: 'false = el clip va sin voz; true = con voz (y los tramos de voz vuelven a completos si no se pasan).' },
        voice_start: segundos('Dónde empieza el tramo de voz.'),
        voice_end: { type: ['number', 'null'], minimum: 0, description: 'Dónde termina el tramo de voz; null = hasta el final.' },
        fit: { type: 'boolean', description: 'Ajustar la toma a la duración de su voz acortando o alargando sus pausas.' },
        transition: { type: 'string', enum: ['fundido', 'corte'], description: 'Cómo entra este clip.' },
        pause_before: { type: 'number', minimum: 0, maximum: 10, description: 's de imagen antes de que empiece a hablar (0.4 por defecto).' },
        pause_after: { type: 'number', minimum: 0, maximum: 10, description: 's de imagen después de la última palabra (0.8 por defecto).' },
        subtitles: {
          type: ['array', 'null'],
          description: 'Subtítulos a mano para este clip (s desde el inicio del clip); null vuelve a los generados de la voz.',
          items: { type: 'object', properties: { start: { type: 'number' }, end: { type: 'number' }, text: { type: 'string' } }, required: ['start', 'end', 'text'] },
        },
      },
      required: ['project', 'revision', 'id'],
    },
  },
  {
    name: 'clip_split',
    description: 'Parte un clip en dos en un segundo de la toma. El segundo clip entra con corte. Si el clip tiene voz, voice_at dice en qué segundo de la voz se parte (búscalo con voice_words, en una pausa entre palabras). Los subtítulos a mano del clip se quitan.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROYECTO,
        revision: REVISION,
        id: ID,
        at: segundos('Segundo de la toma donde se parte; tiene que quedar dentro del clip.'),
        voice_at: segundos('Segundo de la voz donde se parte. Obligatorio si el clip tiene voz.'),
        new_id: { type: 'string', description: 'id del segundo clip; por defecto <id>-b.' },
      },
      required: ['project', 'revision', 'id', 'at'],
    },
  },
  {
    name: 'clip_move',
    description: 'Mueve un clip a otra posición (0 = primero).',
    inputSchema: { type: 'object', properties: { project: PROYECTO, revision: REVISION, id: ID, to_index: { type: 'integer', minimum: 0 } }, required: ['project', 'revision', 'id', 'to_index'] },
  },
  {
    name: 'clip_add',
    description: 'Agrega una escena del guion como clip nuevo, completa. Sirve para volver a poner una escena que se sacó o para repetirla.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROYECTO,
        revision: REVISION,
        scene: { type: 'string', description: 'id de la escena del guion.' },
        id: { type: 'string', description: 'id del clip; por defecto el de la escena (o con sufijo si ya existe).' },
        index: { type: 'integer', minimum: 0, description: 'Posición; por defecto al final.' },
      },
      required: ['project', 'revision', 'scene'],
    },
  },
  {
    name: 'clip_remove',
    description: 'Saca un clip del montaje. La toma y la voz no se borran. No se puede sacar el último clip.',
    inputSchema: { type: 'object', properties: { project: PROYECTO, revision: REVISION, id: ID }, required: ['project', 'revision', 'id'] },
  },
  {
    name: 'replacements_set',
    description: 'Fija la lista de reemplazos de los subtítulos generados: cómo se dice → cómo se escribe (p. ej. ["bakend", "backend"]). Reemplaza la lista entera.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROYECTO,
        revision: REVISION,
        pairs: { type: 'array', items: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 2 } },
      },
      required: ['project', 'revision', 'pairs'],
    },
  },
  {
    name: 'render',
    description: 'Arma el video según la edición. draft=true (por defecto) hace salida/borrador.mp4 en 1280x720, rápido, para revisar; draft=false hace salida/tutorial.mp4 en 1920x1080. Solo rehace los clips que cambiaron. Devuelve la tabla del montaje y los avisos.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROYECTO,
        draft: { type: 'boolean', description: 'Borrador rápido (true) o video final (false).' },
        name: { type: 'string', description: 'Nombre del archivo de salida sin extensión; por defecto "borrador" o "tutorial".' },
      },
      required: ['project'],
    },
  },
  {
    name: 'frame_capture',
    description: 'Devuelve un cuadro como imagen PNG para ver el resultado. Con "time": un segundo del video armado (el borrador, o el final con source="final"). Con "scene" y "take_time": un segundo de la toma cruda de esa escena, para elegir dónde cortar.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROYECTO,
        time: segundos('Segundo del video armado.'),
        source: { type: 'string', enum: ['draft', 'final'], description: 'Qué video armado: el borrador (por defecto) o el final.' },
        scene: { type: 'string', description: 'id de la escena cuya toma cruda se mira.' },
        take_time: segundos('Segundo de la toma cruda.'),
      },
      required: ['project'],
    },
  },
  {
    name: 'editor_open',
    description: 'Abre el editor visual del montaje en el navegador de la persona (http://127.0.0.1, con una llave de acceso en el enlace). La página y estas herramientas cambian el mismo edicion.json y se ven en vivo los cambios del otro. Queda abierto mientras dure la sesión; si ya estaba abierto, devuelve el mismo enlace.',
    inputSchema: {
      type: 'object',
      properties: {
        project: PROYECTO,
        open_browser: { type: 'boolean', description: 'Abrir el navegador (true por defecto). Con false solo devuelve el enlace.' },
      },
      required: ['project'],
    },
  },
];

// --- Utilidades ---------------------------------------------------------------

// Carpetas donde puede estar un proyecto:
//   - la de trabajo de la sesión;
//   - si la sesión es un worktree de git (Claupet abre cada sesión en una copia
//     del repositorio), la carpeta principal de ese repositorio: los proyectos
//     están en tutoriales/, que git ignora, así que la copia no los trae;
//   - las que diga TUTORIAL_STUDIO_PROYECTOS (separadas como el PATH).
// Un modelo engañado por un texto de un proyecto no puede apuntar las
// herramientas a otra carpeta.
const WORKTREE = worktreeGit(process.cwd());
const RAICES = [
  process.cwd(),
  ...(WORKTREE ? [WORKTREE.principal] : []),
  ...String(process.env.TUTORIAL_STUDIO_PROYECTOS || '').split(delimiter).filter(Boolean),
];

function carpeta(a) {
  if (!a.project || typeof a.project !== 'string') throw new ErrorUsuario('Falta "project": la carpeta del tutorial.');
  let raiz = resolve(a.project);
  // Una ruta relativa que no está en la copia de la sesión se busca en el mismo
  // lugar de la carpeta principal del repositorio.
  if (!existsSync(join(raiz, 'guion.json')) && WORKTREE && !isAbsolute(a.project)) {
    const enPrincipal = resolve(WORKTREE.principal, relative(WORKTREE.raiz, process.cwd()), a.project);
    if (existsSync(join(enPrincipal, 'guion.json'))) raiz = enPrincipal;
  }
  if (!existsSync(join(raiz, 'guion.json'))) throw new ErrorUsuario(`${raiz} no tiene guion.json: no es un proyecto de /tutorial.`);
  const permitida = RAICES.some((r) => { try { return estaDentro(r, raiz); } catch { return false; } });
  if (!permitida) {
    const donde = WORKTREE ? `${process.cwd()} ni de la carpeta principal del repositorio (${WORKTREE.principal})` : process.cwd();
    throw new ErrorUsuario(`${raiz} está fuera de la carpeta de trabajo (${donde}). Para editar proyectos de otra carpeta, agrégala a la variable TUTORIAL_STUDIO_PROYECTOS.`);
  }
  return raiz;
}

// Comprueba los tipos de los argumentos contra el esquema de la herramienta.
// El cliente no siempre lo hace, y un tipo equivocado no debe llegar al código.
function validarArgs(herramienta, a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw new ErrorUsuario('Los argumentos deben ser un objeto.');
  const props = herramienta.inputSchema.properties || {};
  for (const req of herramienta.inputSchema.required || []) {
    if (a[req] === undefined) throw new ErrorUsuario(`Falta "${req}".`);
  }
  const tipoDe = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
  for (const [k, v] of Object.entries(a)) {
    const esquema = props[k];
    if (!esquema) throw new ErrorUsuario(`"${k}" no es un argumento de ${herramienta.name}.`);
    if (v === undefined) continue;
    const tipos = [].concat(esquema.type);
    const t = tipoDe(v);
    const ok = tipos.includes(t) || (t === 'integer' && tipos.includes('number'));
    if (!ok) throw new ErrorUsuario(`"${k}" debe ser ${tipos.join(' o ')}.`);
    if (typeof v === 'number' && !Number.isFinite(v)) throw new ErrorUsuario(`"${k}" debe ser un número finito.`);
    if (esquema.enum && !esquema.enum.includes(v)) throw new ErrorUsuario(`"${k}" debe ser ${esquema.enum.join(' o ')}.`);
    if (typeof v === 'string' && v.length > 4096) throw new ErrorUsuario(`"${k}" es demasiado largo.`);
    if (t === 'array' && esquema.items && esquema.items.type === 'object') {
      for (const it of v) {
        if (!it || typeof it !== 'object' || Array.isArray(it)) throw new ErrorUsuario(`"${k}" debe ser una lista de objetos.`);
        for (const [ik, iesq] of Object.entries(esquema.items.properties || {})) {
          if (it[ik] !== undefined && typeof it[ik] !== iesq.type) throw new ErrorUsuario(`"${k}[].${ik}" debe ser ${iesq.type}.`);
        }
      }
    }
    if (t === 'array' && esquema.items && esquema.items.type === 'array') {
      for (const it of v) {
        if (!Array.isArray(it) || !it.every((x) => typeof x === 'string')) throw new ErrorUsuario(`"${k}" debe ser una lista de pares de textos.`);
      }
    }
  }
}

function leer(a) {
  try { return leerEdicion(carpeta(a)); }
  catch (e) { throw e instanceof ErrorUsuario ? e : new ErrorUsuario(e.message); }
}

// Aplica un cambio sobre la edición compacta y la guarda con control de revisión.
// Los errores de lib/operaciones.mjs y de la validación llegan al agente tal cual.
function cambiar(a, fn) {
  if (!Number.isInteger(a.revision)) throw new ErrorUsuario('Falta "revision": léela con timeline_read.');
  const { guion, rutas, edicion } = leer(a);
  const ed = structuredClone(compactar(edicion));
  try {
    const nota = fn(ed, guion) || '';
    const nueva = guardarEdicion(rutas, ed, guion, { revisionEsperada: a.revision });
    return `OK revisión ${nueva.revision} · ${nueva.clips.length} clips: ${nueva.clips.map((c) => c.id).join(', ')}${nota ? '\n' + nota : ''}`;
  } catch (e) {
    throw new ErrorUsuario(e.message);
  }
}

// --- Acciones -----------------------------------------------------------------

function timelineRead(a) {
  const raiz = carpeta(a);
  try { return JSON.stringify(vistaProyecto(raiz), null, 1); }
  catch (e) { throw new ErrorUsuario(e.message); }
}

function voiceWords(a) {
  const { guion, rutas } = leer(a);
  if (!guion.escenas.some((e) => e.id === a.scene)) throw new ErrorUsuario(`"${a.scene}" no es una escena del guion.`);
  let lista;
  try { lista = palabrasDeEscena(rutas, a.scene); } catch (e) { throw new ErrorUsuario(e.message); }
  const lineas = lista.map((p) => `${p.ini.toFixed(2)}-${p.fin.toFixed(2)} ${p.texto}`);
  return `Voz de ${a.scene} (${lineas.length} palabras; s desde el inicio del audio):\n${lineas.join('\n')}`;
}

const clipUpdate = (a) => cambiar(a, (ed) => actualizarClip(ed, a.id, {
  entrada: a.start,
  salida: a.end,
  voz: a.voice,
  voz_entrada: a.voice_start,
  voz_salida: a.voice_end,
  ajuste: a.fit,
  transicion: a.transition,
  pausa_inicio: a.pause_before,
  pausa_final: a.pause_after,
  subtitulos: a.subtitles == null ? a.subtitles : a.subtitles.map((s) => ({ ini: s.start, fin: s.end, texto: s.text })),
}));

const clipSplit = (a) => cambiar(a, (ed) => partirClip(ed, a.id, a.at, a.voice_at, a.new_id).nota);
const clipMove = (a) => cambiar(a, (ed) => { moverClip(ed, a.id, a.to_index); });
const clipAdd = (a) => cambiar(a, (ed, guion) => { agregarClip(ed, guion.escenas.map((e) => e.id), a.scene, a.id, a.index); });
const clipRemove = (a) => cambiar(a, (ed) => { quitarClip(ed, a.id); });
const replacementsSet = (a) => cambiar(a, (ed) => { fijarReemplazos(ed, a.pairs); });

// El render corre en otro proceso: puede tardar minutos y este servidor tiene
// que seguir respondiendo mientras tanto.
async function render(a) {
  const raiz = carpeta(a);
  if (a.name !== undefined && !NOMBRE_VALIDO.test(a.name)) throw new ErrorUsuario('"name" debe ser texto simple (letras, números, - y _).');
  const r = await lanzarRender(raiz, { borrador: a.draft !== false, nombre: a.name });
  if (!r.ok) throw new ErrorUsuario(r.texto);
  return r.texto;
}

function frameCapture(a) {
  const ctx = (() => {
    try { return abrirProyecto(carpeta(a)); } catch (e) { throw e instanceof ErrorUsuario ? e : new ErrorUsuario(e.message); }
  })();
  let archivo;
  let t;
  let titulo;
  if (a.scene !== undefined) {
    if (!ctx.guion.escenas.some((e) => e.id === a.scene)) throw new ErrorUsuario(`"${a.scene}" no es una escena del guion.`);
    archivo = join(ctx.rutas.video, a.scene + '.mp4');
    if (!archivoDelProyecto(ctx.rutas.raiz, archivo)) throw new ErrorUsuario(`La escena ${a.scene} no tiene toma grabada.`);
    t = a.take_time ?? 0;
    titulo = `toma ${a.scene} en ${t} s`;
  } else {
    if (a.time === undefined) throw new ErrorUsuario('Pasa "time" (segundo del video armado) o "scene" con "take_time".');
    const nombre = a.source === 'final' ? 'tutorial' : 'borrador';
    const estado = estadoRender(ctx.rutas, nombre, ctx.edicion.revision);
    if (!estado.existe) throw new ErrorUsuario(`No hay salida/${nombre}.mp4: corre render${nombre === 'borrador' ? '' : ' con draft=false'}.`);
    archivo = estado.ruta;
    if (!archivoDelProyecto(ctx.rutas.raiz, archivo)) throw new ErrorUsuario(`salida/${nombre}.mp4 no es un archivo común del proyecto.`);
    t = a.time;
    titulo = `${nombre}.mp4 en ${t} s` + (estado.al_dia ? '' : ` (OJO: armado con la revisión ${estado.revision}; la edición va en la ${ctx.edicion.revision})`);
  }
  const dur = ctx.medir(archivo).duracion;
  if (t > dur) throw new ErrorUsuario(`El segundo ${t} queda fuera: el video dura ${dur.toFixed(2)} s.`);
  const r = spawnSync(ctx.ff.bin, ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.min(t, Math.max(0, dur - 0.05))), ...entradaMp4(archivo),
    '-frames:v', '1', '-vf', `scale=${ANCHO_CAPTURA}:-2`, '-f', 'image2pipe', '-c:v', 'png', '-'], { maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout || !r.stdout.length) throw new ErrorUsuario('No se pudo sacar el cuadro: ' + String(r.stderr || '').trim().slice(-500));
  return [
    { type: 'image', data: r.stdout.toString('base64'), mimeType: 'image/png' },
    { type: 'text', text: titulo },
  ];
}

const ACCIONES = {
  timeline_read: timelineRead,
  voice_words: voiceWords,
  clip_update: clipUpdate,
  clip_split: clipSplit,
  clip_move: clipMove,
  clip_add: clipAdd,
  clip_remove: clipRemove,
  replacements_set: replacementsSet,
  render,
  frame_capture: frameCapture,
  editor_open: editorOpen,
};

// El servidor de la página vive dentro de este proceso: se cierra con la sesión.
async function editorOpen(a) {
  const raiz = carpeta(a);
  let editor;
  try { editor = await abrirEditor(raiz); } catch (e) { throw new ErrorUsuario(e.message); }
  // Un enlace nuevo cada vez: vale una sola vez y por diez minutos.
  const url = editor.enlace();
  const abierto = a.open_browser !== false && abrirNavegador(url);
  return `Editor ${abierto ? 'abierto en el navegador' : 'listo'}: ${url}\nEl enlace sirve una sola vez y por diez minutos; para otra ventana, vuelve a llamar a editor_open. Se cierra al terminar la sesión.`;
}

// --- JSON-RPC 2.0 sobre stdio, un mensaje por línea (transporte stdio de MCP) ---

const enviar = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const responder = (id, result) => enviar({ jsonrpc: '2.0', id, result });
const fallar = (id, code, message) => enviar({ jsonrpc: '2.0', id, error: { code, message } });

async function atender(msg) {
  const { id, method, params = {} } = msg;
  if (id === undefined || id === null) return; // notificación

  switch (method) {
    case 'initialize':
      return responder(id, {
        protocolVersion: params.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'tutorial-studio-editor', version: VERSION },
      });
    case 'ping':
      return responder(id, {});
    case 'tools/list':
      return responder(id, { tools: HERRAMIENTAS });
    case 'tools/call': {
      const accion = ACCIONES[params.name];
      if (!accion) return fallar(id, -32602, 'Herramienta desconocida: ' + params.name);
      try {
        const args = params.arguments || {};
        validarArgs(HERRAMIENTAS.find((h) => h.name === params.name), args);
        const r = await accion(args);
        return responder(id, { content: Array.isArray(r) ? r : [{ type: 'text', text: r }] });
      } catch (e) {
        // El detalle va a stderr (el registro del servidor), no al modelo.
        if (!(e instanceof ErrorUsuario)) console.error('editor:', e);
        let texto = e instanceof ErrorUsuario ? e.message : 'Error inesperado: ' + (e && e.message ? e.message : String(e));
        // Fuera de Claude Code (p. ej. instalado como extensión) el agente no sabe
        // dónde quedó el plugin: se le da el comando completo.
        if (/preparar\.mjs/.test(texto)) texto += `\nPara preparar el equipo (descarga unos 150 MB una sola vez, pide permiso antes): node "${PREPARAR}"`;
        return responder(id, { content: [{ type: 'text', text: texto }], isError: true });
      }
    }
    default:
      return fallar(id, -32601, 'Método no soportado: ' + method);
  }
}

createInterface({ input: process.stdin }).on('line', (linea) => {
  if (!linea.trim()) return;
  let msg;
  try {
    msg = JSON.parse(linea);
  } catch {
    return fallar(null, -32700, 'JSON inválido');
  }
  atender(msg).catch((e) => console.error('editor:', e));
}).on('close', async () => {
  // Terminó la sesión: el servidor de la página no tiene que quedar corriendo.
  await cerrarEditores();
  process.exit(0);
});
