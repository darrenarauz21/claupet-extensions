// guion.mjs — lee y valida <proyecto>/guion.json, la fuente única del tutorial.
// El formato está descrito en skills/tutorial/referencia-guion.md.

import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { erroresAjustes } from './elevenlabs.mjs';

const ID_VALIDO = /^[a-z0-9][a-z0-9_-]*$/i;

export function rutasProyecto(proyecto) {
  const raiz = resolve(proyecto);
  return {
    raiz,
    guion: join(raiz, 'guion.json'),
    audio: join(raiz, 'audio'),
    video: join(raiz, 'video'),
    trabajo: join(raiz, '.trabajo'),
    salida: join(raiz, 'salida'),
  };
}

// Una url sin esquema (p. ej. "demo/index.html") es un archivo relativo al proyecto.
export function resolverUrl(url, raiz) {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return url;
  return pathToFileURL(isAbsolute(url) ? url : join(raiz, url)).href;
}

// Idioma de los textos por defecto de las plantillas: el de los subtítulos.
export const idiomaDe = (guion) => (/^en/i.test(guion.idioma_subtitulos || '') ? 'en' : 'es');

export function leerGuion(proyecto) {
  const rutas = rutasProyecto(proyecto);
  if (!existsSync(rutas.guion)) throw new Error('No existe ' + rutas.guion);

  let g;
  try { g = JSON.parse(readFileSync(rutas.guion, 'utf8')); }
  catch (e) { throw new Error('guion.json no es JSON válido: ' + e.message); }

  const errores = [];
  if (!Array.isArray(g.escenas) || g.escenas.length === 0) errores.push('"escenas" debe ser una lista con al menos una escena');
  const vistos = new Set();
  for (const [i, e] of (g.escenas || []).entries()) {
    const donde = `escenas[${i}]`;
    if (!e || typeof e.id !== 'string' || !ID_VALIDO.test(e.id)) errores.push(`${donde}.id debe ser texto simple (letras, números, - y _), p. ej. "01-ingreso"`);
    else if (vistos.has(e.id)) errores.push(`${donde}.id "${e.id}" está repetido`);
    else vistos.add(e.id);
    if (typeof e.narracion !== 'string') errores.push(`${donde}.narracion falta (puede ser "" para una escena muda)`);
    if (!Array.isArray(e.pasos) || e.pasos.length === 0) errores.push(`${donde}.pasos debe ser una lista de pasos de showreel`);
    if (!e.url && !g.url) errores.push(`${donde} no tiene url y el guion tampoco tiene "url" general`);
    if (e && e.voz !== undefined && (typeof e.voz !== 'string' || !e.voz.trim())) errores.push(`${donde}.voz debe ser el id de una voz de ElevenLabs`);
    if (e) errores.push(...erroresAjustes(e.voz_ajustes, `${donde}.voz_ajustes`));
  }
  if (g.voz !== undefined && (typeof g.voz !== 'string' || !g.voz.trim())) errores.push('"voz" debe ser el id de una voz de ElevenLabs');
  errores.push(...erroresAjustes(g.voz_ajustes, 'voz_ajustes'));
  if (g.escenario !== undefined && g.escenario !== true && g.escenario !== false
    && !(g.escenario && typeof g.escenario === 'object' && (g.escenario.barra === undefined || typeof g.escenario.barra === 'string'))) {
    errores.push('"escenario" debe ser true, false o { "barra": "texto de la barra de la ventana" }');
  }
  if (errores.length) throw new Error('guion.json tiene errores:\n  - ' + errores.join('\n  - '));

  return { guion: g, rutas };
}
