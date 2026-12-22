// montaje.mjs — arma el video a partir de la edición (lib/edicion.mjs).
// Lo usan ensamblar.mjs, las herramientas del editor y la vista previa en vivo.
//
// Dos pistas:
//   - Video: cada clip toma el tramo [entrada, salida] de video/<escena>.mp4. Si
//     tiene voces vinculadas, la toma se ajusta a ellas acortando o alargando
//     sus pausas (lib/ajuste.mjs); si la voz sigue siendo más larga, se congela
//     el último cuadro. Los clips van uno detrás del otro.
//   - Voz: cada voz toma el tramo [entrada, salida] de audio/<escena>.mp3 y
//     suena en su segundo del video: el del inicio de su clip más "en", o "en"
//     si es libre. Todas se mezclan en una sola pista.
//   - Un clip de plantilla (motion/) no tiene toma: se dibuja con la marca del
//     proyecto (lib/motion.mjs) y dura lo que dice, o lo que su voz vinculada,
//     sin congelar nada. Sobre el escenario va a pantalla completa, encima de
//     la ventana.
// Después la imagen se compone sobre el escenario (lib/escenario.mjs) o se
// concatena cruda, y se le pone la pista de voz y los subtítulos.
//
// calcularMontaje hace todas las cuentas sin codificar nada: lo usan el render,
// la vista del editor y su vista previa en vivo, así lo que se ve es lo que sale.
//
// Los clips intermedios, la pista de voz y las pausas medidas se guardan en
// .trabajo/ con una clave de lo que los produjo: cambiar un clip solo rehace ese clip.

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolverFfmpeg } from './entorno.mjs';
import { leerEdicion } from './edicion.mjs';
import { idiomaDe } from './guion.mjs';
import { bloques, palabras, srt } from './subtitulos.mjs';
import { detectarPausas, filtroAjuste, planAjuste } from './ajuste.mjs';
import { COLOR_BT709, FUNDIDO, LIENZO, dibujarLaminas, filtroEscenario, geometria, textoBarra } from './escenario.mjs';
import { exigirCarpetaPropia, exigirNoEnlace, tieneControl, tomarCandado } from './seguro.mjs';
import { exigirMarca } from './marca.mjs';
import { abrirMotor } from './motion.mjs';
import { VERSION_MOTOR } from '../../motion/catalogo.js';

export const FPS = 30;
export const AVISO_CONGELADO = 1;   // s congelados a partir de los cuales se sugiere regrabar
const CLIP_MINIMO = 0.1;            // s: un clip más corto es un error de la edición
const CLIPS_GUARDADOS = 40;         // clips intermedios viejos que se conservan para deshacer rápido
const BORRADOR = { w: 1280, h: 720 };

export function ffmpeg(ff, args) {
  const r = spawnSync(ff, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('ffmpeg falló:\n' + String(r.stderr || r.error || '').trim().slice(-1500));
}

// Entradas de ffmpeg: solo archivos locales y con el formato fijado, para que
// una "toma" que en realidad es una lista m3u8 no haga leer otros archivos.
const SOLO_ARCHIVOS = ['-protocol_whitelist', 'file'];
export const entradaMp4 = (archivo) => [...SOLO_ARCHIVOS, '-f', 'mov', '-i', archivo];
export const entradaMp3 = (archivo) => [...SOLO_ARCHIVOS, '-f', 'mp3', '-i', archivo];

// ffmpeg -i sin salida termina con error pero imprime duración y tamaño.
export function sondear(ff, archivo) {
  const { stderr } = spawnSync(ff, ['-hide_banner', ...SOLO_ARCHIVOS, '-i', archivo], { encoding: 'utf8' });
  const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr || '');
  const v = /Video: .*?[ ,](\d{2,5})x(\d{2,5})[ ,]/.exec(stderr || '');
  if (!d) throw new Error('no se pudo leer la duración de ' + archivo);
  return {
    duracion: Number(d[1]) * 3600 + Number(d[2]) * 60 + parseFloat(d[3]),
    ancho: v ? Number(v[1]) : null,
    alto: v ? Number(v[2]) : null,
  };
}

// El demuxer concat lee comillas simples; en Windows acepta barras normales.
// Un salto de línea en la ruta agregaría líneas al archivo: se rechaza.
const lineaConcat = (archivo) => {
  if (tieneControl(archivo)) throw new Error('la ruta del proyecto tiene caracteres de control: muévelo a una carpeta con nombre normal');
  return `file '${archivo.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`;
};

