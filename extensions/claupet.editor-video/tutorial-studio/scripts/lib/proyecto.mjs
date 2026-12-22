// proyecto.mjs — lo que comparten el servidor MCP del editor y la página del
// editor: la vista del proyecto (escenas, pistas y línea de tiempo, con todo lo
// que la vista previa en vivo necesita), el estado de los videos armados, las
// palabras de la voz, la forma de onda, las miniaturas y el render en otro proceso.

import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escenasSinUsar, rutaEdicion } from './edicion.mjs';
import { idiomaDe } from './guion.mjs';
import { FUNDIDO, textoBarra } from './escenario.mjs';
import { abrirProyecto, calcularMontaje, entradaMp3, entradaMp4, huella } from './montaje.mjs';
import { exigirCarpetaPropia, exigirNoEnlace } from './seguro.mjs';
import { leerMarca } from './marca.mjs';
import { describirPlantillas } from '../../motion/catalogo.js';
import { palabras } from './subtitulos.mjs';

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), '..');
export const NOMBRE_VALIDO = /^[a-z0-9][a-z0-9_-]*$/i;
const PICOS_POR_SEGUNDO = 50;
export const MINIATURA = { w: 192, h: 108, maximo: 60 };

const redondear = (x) => (x == null ? x : Math.round(x * 1000) / 1000);

// ¿Existe salida/<nombre>.mp4 y se armó con la revisión actual de la edición?
export function estadoRender(rutas, nombre, revision) {
  const mp4 = join(rutas.salida, nombre + '.mp4');
  const linea = join(rutas.trabajo, nombre + '.linea.json');
  if (!existsSync(mp4)) return { existe: false };
  let rev = null;
  try { rev = JSON.parse(readFileSync(linea, 'utf8')).revision; } catch { /* sin línea */ }
  return { existe: true, ruta: mp4, revision: rev, al_dia: rev === revision, modificado: statSync(mp4).mtime.toISOString() };
}

// Todo lo que hace falta para mostrar, reproducir o razonar sobre el montaje.
// Con detalle: false (para el agente) se omite el plan de ajuste de cada clip.
export function vistaProyecto(raiz, { detalle = true } = {}) {
  const ctx = abrirProyecto(raiz);
  const { guion, rutas, edicion } = ctx;
  const m = calcularMontaje(ctx);
  const marca = leerMarca(rutas.raiz);
  const idioma = idiomaDe(guion);
  const escenas = guion.escenas.map((e) => {
    const video = join(rutas.video, e.id + '.mp4');
    const audio = join(rutas.audio, e.id + '.mp3');
    return {
      id: e.id,
      narracion: e.narracion,
      toma_s: existsSync(video) ? redondear(ctx.medir(video).duracion) : null,
      voz_s: existsSync(audio) ? redondear(ctx.medir(audio).duracion) : null,
    };
  });
  const clips = m.clips.map((f) => {
    const o = {
      ...f.clip,
      salida: redondear(f.clip.salida),
      inicio_en_video: redondear(f.inicio),
      fin_en_video: redondear(f.fin),
      toma: { entrada: redondear(f.vi), salida: redondear(f.vf), duracion: redondear(f.dv) },
      congelado_s: redondear(f.congelar),
      voces: f.voces,
    };
    if (f.plantilla) {
      // Una plantilla no tiene toma: su largo es "duracion" (o el de su voz).
      for (const k of ['escena', 'entrada', 'salida', 'ajuste', 'toma']) delete o[k];
    }
    if (f.plan && f.plan.velocidad > 1.001) o.aceleracion = redondear(f.plan.velocidad);
    if (detalle) {
      o.ajustado_s = redondear(f.dvAjustado);
      o.plan = f.plan && f.plan.tramos.length ? f.plan.tramos.map((t) => ({ a: redondear(t.a), b: redondear(t.b), k: Math.round(t.k * 1e6) / 1e6 })) : null;
    }
    return o;
  });
  const voces = m.voces.map((x) => ({
    ...x.voz,
    salida: redondear(x.voz.salida),
    tiene_audio: x.existe,
    inicio_en_video: redondear(x.inicio),
    fin_en_video: redondear(x.fin),
    tramo: { entrada: redondear(x.ai), salida: redondear(x.af), duracion: redondear(x.da) },
  }));
  return {
    proyecto: rutas.raiz,
    titulo: guion.titulo || '',
    archivo: existsSync(rutaEdicion(rutas)) ? 'edicion.json' : 'sin edicion.json (edición de siempre; se crea con el primer cambio)',
    revision: edicion.revision,
    total_s: redondear(m.total),
    escenario: { activo: guion.escenario !== false, barra: textoBarra(guion), fundido_s: FUNDIDO },
    reemplazos: edicion.reemplazos,
    escenas,
    clips,
    voces,
    subtitulos: m.subtitulos.map((s) => ({ voz: s.voz, ini: redondear(s.ini), fin: redondear(s.fin), texto: s.texto, a_mano: !!s.aMano })),
    avisos: m.avisos,
    escenas_sin_usar: escenasSinUsar(edicion, guion),
    plantillas: describirPlantillas(idioma),
    marca: {
      archivo: marca.existe ? 'marca.json' : 'sin marca.json (marca por defecto; se crea con brand_settings o desde el editor)',
      ...marca.marca,
      logo: marca.cruda.logo ?? null,
      fuente: marca.cruda.fuente ?? null,
      errores: marca.errores,
      huella: marca.huella,
    },
    render: {
      final: estadoRender(rutas, 'tutorial', edicion.revision),
      borrador: estadoRender(rutas, 'borrador', edicion.revision),
    },
  };
}

