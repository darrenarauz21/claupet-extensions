// film.mjs — el modo film de producto: una pieza de motion hecha solo de
// plantillas (motion/), con música y voces opcionales, sin grabar pantalla.
//
// Un film es una carpeta con film.json (formato en skills/film/referencia.md),
// marca.json (la misma marca que usan los tutoriales) y los audios que nombre.
// Cada escena se dibuja con el motor de plantillas y se une a la siguiente con
// corte o fundido; el fundido no corre la línea de tiempo: la escena que se va
// se dibuja un poco más larga y sigue en movimiento mientras entra la otra.
// La música baja sola cuando hablan las voces.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { extname, isAbsolute, join, resolve } from 'node:path';
import { DURACION_MAXIMA, IDS_PLANTILLAS, VERSION_MOTOR, erroresDuracion, erroresTextos, plantillaPorId } from '../../motion/catalogo.js';
import { resolverFfmpeg } from './entorno.mjs';
import { exigirMarca } from './marca.mjs';
import { abrirMotor } from './motion.mjs';
import { COLOR_BT709 } from './escenario.mjs';
import { ffmpeg, sondear } from './montaje.mjs';
import { archivoDelProyecto, exigirCarpetaPropia, exigirNoEnlace, tieneControl, tomarCandado } from './seguro.mjs';

export const TAMANOS = { '1080p': { w: 1920, h: 1080 }, '4k': { w: 3840, h: 2160 } };
export const FPS_VALIDOS = [24, 25, 30, 60];
export const FUNDIDO_FILM = 0.5;
const BORRADOR = { w: 1280, h: 720 };
const TIPOS_AUDIO = ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.flac'];
const MAX_ESCENAS = 40;
const MAX_FILM_JSON = 1024 * 1024;
const ID_VALIDO = /^[a-z0-9][a-z0-9_-]*$/i;
const SOLO_ARCHIVOS = ['-protocol_whitelist', 'file'];
const esNumero = (x) => typeof x === 'number' && Number.isFinite(x);
const redondear = (x) => Math.round(x * 1000) / 1000;

export const rutasFilm = (raiz) => {
  const r = resolve(raiz);
  return { raiz: r, film: join(r, 'film.json'), trabajo: join(r, '.trabajo'), salida: join(r, 'salida'), revision: join(r, 'revision') };
};

function rutaDeAudio(raiz, valor, donde, errores) {
  if (typeof valor !== 'string' || !valor.trim() || tieneControl(valor) || isAbsolute(valor)) {
    errores.push(`${donde} debe ser una ruta relativa a la carpeta del film`);
    return null;
  }
  const archivo = resolve(raiz, valor);
  if (!TIPOS_AUDIO.includes(extname(archivo).toLowerCase())) { errores.push(`${donde} debe ser ${TIPOS_AUDIO.join(', ')}`); return null; }
  if (!archivoDelProyecto(raiz, archivo)) { errores.push(`${donde}: ${valor} no es un archivo dentro de la carpeta del film`); return null; }
  return archivo;
}

const volumen = (v, donde, errores) => {
  if (v === undefined) return 1;
  if (!esNumero(v) || v < 0 || v > 2) { errores.push(`${donde} debe estar entre 0 y 2`); return 1; }
  return v;
};

