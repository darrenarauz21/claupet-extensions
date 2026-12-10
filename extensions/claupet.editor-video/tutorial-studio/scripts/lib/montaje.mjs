// montaje.mjs — arma el video a partir de la edición (lib/edicion.mjs).
// Lo usan ensamblar.mjs y las herramientas del editor.
//
// Por cada clip:
//   - toma el tramo [entrada, salida] de la toma video/<escena>.mp4 y el tramo
//     [voz.entrada, voz.salida] de su voz audio/<escena>.mp3;
//   - ajusta la toma a su voz acortando o alargando sus pausas (lib/ajuste.mjs);
//   - si la voz sigue siendo más larga, congela el último cuadro.
// Después compone todo sobre el escenario (lib/escenario.mjs) o lo concatena crudo.
//
// Los clips intermedios y las pausas medidas se guardan en .trabajo/ con una
// clave de lo que los produjo: cambiar un clip solo rehace ese clip.

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolverFfmpeg } from './entorno.mjs';
import { leerEdicion } from './edicion.mjs';
import { bloques, palabras, srt } from './subtitulos.mjs';
import { detectarPausas, filtroAjuste, planAjuste } from './ajuste.mjs';
import { COLOR_BT709, LIENZO, dibujarLaminas, filtroEscenario, geometria, textoBarra } from './escenario.mjs';
import { exigirCarpetaPropia, exigirNoEnlace, tieneControl, tomarCandado } from './seguro.mjs';

export const FPS = 30;
export const AVISO_CONGELADO = 1;   // s congelados a partir de los cuales se sugiere regrabar
const CLIP_MINIMO = 0.1;            // s: un clip más corto es un error de la edición
const CLIPS_GUARDADOS = 40;         // clips intermedios viejos que se conservan para deshacer rápido
const BORRADOR = { w: 1280, h: 720 };