export const huella = (archivo) => {
  const s = statSync(archivo);
  return `${s.size}:${Math.round(s.mtimeMs)}`;
};

const clave = (obj) => createHash('sha1').update(JSON.stringify(obj)).digest('hex').slice(0, 12);

// Abre el proyecto: guion, edición, ffmpeg y el tamaño común de las tomas.
// ffmpeg se resuelve una vez por proceso: resolverlo lanza otro ffmpeg.
let ffmpegResuelto = null;

export function abrirProyecto(proyecto, { usarEdicion = true } = {}) {
  if (!ffmpegResuelto) ffmpegResuelto = resolverFfmpeg();
  const ff = ffmpegResuelto;
  if (!ff) throw new Error('no hay ffmpeg usable: corre primero preparar.mjs');
  const p = leerEdicion(proyecto, { usarArchivo: usarEdicion });
  const usadas = [...new Set(p.edicion.clips.filter((c) => c.escena).map((c) => c.escena))];
  const faltan = usadas.filter((id) => !existsSync(join(p.rutas.video, id + '.mp4')));
  if (faltan.length) throw new Error('faltan videos (corre grabar.mjs): ' + faltan.join(', '));

  // Todas las tomas se llevan al tamaño (par) de la primera para poder concatenar.
  // Si el montaje es solo de plantillas, el del lienzo.
  const sondeos = new Map();
  const medir = (archivo) => {
    const k = archivo + '|' + huella(archivo);
    if (!sondeos.has(k)) sondeos.set(k, sondear(ff.bin, archivo));
    return sondeos.get(k);
  };
  const primeraToma = p.edicion.clips.find((c) => c.escena);
  const primero = primeraToma ? medir(join(p.rutas.video, primeraToma.escena + '.mp4')) : { ancho: LIENZO.w, alto: LIENZO.h };
  return {
    ...p,
    ff,
    medir,
    W: (primero.ancho || 1600) & ~1,
    H: (primero.alto || 900) & ~1,
  };
}

// Pausas de una toma completa, guardadas en .trabajo/pausas/ mientras la toma no cambie.
function pausasDeToma(ctx, escena, video, duracion) {
  const dir = join(ctx.rutas.trabajo, 'pausas');
  const archivo = join(dir, escena + '.json');
  const h = huella(video);
  if (existsSync(archivo)) {
    try {
      const c = JSON.parse(readFileSync(archivo, 'utf8'));
      if (c.huella === h) return c.pausas;
    } catch { /* se vuelve a medir */ }
  }
  const pausas = detectarPausas(ctx.ff.bin, video, duracion);
  mkdirSync(dir, { recursive: true });
  exigirCarpetaPropia(ctx.rutas.raiz, dir);
  exigirNoEnlace(archivo);
  writeFileSync(archivo, JSON.stringify({ huella: h, pausas }));
  return pausas;
}