// Valida y completa un film.json ya leído. Lanza un Error con la lista de problemas.
export function normalizarFilm(crudo, raiz) {
  const errores = [];
  if (!crudo || typeof crudo !== 'object' || Array.isArray(crudo)) throw new Error('film.json debe ser un objeto');
  const tamano = crudo.tamano ?? '1080p';
  if (!TAMANOS[tamano]) errores.push(`"tamano" debe ser ${Object.keys(TAMANOS).join(' o ')}`);
  const fps = crudo.fps ?? 30;
  if (!FPS_VALIDOS.includes(fps)) errores.push(`"fps" debe ser ${FPS_VALIDOS.join(', ')}`);
  const idioma = crudo.idioma ?? 'es';
  if (!['es', 'en'].includes(idioma)) errores.push('"idioma" debe ser "es" o "en"');
  if (crudo.titulo !== undefined && typeof crudo.titulo !== 'string') errores.push('"titulo" debe ser texto');

  const escenas = [];
  if (!Array.isArray(crudo.escenas) || !crudo.escenas.length) errores.push('"escenas" debe ser una lista con al menos una escena');
  else if (crudo.escenas.length > MAX_ESCENAS) errores.push(`"escenas" admite hasta ${MAX_ESCENAS}`);
  const ids = new Set();
  for (const [i, e] of (Array.isArray(crudo.escenas) ? crudo.escenas : []).entries()) {
    const donde = `escenas[${i}]`;
    if (!e || typeof e !== 'object') { errores.push(`${donde} debe ser un objeto`); continue; }
    if (typeof e.id !== 'string' || !ID_VALIDO.test(e.id)) errores.push(`${donde}.id debe ser texto simple (letras, números, - y _)`);
    else if (ids.has(e.id)) errores.push(`${donde}.id "${e.id}" está repetido`);
    else ids.add(e.id);
    if (!plantillaPorId(e.plantilla)) { errores.push(`${donde}.plantilla "${e.plantilla}" no existe (hay: ${IDS_PLANTILLAS.join(', ')})`); continue; }
    if (e.duracion !== undefined) errores.push(...erroresDuracion(e.plantilla, e.duracion, `${donde}.duracion`));
    errores.push(...erroresTextos(e.plantilla, e.textos, `${donde}.textos`));
    if (e.transicion !== undefined && !['fundido', 'corte'].includes(e.transicion)) errores.push(`${donde}.transicion debe ser "fundido" o "corte"`);
    escenas.push({
      id: e.id, plantilla: e.plantilla,
      duracion: e.duracion ?? plantillaPorId(e.plantilla).duracion.base,
      textos: e.textos || {},
      transicion: e.transicion || 'fundido',
    });
  }

  const audio = { musica: null, volumen: 1, voces: [], efectos: [], atenuar: true };
  if (crudo.audio !== undefined) {
    const a = crudo.audio;
    if (!a || typeof a !== 'object' || Array.isArray(a)) errores.push('"audio" debe ser un objeto');
    else {
      if (a.musica !== undefined && a.musica !== null) audio.musica = rutaDeAudio(raiz, a.musica, 'audio.musica', errores);
      audio.volumen = volumen(a.volumen, 'audio.volumen', errores);
      if (a.atenuar !== undefined && typeof a.atenuar !== 'boolean') errores.push('audio.atenuar debe ser true o false');
      audio.atenuar = a.atenuar !== false;
      if (a.voces !== undefined && !Array.isArray(a.voces)) errores.push('audio.voces debe ser una lista de { "archivo", "en" }');
      for (const [j, v] of (Array.isArray(a.voces) ? a.voces : []).entries()) {
        const donde = `audio.voces[${j}]`;
        if (!v || typeof v !== 'object') { errores.push(`${donde} debe ser un objeto`); continue; }
        const archivo = rutaDeAudio(raiz, v.archivo, `${donde}.archivo`, errores);
        if (!esNumero(v.en) || v.en < 0 || v.en > DURACION_MAXIMA * MAX_ESCENAS) errores.push(`${donde}.en debe ser el segundo del film en que empieza`);
        audio.voces.push({ archivo, en: v.en, volumen: volumen(v.volumen, `${donde}.volumen`, errores) });
      }
      // Efectos: suenan en su segundo y no bajan la música.
      if (a.efectos !== undefined && !Array.isArray(a.efectos)) errores.push('audio.efectos debe ser una lista de { "archivo", "en" }');
      for (const [j, v] of (Array.isArray(a.efectos) ? a.efectos : []).entries()) {
        const donde = `audio.efectos[${j}]`;
        if (!v || typeof v !== 'object') { errores.push(`${donde} debe ser un objeto`); continue; }
        const archivo = rutaDeAudio(raiz, v.archivo, `${donde}.archivo`, errores);
        if (!esNumero(v.en) || v.en < 0 || v.en > DURACION_MAXIMA * MAX_ESCENAS) errores.push(`${donde}.en debe ser el segundo del film en que suena`);
        audio.efectos.push({ archivo, en: v.en, volumen: volumen(v.volumen, `${donde}.volumen`, errores) });
      }
    }
  }
  if (errores.length) throw new Error('film.json tiene errores:\n  - ' + errores.join('\n  - '));

  let t = 0;
  const linea = escenas.map((e) => {
    const x = { ...e, inicio: redondear(t), fin: redondear(t + e.duracion) };
    t += e.duracion;
    return x;
  });
  return { titulo: crudo.titulo || '', tamano, fps, idioma, escenas: linea, audio, total: redondear(t) };
}

