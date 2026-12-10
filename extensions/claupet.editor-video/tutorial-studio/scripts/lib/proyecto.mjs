// proyecto.mjs — lo que comparten el servidor MCP del editor y la página del
// editor: la vista del proyecto (escenas, clips y línea de tiempo), el estado
// de los videos armados, las palabras de la voz y el render en otro proceso.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { escenasSinUsar, rutaEdicion } from './edicion.mjs';
import { abrirProyecto, estimarLinea } from './montaje.mjs';
import { palabras } from './subtitulos.mjs';

const SCRIPTS = join(dirname(fileURLToPath(import.meta.url)), '..');
export const NOMBRE_VALIDO = /^[a-z0-9][a-z0-9_-]*$/i;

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

// Todo lo que hace falta para mostrar o razonar sobre el montaje.
export function vistaProyecto(raiz) {
  const ctx = abrirProyecto(raiz);
  const { guion, rutas, edicion } = ctx;
  const linea = estimarLinea(ctx);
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
  const clips = edicion.clips.map((c, i) => ({
    ...c,
    salida: redondear(c.salida),
    inicio_en_video: redondear(linea[i].inicio),
    fin_en_video: redondear(linea[i].fin),
    voz_usada_s: redondear(linea[i].voz),
    congelado_s: redondear(linea[i].congelado),
  }));
  return {
    proyecto: rutas.raiz,
    titulo: guion.titulo || '',
    archivo: existsSync(rutaEdicion(rutas)) ? 'edicion.json' : 'sin edicion.json (edición de siempre; se crea con el primer cambio)',
    revision: edicion.revision,
    total_estimado_s: redondear(linea.length ? linea[linea.length - 1].fin : 0),
    reemplazos: edicion.reemplazos,
    escenas,
    clips,
    escenas_sin_usar: escenasSinUsar(edicion, guion),
    render: {
      borrador: estadoRender(rutas, 'borrador', edicion.revision),
      final: estadoRender(rutas, 'tutorial', edicion.revision),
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