const acotar = (x, min, max) => Math.min(Math.max(x, min), max);
const escaparRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Grafía con que se dice → palabra real, por palabra completa. Los más largos primero,
// para que uno corto no parta a uno largo.
export function aplicarReemplazos(texto, reemplazos) {
  const orden = [...(reemplazos || [])].sort((a, b) => b[0].length - a[0].length);
  let t = texto;
  for (const [de, a] of orden) {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${escaparRegex(de)}(?=$|[^\\p{L}\\p{N}])`, 'giu');
    t = t.replace(re, (m, antes) => antes + a);
  }
  return t;
}

// Subtítulos de una voz, en segundos del video final.
function subtitulosDeVoz(x, reemplazos, total) {
  const v = x.voz;
  if (v.subtitulos) {
    return v.subtitulos
      .filter((s) => s.texto.trim() && x.inicio + s.ini < total)
      .map((s) => ({ voz: v.id, texto: s.texto.trim(), ini: x.inicio + s.ini, fin: Math.min(total, x.inicio + s.fin), aMano: true }));
  }
  if (!x.existe || !existsSync(x.alineacion)) return [];
  let datos;
  try { datos = JSON.parse(readFileSync(x.alineacion, 'utf8')); } catch { return []; }
  if (!datos.alignment) return [];
  // Una palabra que cruza el corte de la voz va a la voz donde cae su mitad.
  const lista = palabras(datos.alignment)
    .filter((w) => { const m = (w.ini + w.fin) / 2; return m >= x.ai && m < x.af; })
    .map((w) => ({ ...w, ini: Math.max(0, w.ini - x.ai), fin: Math.min(x.af, w.fin) - x.ai }));
  return bloques(lista, x.inicio).map((b) => ({ voz: v.id, ...b, texto: aplicarReemplazos(b.texto, reemplazos) }));
}

// Pone clips y voces en la línea de tiempo. `duraciones` (opcional) reemplaza
// la duración calculada de cada clip por la real del clip ya codificado.
function ubicar(m, reemplazos, duraciones) {
  let t = 0;
  for (const f of m.clips) {
    if (duraciones && duraciones.has(f.id)) f.total = duraciones.get(f.id);
    f.inicio = t;
    f.fin = t + f.total;
    t = f.fin;
  }
  const inicioDe = new Map(m.clips.map((f) => [f.id, f.inicio]));
  for (const x of m.voces) {
    x.inicio = (x.voz.clip ? inicioDe.get(x.voz.clip) : 0) + x.voz.en;
    x.fin = x.inicio + x.da;
  }
  m.total = t;
  m.subtitulos = m.voces
    .flatMap((x) => subtitulosDeVoz(x, reemplazos, m.total))
    .sort((a, b) => a.ini - b.ini);
}

// Hace todas las cuentas del montaje sin codificar nada.
// Devuelve { clips, voces, subtitulos, total, avisos }.
export function calcularMontaje(ctx, { ajuste = true } = {}) {
  const { edicion, rutas, guion } = ctx;
  const voces = edicion.voces.map((v) => {
    const audio = join(rutas.audio, v.escena + '.mp3');
    const alineacion = join(rutas.audio, v.escena + '.json');
    let existe = existsSync(audio);
    let ai = 0;
    let af = 0;
    let daToma = 0;
    if (existe) {
      daToma = ctx.medir(audio).duracion;
      ai = acotar(v.entrada, 0, daToma);
      af = acotar(v.salida ?? daToma, 0, daToma);
      if (af - ai < CLIP_MINIMO) existe = false;
    }
    const escena = guion.escenas.find((e) => e.id === v.escena);
    return {
      voz: v, id: v.id, escena: v.escena, audio, alineacion,
      existe, narrada: !!(escena && escena.narracion.trim() !== ''),
      ai, af, da: existe ? af - ai : 0, daToma,
      recorta: existe && (ai > 0.001 || af < daToma - 0.001),
    };
  });

  const clips = edicion.clips.map((c) => {
    if (c.plantilla) {
      // Dura lo que dice o lo que sus voces vinculadas: la plantilla se dibuja
      // con ese largo y su final queda vivo, sin cuadros congelados.
      const vinculadas = voces.filter((x) => x.voz.clip === c.id && x.existe);
      const objetivo = vinculadas.length ? Math.max(...vinculadas.map((x) => x.voz.en + x.da)) + c.pausa_final : 0;
      const total = Math.max(c.duracion, objetivo);
      return {
        clip: c, id: c.id, escena: null, plantilla: c.plantilla, video: null,
        vi: 0, vf: c.duracion, dv: c.duracion, dvToma: c.duracion, recortaVideo: false,
        objetivo, plan: null, dvAjustado: total, total, congelar: 0,
        voces: vinculadas.map((x) => x.id), transicion: c.transicion,
      };
    }
    const video = join(rutas.video, c.escena + '.mp4');
    const dvToma = ctx.medir(video).duracion;
    const vi = acotar(c.entrada, 0, dvToma);
    const vf = acotar(c.salida ?? dvToma, 0, dvToma);
    const dv = vf - vi;
    if (dv < CLIP_MINIMO) throw new Error(`el clip ${c.id} queda vacío: entrada ${vi.toFixed(2)} s y salida ${vf.toFixed(2)} s de una toma de ${dvToma.toFixed(2)} s`);
    // La toma se ajusta a sus voces vinculadas: tiene que durar hasta que termine
    // la última, más la pausa final.
    const vinculadas = voces.filter((x) => x.voz.clip === c.id && x.existe);
    const objetivo = vinculadas.length ? Math.max(...vinculadas.map((x) => x.voz.en + x.da)) + c.pausa_final : 0;
    let plan = null;
    if (vinculadas.length && ajuste && c.ajuste) {
      const pausas = pausasDeToma(ctx, c.escena, video, dvToma)
        .map(([a, b]) => [Math.max(a, vi) - vi, Math.min(b, vf) - vi])
        .filter(([a, b]) => b - a > 0.05);
      plan = planAjuste(dv, pausas, objetivo);
    }
    const dvAjustado = plan ? plan.salida : dv;
    const total = Math.max(dvAjustado, objetivo);
    return {
      clip: c, id: c.id, escena: c.escena, video,
      vi, vf, dv, dvToma, recortaVideo: vi > 0.001 || vf < dvToma - 0.001,
      objetivo, plan, dvAjustado, total, congelar: Math.max(0, total - dvAjustado),
      voces: vinculadas.map((x) => x.id), transicion: c.transicion,
    };
  });

  const m = { clips, voces, subtitulos: [], total: 0, avisos: [] };
  ubicar(m, edicion.reemplazos);

  // Una voz que termina después del último cuadro alarga el final congelándolo.
  const finVoz = Math.max(0, ...voces.filter((x) => x.existe).map((x) => x.fin));
  if (clips.length && finVoz > m.total + 0.01) {
    const u = clips[clips.length - 1];
    const extra = finVoz - m.total;
    u.total += extra;
    u.alargado = extra;
    if (u.plantilla) u.dvAjustado += extra;
    else u.congelar += extra;
    ubicar(m, edicion.reemplazos);
    m.avisos.push(u.plantilla
      ? `la voz termina ${extra.toFixed(1)} s después del último cuadro: se alarga la plantilla ${u.id}`
      : `la voz termina ${extra.toFixed(1)} s después del último cuadro: se congela el final de ${u.id}`);
  }

  const sonando = voces.filter((x) => x.existe).sort((a, b) => a.inicio - b.inicio);
  for (let i = 1; i < sonando.length; i++) {
    if (sonando[i].inicio < sonando[i - 1].fin - 0.05) {
      m.avisos.push(`las voces ${sonando[i - 1].id} y ${sonando[i].id} se pisan ${(sonando[i - 1].fin - sonando[i].inicio).toFixed(1)} s`);
    }
  }
  for (const x of voces) {
    if (!x.existe && x.narrada) m.avisos.push(`la voz ${x.id} no tiene audio (genera la voz de la escena ${x.escena})`);
  }
  return m;
}

// Segundo del clip (en el video) en que se ve el segundo `t` de su toma,
// siguiendo el ajuste de pausas.
export function localDeToma(f, t) {
  const u = Math.min(Math.max(t - f.vi, 0), f.dv);
  if (!f.plan || !f.plan.tramos.length) return u;
  return f.plan.tramos.reduce((s, tr) => s + tr.k * Math.min(Math.max(u - tr.a, 0), tr.b - tr.a), 0);
}

// Para quien solo necesita las filas de la línea de tiempo (CLI revisar).
export function estimarLinea(ctx, opciones = {}) {
  const m = calcularMontaje(ctx, opciones);
  return m.clips.map((f) => ({
    id: f.id, escena: f.escena, inicio: f.inicio, fin: f.fin, duracion: f.total,
    voz: f.voces.length ? m.voces.filter((x) => f.voces.includes(x.id)).reduce((s, x) => s + x.da, 0) : 0,
    congelado: f.congelar,
  }));
}

function podarClips(dir, usados) {
  const viejos = readdirSync(dir)
    .filter((f) => (f.endsWith('.mp4') || f.endsWith('.m4a')) && !usados.has(f))
    .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
    .slice(CLIPS_GUARDADOS);
  for (const { f } of viejos) { try { unlinkSync(join(dir, f)); } catch { /* en uso */ } }
}

// Codifica en `destino` si no existe ya: escribe en un temporal y lo renombra.
function codificar(ff, destino, args) {
  exigirNoEnlace(destino);
  if (existsSync(destino)) return;
  const tmp = destino.replace(/(\.\w+)$/, '.tmp$1');
  exigirNoEnlace(tmp);
  ffmpeg(ff, [...args, tmp]);
  renameSync(tmp, destino);
}

// La pista de voz entera: cada voz en su segundo, mezcladas.
function pistaDeVoz(ctx, m, dir, usados) {
  const sonando = m.voces.filter((x) => x.existe && x.inicio < m.total);
  const entradas = [];
  const filtros = [];
  sonando.forEach((x, k) => {
    entradas.push(...(x.recorta ? ['-ss', x.ai.toFixed(3), '-t', x.da.toFixed(3), ...entradaMp3(x.audio)] : entradaMp3(x.audio)));
    const ms = Math.max(0, Math.round(x.inicio * 1000));
    filtros.push(`[${k}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${ms}|${ms}[a${k}]`);
  });
  const total = m.total.toFixed(3);
  let grafo;
  if (!sonando.length) {
    entradas.push('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo');
    grafo = `[0:a]atrim=0:${total}[a]`;
  } else if (sonando.length === 1) {
    grafo = `${filtros[0]};[a0]apad,atrim=0:${total}[a]`;
  } else {
    const etiquetas = sonando.map((_, k) => `[a${k}]`).join('');
    grafo = `${filtros.join(';')};${etiquetas}amix=inputs=${sonando.length}:normalize=0:dropout_transition=0,apad,atrim=0:${total}[a]`;
  }
  const nombre = `voz-${clave({ v: 2, voces: sonando.map((x) => [huella(x.audio), x.ai, x.da, x.inicio.toFixed(3)]), total })}.m4a`;
  const destino = join(dir, nombre);
  codificar(ctx.ff.bin, destino, [...entradas, '-filter_complex', grafo, '-map', '[a]', '-t', total, '-c:a', 'aac', '-b:a', '160k', '-ar', '48000']);
  usados.add(nombre);
  return destino;
}

// El cuadro de toma que sostiene la ventana bajo la plantilla i: el primero
// de la escena que sigue o, si no hay, el último de la anterior. Null si la
// plantilla solo tiene plantillas al lado.
function cuadroVecino(clips, i) {
  const sig = clips.slice(i + 1).find((f) => !f.plantilla);
  if (sig && clips.indexOf(sig) === i + 1) return { video: sig.video, t: sig.vi };
  const ant = [...clips.slice(0, i)].reverse().find((f) => !f.plantilla);
  if (ant && clips.indexOf(ant) === i - 1) return { video: ant.video, t: Math.max(ant.vi, ant.vf - 0.05) };
  if (sig) return { video: sig.video, t: sig.vi };
  if (ant) return { video: ant.video, t: Math.max(ant.vi, ant.vf - 0.05) };
  return null;
}

// Dibuja los clips de plantilla que no estén ya en .trabajo/plantillas/, a
// tamaño de lienzo (o de borrador), con el largo que les tocó en el montaje.
// Devuelve Map(id del clip → MP4 crudo).
async function dibujarPlantillas(ctx, m, o) {
  const crudas = new Map();
  const pendientes = m.clips.filter((f) => f.plantilla);
  if (!pendientes.length) return crudas;
  const { rutas, ff, guion } = ctx;
  const marca = exigirMarca(rutas.raiz);
  const lienzo = o.borrador ? BORRADOR : LIENZO;
  const calidad = o.borrador ? 'borrador' : 'final';
  const idioma = idiomaDe(guion);
  const dir = join(rutas.trabajo, 'plantillas');
  mkdirSync(dir, { recursive: true });
  exigirCarpetaPropia(rutas.raiz, dir);
  const usados = new Set();
  let motor = null;
  try {
    for (const f of pendientes) {
      const clip = { id: f.id, plantilla: f.plantilla, duracion: f.total, textos: f.clip.textos };
      const nombre = `${f.id}-${clave({ v: VERSION_MOTOR, clip, marca: marca.huella, lienzo, fps: FPS, calidad, idioma })}.mp4`;
      const destino = join(dir, nombre);
      exigirNoEnlace(destino);
      if (!existsSync(destino)) {
        if (!motor) motor = await abrirMotor();
        await motor.renderizar({
          clip, marca: marca.marca, archivos: marca.archivos, ancho: lienzo.w, alto: lienzo.h, fps: FPS,
          destino, ffmpeg: ff.bin, calidad, idioma,
        });
      }
      usados.add(nombre);
      crudas.set(f.id, destino);
    }
  } finally {
    if (motor) await motor.cerrar();
  }
  podarClips(dir, usados);
  return crudas;
}

// Arma el video. opciones: nombre, subtitulos, escenario, ajuste, borrador.
// Devuelve { mp4, srt, montaje, total, medida, ... }.
export async function montar(ctx, opciones = {}) {
  const o = { nombre: 'tutorial', subtitulos: true, escenario: true, ajuste: true, borrador: false, ...opciones };
  const { ff, guion: g, rutas, edicion, W, H } = ctx;
  const conEscenario = o.escenario && g.escenario !== false;
  // Antes de escribir: las carpetas de trabajo y de salida tienen que ser del
  // proyecto. Un proyecto ajeno podría traerlas como enlaces a otro lado.
  // Un solo render a la vez: el editor y el agente pueden pedirlo juntos.
  mkdirSync(rutas.trabajo, { recursive: true });
  exigirCarpetaPropia(rutas.raiz, rutas.trabajo);
  const candado = join(rutas.trabajo, 'render.lock');
  exigirNoEnlace(candado);
  const soltar = tomarCandado(candado, { mensaje: 'ya hay un render en curso para este proyecto' });
  try {
    const clips = join(rutas.trabajo, 'clips');
    mkdirSync(clips, { recursive: true });
    mkdirSync(rutas.salida, { recursive: true });
    exigirCarpetaPropia(rutas.raiz, clips);
    exigirCarpetaPropia(rutas.raiz, rutas.salida);

    const m = calcularMontaje(ctx, o);
    // Con escenario el clip es intermedio (se vuelve a codificar al componer):
    // se guarda casi sin pérdida para que el texto de la interfaz no se ensucie.
    const crf = o.borrador ? '23' : (conEscenario ? '12' : '20');
    const preset = o.borrador ? 'ultrafast' : 'veryfast';
    const usados = new Set();
    const archivos = [];
    const reales = new Map();
    const crudas = await dibujarPlantillas(ctx, m, o);

    for (const [i, f] of m.clips.entries()) {
      const ajuste = f.plan ? filtroAjuste(f.plan, FPS) : null;
      let entradaVideo;
      let previo = ajuste ? ajuste + ',' : '';
      if (f.plantilla && conEscenario) {
        // Bajo una plantilla, la ventana sostiene el cuadro de la escena vecina:
        // así, al fundirse la plantilla, aparece la escena y no un doble de la plantilla.
        const vecino = cuadroVecino(m.clips, i);
        entradaVideo = vecino
          ? ['-ss', vecino.t.toFixed(3), ...entradaMp4(vecino.video)]
          : ['-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=${FPS}`];
        previo = 'trim=end_frame=1,loop=loop=-1:size=1,setpts=N/' + FPS + '/TB,';
        f.video = vecino ? vecino.video : null;
      } else {
        if (f.plantilla) f.video = crudas.get(f.id);
        entradaVideo = f.recortaVideo ? ['-ss', f.vi.toFixed(3), '-t', f.dv.toFixed(3), ...entradaMp4(f.video)] : entradaMp4(f.video);
      }
      const vf = `[0:v]${previo}scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${FPS}`
        + (f.congelar > 0.01 ? `,tpad=stop_mode=clone:stop_duration=${f.congelar.toFixed(3)}` : '')
        + ',format=yuv420p[v]';
      const nombre = `${f.id}-${clave({ v: 2, video: f.video ? huella(f.video) : null, entradaVideo, vf, total: f.total.toFixed(3), crf, preset })}.mp4`;
      const clip = join(clips, nombre);
      codificar(ff.bin, clip, [
        ...entradaVideo,
        '-filter_complex', vf, '-map', '[v]', '-an', '-t', f.total.toFixed(3),
        '-c:v', 'libx264', '-preset', preset, '-crf', crf,
      ]);
      usados.add(nombre);
      archivos.push(clip);
      reales.set(f.id, ctx.medir(clip).duracion);
    }
    // Las voces y los subtítulos se ubican con la duración real de cada clip.
    ubicar(m, edicion.reemplazos, reales);
    const voz = pistaDeVoz(ctx, m, clips, usados);
    podarClips(clips, usados);

    const mp4 = join(rutas.salida, o.nombre + '.mp4');
    const srtArchivo = join(rutas.salida, o.nombre + '.srt');
    exigirNoEnlace(mp4);
    exigirNoEnlace(srtArchivo);
    const conSubtitulos = o.subtitulos && m.subtitulos.length > 0;
    if (conSubtitulos) writeFileSync(srtArchivo, srt(m.subtitulos));
    const pistaSubtitulos = (indice) => (conSubtitulos
      ? { entrada: ['-i', srtArchivo], map: ['-map', `${indice}:s`], codec: ['-c:s', 'mov_text', '-metadata:s:s:0', 'language=' + (g.idioma_subtitulos || 'spa')] }
      : { entrada: [], map: [], codec: [] });

    let medida;
    if (conEscenario) {
      // Video: los clips por separado, compuestos sobre el escenario; las
      // plantillas, a pantalla completa encima. Audio: la pista de voz.
      const geo = geometria(W, H);
      const dirEscenario = join(rutas.trabajo, 'escenario');
      mkdirSync(dirEscenario, { recursive: true });
      exigirCarpetaPropia(rutas.raiz, dirEscenario);
      for (const f of ['fondo.png', 'marco.png', 'mascara.png', 'sello.txt']) exigirNoEnlace(join(dirEscenario, f));
      const laminas = await dibujarLaminas(dirEscenario, geo, textoBarra(g));
      const n = archivos.length;
      const conPlantilla = m.clips.map((f, i) => ({ f, i })).filter(({ f }) => f.plantilla);
      const superpuestos = conPlantilla.map(({ f, i }, k) => ({
        entrada: n + 3 + k,
        inicio: f.inicio,
        duracion: reales.get(f.id) ?? f.total,
        fundeEntrada: i > 0 && f.transicion === 'fundido',
        fundeSalida: i < m.clips.length - 1 && m.clips[i + 1].transicion === 'fundido',
      }));
      const k = superpuestos.length;
      let grafo = filtroEscenario({
        n, duraciones: m.clips.map((f) => f.total), total: m.total, geo, anchoClip: W, altoClip: H, fps: FPS,
        transiciones: m.clips.map((f) => f.transicion), superpuestos,
      });
      let salidaVideo = '[v]';
      if (o.borrador) {
        grafo += `;\n[v]scale=${BORRADOR.w}:${BORRADOR.h}:flags=bilinear[vb]`;
        salidaVideo = '[vb]';
      }
      const s = pistaSubtitulos(n + k + 4);
      ffmpeg(ff.bin, [
        ...archivos.flatMap(entradaMp4),
        '-i', laminas.fondo, '-i', laminas.marco, '-i', laminas.mascara,
        ...conPlantilla.flatMap(({ f }) => entradaMp4(crudas.get(f.id))),
        ...SOLO_ARCHIVOS, '-i', voz,
        ...s.entrada,
        '-filter_complex', grafo,
        '-map', salidaVideo, '-map', `${n + k + 3}:a`, ...s.map,
        '-t', m.total.toFixed(3),
        '-c:v', 'libx264', '-preset', o.borrador ? 'ultrafast' : 'fast', '-crf', o.borrador ? '28' : '18', ...COLOR_BT709,
        '-c:a', 'copy', ...s.codec,
        '-movflags', '+faststart',
        mp4,
      ]);
      medida = o.borrador ? `${BORRADOR.w}x${BORRADOR.h} con escenario (borrador)` : `${LIENZO.w}x${LIENZO.h} con escenario`;
    } else {
      const lista = join(rutas.trabajo, 'concat.txt');
      exigirNoEnlace(lista);
      writeFileSync(lista, archivos.map(lineaConcat).join('\n') + '\n');
      const s = pistaSubtitulos(2);
      ffmpeg(ff.bin, [
        ...SOLO_ARCHIVOS, '-f', 'concat', '-safe', '0', '-i', lista,
        ...SOLO_ARCHIVOS, '-i', voz,
        ...s.entrada,
        '-map', '0:v', '-map', '1:a', ...s.map,
        '-c:v', 'copy', '-c:a', 'copy', ...s.codec,
        '-movflags', '+faststart',
        mp4,
      ]);
      medida = `${W}x${H}` + (o.borrador ? ' (borrador)' : '');
    }

    const archivoLinea = join(rutas.trabajo, o.nombre + '.linea.json');
    exigirNoEnlace(archivoLinea);
    writeFileSync(archivoLinea, JSON.stringify({
      revision: edicion.revision,
      total: m.total,
      clips: m.clips.map((f) => ({ id: f.id, escena: f.escena, inicio: f.inicio, fin: f.fin })),
      voces: m.voces.filter((x) => x.existe).map((x) => ({ id: x.id, escena: x.escena, inicio: x.inicio, fin: x.fin })),
    }, null, 2));
    return {
      mp4, srt: conSubtitulos ? srtArchivo : null, nSubtitulos: m.subtitulos.length,
      montaje: m, total: m.total, medida, conEscenario, fundido: FUNDIDO,
    };
  } finally {
    soltar();
  }
}