export function leerFilm(raiz) {
  const rutas = rutasFilm(raiz);
  if (!existsSync(rutas.film)) throw new Error('No existe ' + rutas.film);
  if (statSync(rutas.film).size > MAX_FILM_JSON) throw new Error('film.json pesa más de 1 MB');
  let crudo;
  try { crudo = JSON.parse(readFileSync(rutas.film, 'utf8')); }
  catch (e) { throw new Error('film.json no es JSON válido: ' + e.message); }
  return { rutas, film: normalizarFilm(crudo, rutas.raiz) };
}

// Un film de ejemplo, con las cinco plantillas, para empezar.
export function filmDeEjemplo(titulo = 'Mi producto') {
  return {
    titulo,
    tamano: '1080p',
    fps: 30,
    idioma: 'es',
    escenas: [
      { id: 'abre', plantilla: 'apertura', duracion: 5, textos: { titulo: titulo.slice(0, 60), subtitulo: 'Lo nuevo, en un minuto', frase: 'Pregunta lo que quieras' } },
      { id: 'todo', plantilla: 'rejilla', duracion: 5, textos: { titulo: 'Todo en un solo lugar', subtitulo: 'Clientes, pedidos y reportes' } },
      { id: 'parte-2', plantilla: 'cortina', duracion: 3.4, textos: { etiqueta: 'Novedad', titulo: 'Tu asistente, siempre a mano' }, transicion: 'corte' },
      { id: 'pregunta', plantilla: 'aurora', duracion: 6, textos: { titulo: '¿Qué falta por cobrar?', subtitulo: 'Pregúntalo como lo dirías' } },
      { id: 'cierre', plantilla: 'cierre', duracion: 4.8, textos: { titulo: titulo.slice(0, 40), llamada: 'tusitio.com' } },
    ],
  };
}

// La línea de tiempo en texto, para la consola y el agente.
export function tablaFilm(film) {
  const filas = film.escenas.map((e) => `${e.id.padEnd(16)}${e.plantilla.padEnd(10)}${e.inicio.toFixed(2).padStart(7)} s → ${e.fin.toFixed(2).padStart(7)} s  ${e.transicion}`);
  const voces = [
    ...film.audio.voces.map((v, i) => `voz ${i + 1}: ${v.en.toFixed(2)} s`),
    ...film.audio.efectos.map((v, i) => `efecto ${i + 1}: ${v.en.toFixed(2)} s`),
  ];
  return [`${film.titulo || 'Film'} · ${film.total.toFixed(2)} s · ${film.tamano} ${film.fps} fps`, ...filas, ...voces,
    film.audio.musica ? `música${film.audio.atenuar ? ' (baja bajo las voces)' : ''}` : 'sin música'].join('\n');
}

const clave = (obj) => createHash('sha1').update(JSON.stringify(obj)).digest('hex').slice(0, 12);
const huella = (archivo) => { const s = statSync(archivo); return `${s.size}:${Math.round(s.mtimeMs)}`; };

function podar(dir, usados) {
  for (const f of readdirSync(dir)) {
    if (f.endsWith('.mp4') && !usados.has(f)) { try { unlinkSync(join(dir, f)); } catch { /* en uso */ } }
  }
}

// Cuadros sueltos del film en los segundos `tiempos`. Devuelve [{ t, escena, png }].
export async function cuadrosFilm(raiz, tiempos, { ancho = 960 } = {}) {
  const { rutas, film } = leerFilm(raiz);
  const marca = exigirMarca(rutas.raiz);
  const motor = await abrirMotor();
  try {
    const salida = [];
    for (const t of tiempos) {
      const e = film.escenas.find((x) => t >= x.inicio && t < x.fin) || film.escenas[film.escenas.length - 1];
      const [png] = await motor.cuadros({
        clip: { id: e.id, plantilla: e.plantilla, duracion: e.duracion, textos: e.textos },
        marca: marca.marca, archivos: marca.archivos, ancho, alto: Math.round(ancho * 9 / 16),
        tiempos: [Math.min(e.duracion, Math.max(0, t - e.inicio))], idioma: film.idioma,
      });
      salida.push({ t, escena: e.id, png });
    }
    return salida;
  } finally {
    await motor.cerrar();
  }
}