// Palabras de la voz de una escena: [{ texto, ini, fin }] en s del audio.
export function palabrasDeEscena(rutas, escena) {
  const archivo = join(rutas.audio, escena + '.json');
  if (!existsSync(archivo)) throw new Error(`la escena ${escena} no tiene voz con tiempos (audio/${escena}.json)`);
  const datos = JSON.parse(readFileSync(archivo, 'utf8'));
  if (!datos.alignment) throw new Error(`audio/${escena}.json no trae "alignment"`);
  return palabras(datos.alignment);
}

function carpetaDeTrabajo(rutas, nombre) {
  const dir = join(rutas.trabajo, nombre);
  mkdirSync(dir, { recursive: true });
  exigirCarpetaPropia(rutas.raiz, dir);
  return dir;
}

// Forma de onda de la voz de una escena: { duracion, porSegundo, picos } con
// picos de 0 a 1. Se guarda en .trabajo/ondas/ mientras el audio no cambie.
export function ondaDeEscena(ctx, escena) {
  const audio = join(ctx.rutas.audio, escena + '.mp3');
  if (!existsSync(audio)) throw new Error(`la escena ${escena} no tiene voz`);
  const dir = carpetaDeTrabajo(ctx.rutas, 'ondas');
  const archivo = join(dir, escena + '.json');
  const h = huella(audio);
  if (existsSync(archivo)) {
    try {
      const c = JSON.parse(readFileSync(archivo, 'utf8'));
      if (c.huella === h) return c.onda;
    } catch { /* se vuelve a medir */ }
  }
  const muestras = 8000;
  const r = spawnSync(ctx.ff.bin, ['-hide_banner', '-loglevel', 'error', ...entradaMp3(audio), '-ac', '1', '-ar', String(muestras), '-f', 's16le', '-'], { maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('no se pudo leer la voz de ' + escena);
  const datos = new Int16Array(r.stdout.buffer, r.stdout.byteOffset, Math.floor(r.stdout.length / 2));
  const cada = muestras / PICOS_POR_SEGUNDO;
  const picos = [];
  let mayor = 1;
  for (let i = 0; i < datos.length; i += cada) {
    let p = 0;
    for (let j = i; j < Math.min(i + cada, datos.length); j++) p = Math.max(p, Math.abs(datos[j]));
    picos.push(p);
    mayor = Math.max(mayor, p);
  }
  const onda = { duracion: datos.length / muestras, porSegundo: PICOS_POR_SEGUNDO, picos: picos.map((p) => Math.round((p / mayor) * 100) / 100) };
  exigirNoEnlace(archivo);
  writeFileSync(archivo, JSON.stringify({ huella: h, onda }));
  return onda;
}

// Tira de miniaturas de la toma de una escena (un JPG con n cuadros en fila,
// uno cada `cada` segundos). Devuelve { archivo, n, cada, w, h }.
export function miniaturasDeEscena(ctx, escena) {
  const video = join(ctx.rutas.video, escena + '.mp4');
  if (!existsSync(video)) throw new Error(`la escena ${escena} no tiene toma`);
  const duracion = ctx.medir(video).duracion;
  const n = Math.max(1, Math.min(MINIATURA.maximo, Math.ceil(duracion)));
  const cada = duracion / n;
  const dir = carpetaDeTrabajo(ctx.rutas, 'miniaturas');
  const nombre = `${escena}-${createHash('sha1').update(huella(video) + `|${n}|${MINIATURA.w}`).digest('hex').slice(0, 10)}.jpg`;
  const archivo = join(dir, nombre);
  exigirNoEnlace(archivo);
  if (!existsSync(archivo)) {
    const r = spawnSync(ctx.ff.bin, ['-hide_banner', '-loglevel', 'error', '-y', ...entradaMp4(video),
      '-vf', `fps=1/${cada.toFixed(4)}:start_time=${(cada / 2).toFixed(3)},scale=${MINIATURA.w}:${MINIATURA.h}:force_original_aspect_ratio=decrease,pad=${MINIATURA.w}:${MINIATURA.h}:(ow-iw)/2:(oh-ih)/2,tile=${n}x1`,
      '-frames:v', '1', '-q:v', '5', archivo], { encoding: 'utf8' });
    if (r.status !== 0 || !existsSync(archivo)) throw new Error('no se pudieron sacar las miniaturas de ' + escena + ': ' + String(r.stderr || '').trim().slice(-300));
  }
  return { archivo, n, cada, w: MINIATURA.w, h: MINIATURA.h };
}

// Lanza ensamblar.mjs en otro proceso. Devuelve una promesa con
// { ok, codigo, texto }: la salida de consola completa.
export function lanzarRender(raiz, { borrador = true, nombre } = {}) {
  const args = [join(SCRIPTS, 'ensamblar.mjs'), '--proyecto', raiz];
  if (borrador) args.push('--borrador');
  if (nombre) args.push('--nombre', nombre);
  return new Promise((ok) => {
    const p = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let salida = '';
    p.stdout.on('data', (d) => { salida += d; });
    p.stderr.on('data', (d) => { salida += d; });
    p.on('error', (e) => ok({ ok: false, codigo: -1, texto: 'No se pudo lanzar ensamblar: ' + e.message }));
    p.on('close', (codigo) => ok({ ok: codigo === 0, codigo, texto: salida.trim() || `ensamblar terminó con código ${codigo}` }));
  });
}