export function ffmpeg(ff, args) {
  const r = spawnSync(ff, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('ffmpeg falló:\n' + String(r.stderr || r.error || '').trim().slice(-1500));
}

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

// Entradas de ffmpeg: solo archivos locales y con el formato fijado, para que
// una "toma" que en realidad es una lista m3u8 no haga leer otros archivos.
const SOLO_ARCHIVOS = ['-protocol_whitelist', 'file'];
export const entradaMp4 = (archivo) => [...SOLO_ARCHIVOS, '-f', 'mov', '-i', archivo];
const entradaMp3 = (archivo) => [...SOLO_ARCHIVOS, '-f', 'mp3', '-i', archivo];

// El demuxer concat lee comillas simples; en Windows acepta barras normales.
// Un salto de línea en la ruta agregaría líneas al archivo: se rechaza.
const lineaConcat = (archivo) => {
  if (tieneControl(archivo)) throw new Error('la ruta del proyecto tiene caracteres de control: muévelo a una carpeta con nombre normal');
  return `file '${archivo.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`;
};

const huella = (archivo) => {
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
  const usadas = [...new Set(p.edicion.clips.map((c) => c.escena))];
  const faltan = usadas.filter((id) => !existsSync(join(p.rutas.video, id + '.mp4')));
  if (faltan.length) throw new Error('faltan videos (corre grabar.mjs): ' + faltan.join(', '));

  // Todas las tomas se llevan al tamaño (par) de la primera para poder concatenar.
  const sondeos = new Map();
  const medir = (archivo) => {
    const k = archivo + '|' + huella(archivo);
    if (!sondeos.has(k)) sondeos.set(k, sondear(ff.bin, archivo));
    return sondeos.get(k);
  };
  const primero = medir(join(p.rutas.video, p.edicion.clips[0].escena + '.mp4'));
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

// Calcula qué se hará con un clip, sin codificar nada.
export function planClip(ctx, clip, { ajuste = true } = {}) {
  const video = join(ctx.rutas.video, clip.escena + '.mp4');
  const audio = join(ctx.rutas.audio, clip.escena + '.mp3');
  const alineacion = join(ctx.rutas.audio, clip.escena + '.json');
  const escena = ctx.guion.escenas.find((e) => e.id === clip.escena);

  const dvToma = ctx.medir(video).duracion;
  const vi = acotar(clip.entrada, 0, dvToma);
  const vf = acotar(clip.salida ?? dvToma, 0, dvToma);
  const dv = vf - vi;
  if (dv < CLIP_MINIMO) throw new Error(`el clip ${clip.id} queda vacío: entrada ${vi.toFixed(2)} s y salida ${vf.toFixed(2)} s de una toma de ${dvToma.toFixed(2)} s`);
  const recortaVideo = vi > 0.001 || vf < dvToma - 0.001;

  let conVoz = clip.voz !== false && existsSync(audio);
  let ai = 0;
  let af = 0;
  let daToma = 0;
  if (conVoz) {
    daToma = ctx.medir(audio).duracion;
    ai = acotar(clip.voz.entrada, 0, daToma);
    af = acotar(clip.voz.salida ?? daToma, 0, daToma);
    if (af - ai < CLIP_MINIMO) conVoz = false;
  }
  const da = conVoz ? af - ai : 0;
  const recortaVoz = conVoz && (ai > 0.001 || af < daToma - 0.001);
  const objetivo = conVoz ? clip.pausa_inicio + da + clip.pausa_final : 0;

  // Ajuste de la toma a su voz: solo si hay voz con la que medir.
  let plan = null;
  if (conVoz && ajuste && clip.ajuste) {
    const pausas = pausasDeToma(ctx, clip.escena, video, dvToma)
      .map(([a, b]) => [Math.max(a, vi) - vi, Math.min(b, vf) - vi])
      .filter(([a, b]) => b - a > 0.05);
    plan = planAjuste(dv, pausas, objetivo);
  }
  const dvAjustado = plan ? plan.salida : dv;
  const total = Math.max(dvAjustado, objetivo);

  return {
    clip, video, audio, alineacion,
    narrada: !!(escena && escena.narracion.trim() !== ''),
    vozApagada: clip.voz === false,
    conVoz, dv, da, vi, vf, ai, af, recortaVideo, recortaVoz, objetivo, plan, dvAjustado, total,
    congelar: Math.max(0, total - dvAjustado),
  };
}

// Subtítulos de un clip, en segundos del video final (inicio = dónde empieza el clip).
function subtitulosDeClip(p, inicio, duracion, reemplazos) {
  const c = p.clip;
  if (c.subtitulos) {
    return c.subtitulos
      .filter((s) => s.ini < duracion && s.texto.trim())
      .map((s) => ({ texto: s.texto.trim(), ini: inicio + s.ini, fin: inicio + Math.min(s.fin, duracion) }));
  }
  if (!p.conVoz || !existsSync(p.alineacion)) return [];
  const datos = JSON.parse(readFileSync(p.alineacion, 'utf8'));
  if (!datos.alignment) return [];
  // Una palabra que cruza el corte de la voz va al clip donde cae su mitad.
  const lista = palabras(datos.alignment)
    .filter((w) => { const m = (w.ini + w.fin) / 2; return m >= p.ai && m < p.af; })
    .map((w) => ({ ...w, ini: Math.max(0, w.ini - p.ai), fin: Math.min(p.af, w.fin) - p.ai }));
  return bloques(lista, inicio + c.pausa_inicio).map((b) => ({ ...b, texto: aplicarReemplazos(b.texto, reemplazos) }));
}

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

// Línea de tiempo estimada (sin codificar): dónde empieza y termina cada clip.
export function estimarLinea(ctx, opciones = {}) {
  let inicio = 0;
  return ctx.edicion.clips.map((c) => {
    const p = planClip(ctx, c, opciones);
    const fila = { id: c.id, escena: c.escena, inicio, fin: inicio + p.total, duracion: p.total, voz: p.conVoz ? p.da : 0, congelado: p.congelar };
    inicio += p.total;
    return fila;
  });
}

function podarClips(dir, usados) {
  const viejos = readdirSync(dir)
    .filter((f) => f.endsWith('.mp4') && !usados.has(f))
    .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
    .slice(CLIPS_GUARDADOS);
  for (const { f } of viejos) { try { unlinkSync(join(dir, f)); } catch { /* en uso */ } }
}

// Arma el video. opciones: nombre, subtitulos, escenario, ajuste, borrador.
// Devuelve { mp4, srt, filas, linea, total, medida }.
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

    // Con escenario el clip es intermedio (se vuelve a codificar al componer):
    // se guarda casi sin pérdida para que el texto de la interfaz no se ensucie.
    const crf = o.borrador ? '23' : (conEscenario ? '12' : '20');
    const preset = o.borrador ? 'ultrafast' : 'veryfast';

    const filas = [];
    const subtitulos = [];
    const duraciones = [];
    const archivos = [];
    const usados = new Set();
    let inicio = 0;

    for (const c of edicion.clips) {
      const p = planClip(ctx, c, o);
      const ajuste = p.plan ? filtroAjuste(p.plan, FPS) : null;
      const vf = `[0:v]${ajuste ? ajuste + ',' : ''}scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${FPS}`
        + (p.congelar > 0.01 ? `,tpad=stop_mode=clone:stop_duration=${p.congelar.toFixed(3)}` : '')
        + ',format=yuv420p[v]';
      const retraso = Math.round(c.pausa_inicio * 1000);
      const af = p.conVoz
        ? `[1:a]aresample=48000,aformat=channel_layouts=stereo,adelay=${retraso}|${retraso},apad,atrim=0:${p.total.toFixed(3)}[a]`
        : `[1:a]atrim=0:${p.total.toFixed(3)}[a]`;
      const entradaVideo = p.recortaVideo ? ['-ss', p.vi.toFixed(3), '-t', p.dv.toFixed(3), ...entradaMp4(p.video)] : entradaMp4(p.video);
      const entradaAudio = !p.conVoz ? ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']
        : p.recortaVoz ? ['-ss', p.ai.toFixed(3), '-t', p.da.toFixed(3), ...entradaMp3(p.audio)] : entradaMp3(p.audio);

      const nombre = `${c.id}-${clave({
        v: 1, video: huella(p.video), audio: p.conVoz ? huella(p.audio) : null,
        entradaVideo, entradaAudio, vf, af, total: p.total.toFixed(3), crf, preset,
      })}.mp4`;
      const clip = join(clips, nombre);
      exigirNoEnlace(clip);
      if (!existsSync(clip)) {
        const tmp = clip.replace(/\.mp4$/, '.tmp.mp4');
        exigirNoEnlace(tmp);
        ffmpeg(ff.bin, [
          ...entradaVideo, ...entradaAudio,
          '-filter_complex', `${vf};${af}`,
          '-map', '[v]', '-map', '[a]', '-t', p.total.toFixed(3),
          '-c:v', 'libx264', '-preset', preset, '-crf', crf,
          '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
          tmp,
        ]);
        renameSync(tmp, clip);
      }
      usados.add(nombre);
      archivos.push(clip);
      const real = ctx.medir(clip).duracion;

      subtitulos.push(...subtitulosDeClip(p, inicio, real, edicion.reemplazos));
      filas.push({ ...p, id: c.id, escena: c.escena, real, inicio });
      duraciones.push(real);
      inicio += real;
    }
    podarClips(clips, usados);

    const lista = join(rutas.trabajo, 'concat.txt');
    exigirNoEnlace(lista);
    writeFileSync(lista, archivos.map(lineaConcat).join('\n') + '\n');

    const mp4 = join(rutas.salida, o.nombre + '.mp4');
    const srtArchivo = join(rutas.salida, o.nombre + '.srt');
    const conSubtitulos = o.subtitulos && subtitulos.length > 0;
    exigirNoEnlace(mp4);
    exigirNoEnlace(srtArchivo);
    if (conSubtitulos) writeFileSync(srtArchivo, srt(subtitulos));
    const pistaSubtitulos = (indice) => (conSubtitulos
      ? { entrada: ['-i', srtArchivo], map: ['-map', `${indice}:s`], codec: ['-c:s', 'mov_text', '-metadata:s:s:0', 'language=' + (g.idioma_subtitulos || 'spa')] }
      : { entrada: [], map: [], codec: [] });

    let medida;
    if (conEscenario) {
      // Video: los clips por separado, compuestos sobre el escenario.
      // Audio: los mismos clips por el demuxer concat, sin recodificar.
      const geo = geometria(W, H);
      const dirEscenario = join(rutas.trabajo, 'escenario');
      mkdirSync(dirEscenario, { recursive: true });
      exigirCarpetaPropia(rutas.raiz, dirEscenario);
      for (const f of ['fondo.png', 'marco.png', 'mascara.png', 'sello.txt']) exigirNoEnlace(join(dirEscenario, f));
      const laminas = await dibujarLaminas(dirEscenario, geo, textoBarra(g));
      const n = archivos.length;
      let grafo = filtroEscenario({
        n, duraciones, total: inicio, geo, anchoClip: W, altoClip: H, fps: FPS,
        transiciones: edicion.clips.map((c) => c.transicion),
      });
      let salidaVideo = '[v]';
      if (o.borrador) {
        grafo += `;\n[v]scale=${BORRADOR.w}:${BORRADOR.h}:flags=bilinear[vb]`;
        salidaVideo = '[vb]';
      }
      const s = pistaSubtitulos(n + 4);
      ffmpeg(ff.bin, [
        ...archivos.flatMap(entradaMp4),
        '-i', laminas.fondo, '-i', laminas.marco, '-i', laminas.mascara,
        ...SOLO_ARCHIVOS, '-f', 'concat', '-safe', '0', '-i', lista,
        ...s.entrada,
        '-filter_complex', grafo,
        '-map', salidaVideo, '-map', `${n + 3}:a`, ...s.map,
        '-t', inicio.toFixed(3),
        '-c:v', 'libx264', '-preset', o.borrador ? 'ultrafast' : 'fast', '-crf', o.borrador ? '28' : '18', ...COLOR_BT709,
        '-c:a', 'copy', ...s.codec,
        '-movflags', '+faststart',
        mp4,
      ]);
      medida = o.borrador ? `${BORRADOR.w}x${BORRADOR.h} con escenario (borrador)` : `${LIENZO.w}x${LIENZO.h} con escenario`;
    } else {
      const s = pistaSubtitulos(1);
      ffmpeg(ff.bin, [
        ...SOLO_ARCHIVOS, '-f', 'concat', '-safe', '0', '-i', lista,
        ...s.entrada,
        '-map', '0:v', '-map', '0:a', ...s.map,
        '-c:v', 'copy', '-c:a', 'copy', ...s.codec,
        '-movflags', '+faststart',
        mp4,
      ]);
      medida = `${W}x${H}` + (o.borrador ? ' (borrador)' : '');
    }

    const linea = filas.map((f) => ({ id: f.id, escena: f.escena, inicio: f.inicio, fin: f.inicio + f.real, duracion: f.real }));
    const archivoLinea = join(rutas.trabajo, o.nombre + '.linea.json');
    exigirNoEnlace(archivoLinea);
    writeFileSync(archivoLinea, JSON.stringify({ revision: edicion.revision, total: inicio, clips: linea }, null, 2));
    return {
      mp4, srt: conSubtitulos ? srtArchivo : null, nSubtitulos: subtitulos.length,
      filas, linea, total: inicio, medida, conEscenario,
    };
  } finally {
    soltar();
  }
}