// Arma salida/<nombre>.mp4. Con `borrador`, en 1280x720 y rápido.
// `avance(texto)` recibe una línea por paso. Devuelve { mp4, total, tamano }.
export async function renderFilm(raiz, { borrador = false, nombre, avance = () => {} } = {}) {
  const { rutas, film } = leerFilm(raiz);
  const ff = resolverFfmpeg();
  if (!ff) throw new Error('no hay ffmpeg usable: corre primero preparar.mjs');
  const marca = exigirMarca(rutas.raiz);
  const lienzo = borrador ? BORRADOR : TAMANOS[film.tamano];
  const fps = borrador ? 30 : film.fps;
  const calidad = borrador ? 'borrador' : 'final';
  const salidaNombre = nombre || (borrador ? 'film-borrador' : 'film');

  for (const dir of [rutas.trabajo, rutas.salida]) { mkdirSync(dir, { recursive: true }); exigirCarpetaPropia(rutas.raiz, dir); }
  const dir = join(rutas.trabajo, 'film');
  mkdirSync(dir, { recursive: true });
  exigirCarpetaPropia(rutas.raiz, dir);
  const candado = join(rutas.trabajo, 'film.lock');
  exigirNoEnlace(candado);
  const soltar = tomarCandado(candado, { mensaje: 'ya hay un render de este film en curso' });
  try {
    // 1. Cada escena, dibujada un fundido más larga si la siguiente entra fundiéndose.
    const usados = new Set();
    const partes = [];
    let motor = null;
    try {
      for (const [i, e] of film.escenas.entries()) {
        const sig = film.escenas[i + 1];
        const cola = sig && sig.transicion === 'fundido' ? FUNDIDO_FILM : 0;
        const clip = { id: e.id, plantilla: e.plantilla, duracion: e.duracion + cola, textos: e.textos };
        const archivo = `${e.id}-${clave({ v: VERSION_MOTOR, clip, marca: marca.huella, lienzo, fps, calidad, idioma: film.idioma })}.mp4`;
        const destino = join(dir, archivo);
        exigirNoEnlace(destino);
        if (!existsSync(destino)) {
          avance(`dibujando ${e.id} (${e.plantilla}, ${clip.duracion.toFixed(1)} s)`);
          if (!motor) motor = await abrirMotor();
          await motor.renderizar({ clip, marca: marca.marca, archivos: marca.archivos, ancho: lienzo.w, alto: lienzo.h, fps, destino, ffmpeg: ff.bin, calidad, idioma: film.idioma });
        }
        usados.add(archivo);
        partes.push({ archivo: destino, escena: e });
      }
    } finally {
      if (motor) await motor.cerrar();
    }
    podar(dir, usados);

    // 2. Video: cortes y fundidos sin correr la línea de tiempo.
    const f = [];
    // Todo en la misma base de tiempo (1/fps): concat y xfade no mezclan bases.
    const base = `settb=1/${fps}`;
    partes.forEach((p, i) => f.push(`[${i}:v]setpts=PTS-STARTPTS,fps=${fps},${base},format=yuv420p[e${i}]`));
    let previo = 'e0';
    let acumulado = partes[0].escena.duracion;
    for (let i = 1; i < partes.length; i++) {
      const e = partes[i].escena;
      const etiqueta = `x${i}`;
      if (e.transicion === 'fundido') {
        f.push(`[${previo}]trim=end=${(acumulado + FUNDIDO_FILM).toFixed(3)},${base}[p${i}];[p${i}][e${i}]xfade=transition=fade:duration=${FUNDIDO_FILM}:offset=${acumulado.toFixed(3)}[${etiqueta}]`);
      } else {
        f.push(`[${previo}]trim=end=${acumulado.toFixed(3)},setpts=PTS-STARTPTS,${base}[p${i}];[p${i}][e${i}]concat=n=2:v=1:a=0[${etiqueta}]`);
      }
      previo = etiqueta;
      acumulado += e.duracion;
    }
    f.push(`[${previo}]trim=end=${film.total.toFixed(3)},setpts=PTS-STARTPTS,format=yuv420p[v]`);

    // 3. Audio: música (que baja bajo las voces) y voces en su segundo.
    const entradas = partes.flatMap((p) => [...SOLO_ARCHIVOS, '-f', 'mov', '-i', p.archivo]);
    let n = partes.length;
    const total = film.total.toFixed(3);
    const voces = film.audio.voces;
    const etiquetasVoz = [];
    for (const v of voces) {
      entradas.push(...SOLO_ARCHIVOS, '-i', v.archivo);
      const ms = Math.round(v.en * 1000);
      f.push(`[${n}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${v.volumen},adelay=${ms}|${ms}[v${n}]`);
      etiquetasVoz.push(`[v${n}]`);
      n++;
    }
    const etiquetasEfecto = [];
    for (const v of film.audio.efectos) {
      entradas.push(...SOLO_ARCHIVOS, '-i', v.archivo);
      const ms = Math.round(v.en * 1000);
      f.push(`[${n}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,volume=${v.volumen},adelay=${ms}|${ms}[f${n}]`);
      etiquetasEfecto.push(`[f${n}]`);
      n++;
    }
    // Música y voces (la música baja bajo las voces) → [am]; luego los efectos encima → [a].
    let hayMezcla = true;
    if (etiquetasVoz.length) f.push(`${etiquetasVoz.join('')}amix=inputs=${etiquetasVoz.length}:normalize=0:dropout_transition=0,apad,atrim=0:${total}[voces]`);
    if (film.audio.musica) {
      entradas.push(...SOLO_ARCHIVOS, '-stream_loop', '-1', '-i', film.audio.musica);
      const finMusica = Math.max(0, film.total - 1.5).toFixed(3);
      f.push(`[${n}:a]aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,atrim=0:${total},volume=${film.audio.volumen},afade=t=out:st=${finMusica}:d=1.5[musica]`);
      n++;
      if (etiquetasVoz.length && film.audio.atenuar) {
        f.push('[voces]asplit=2[vlado][vmezcla]');
        f.push('[musica][vlado]sidechaincompress=threshold=0.04:ratio=8:attack=30:release=450[bajada]');
        f.push('[bajada][vmezcla]amix=inputs=2:normalize=0:dropout_transition=0[am]');
      } else if (etiquetasVoz.length) f.push('[musica][voces]amix=inputs=2:normalize=0:dropout_transition=0[am]');
      else f.push('[musica]anull[am]');
    } else if (etiquetasVoz.length) f.push('[voces]anull[am]');
    else hayMezcla = false;
    if (etiquetasEfecto.length) {
      f.push(`${hayMezcla ? '[am]' : ''}${etiquetasEfecto.join('')}amix=inputs=${etiquetasEfecto.length + (hayMezcla ? 1 : 0)}:normalize=0:dropout_transition=0,apad,atrim=0:${total}[am2]`);
      f.push('[am2]alimiter=limit=0.95[a]');
    } else if (hayMezcla) f.push('[am]alimiter=limit=0.95[a]');
    const mezcla = hayMezcla || etiquetasEfecto.length ? '[a]' : null;

    const mp4 = join(rutas.salida, salidaNombre + '.mp4');
    exigirNoEnlace(mp4);
    const tmp = mp4.replace(/\.mp4$/, '.tmp.mp4');
    exigirNoEnlace(tmp);
    avance('uniendo escenas' + (mezcla ? ' y audio' : ''));
    ffmpeg(ff.bin, [
      ...entradas,
      '-filter_complex', f.join(';\n'),
      '-map', '[v]', ...(mezcla ? ['-map', mezcla, '-c:a', 'aac', '-b:a', '192k', '-ar', '48000'] : ['-an']),
      '-t', total,
      '-c:v', 'libx264', '-preset', borrador ? 'ultrafast' : 'medium', '-crf', borrador ? '26' : '16', '-pix_fmt', 'yuv420p', ...COLOR_BT709,
      '-movflags', '+faststart', tmp,
    ]);
    renameSync(tmp, mp4);
    const medida = sondear(ff.bin, mp4);
    const linea = join(rutas.trabajo, salidaNombre + '.linea.json');
    exigirNoEnlace(linea);
    writeFileSync(linea, JSON.stringify({ total: film.total, escenas: film.escenas.map(({ id, plantilla, inicio, fin }) => ({ id, plantilla, inicio, fin })) }, null, 2));
    return { mp4, total: medida.duracion, tamano: `${lienzo.w}x${lienzo.h}`, fps, huella: huella(mp4) };
  } finally {
    soltar();
  }
}
