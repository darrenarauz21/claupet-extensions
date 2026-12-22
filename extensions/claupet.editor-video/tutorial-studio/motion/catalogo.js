// catalogo.js — las plantillas de motion disponibles y cómo se validan sus
// textos. Lo usan el editor (vista previa en vivo), el Chromium que exporta y
// Node (validación de edicion.json y de film.json).
//
// Para agregar una plantilla: un archivo en plantillas/ con { id, nombre,
// descripcion, duracion: { base, minimo }, campos, dibujar(ctx, t, entorno) },
// sumarlo a PLANTILLAS y subir VERSION_MOTOR si cambia cómo se ve una que ya
// existe (invalida los clips ya renderizados).

import apertura from './plantillas/apertura.js';
import aurora from './plantillas/aurora.js';
import cierre from './plantillas/cierre.js';
import cortina from './plantillas/cortina.js';
import rejilla from './plantillas/rejilla.js';

export const VERSION_MOTOR = 1;
export const PLANTILLAS = Object.freeze([apertura, rejilla, cortina, aurora, cierre]);
export const IDS_PLANTILLAS = Object.freeze(PLANTILLAS.map((p) => p.id));
export const DURACION_MAXIMA = 60;

export const plantillaPorId = (id) => PLANTILLAS.find((p) => p.id === id) || null;

const enIdioma = (valor, idioma) => (valor && typeof valor === 'object' ? valor[idioma] ?? valor.es : valor);

// Lo que necesita saber quien elige una plantilla (sin la función de dibujo).
export function describirPlantillas(idioma = 'es') {
  return PLANTILLAS.map((p) => ({
    id: p.id,
    nombre: enIdioma(p.nombre, idioma),
    descripcion: enIdioma(p.descripcion, idioma),
    duracion: p.duracion.base,
    duracion_minima: p.duracion.minimo,
    campos: p.campos.map((c) => ({
      clave: c.clave,
      etiqueta: enIdioma(c.etiqueta, idioma),
      max: c.max,
      obligatorio: !!c.obligatorio,
      ...(c.porDefecto ? { por_defecto: enIdioma(c.porDefecto, idioma) } : {}),
    })),
  }));
}

// Errores de los textos de un clip o una escena de film para una plantilla.
export function erroresTextos(id, textos, donde = 'textos') {
  const p = plantillaPorId(id);
  if (!p) return [`la plantilla "${id}" no existe (hay: ${IDS_PLANTILLAS.join(', ')})`];
  const errores = [];
  if (textos !== undefined && (textos === null || typeof textos !== 'object' || Array.isArray(textos))) {
    return [`${donde} debe ser un objeto { campo: texto }`];
  }
  const t = textos || {};
  const claves = new Set(p.campos.map((c) => c.clave));
  for (const k of Object.keys(t)) {
    if (!claves.has(k)) errores.push(`${donde}.${k} no es un campo de "${id}" (campos: ${[...claves].join(', ')})`);
  }
  for (const c of p.campos) {
    const v = t[c.clave];
    if (v === undefined || v === null) {
      if (c.obligatorio) errores.push(`${donde}.${c.clave} falta: "${id}" lo necesita`);
      continue;
    }
    if (typeof v !== 'string') errores.push(`${donde}.${c.clave} debe ser texto`);
    else if (/[\u0000-\u001f\u007f]/.test(v)) errores.push(`${donde}.${c.clave} no puede tener saltos de línea ni caracteres de control`);
    else if (v.length > c.max) errores.push(`${donde}.${c.clave} tiene ${v.length} caracteres (máximo ${c.max})`);
    else if (c.obligatorio && !v.trim()) errores.push(`${donde}.${c.clave} no puede quedar vacío`);
  }
  return errores;
}

export function erroresDuracion(id, duracion, donde = 'duracion') {
  const p = plantillaPorId(id);
  if (!p) return [];
  if (typeof duracion !== 'number' || !Number.isFinite(duracion)) return [`${donde} debe ser un número de segundos`];
  if (duracion < p.duracion.minimo || duracion > DURACION_MAXIMA) {
    return [`${donde} de "${id}" debe estar entre ${p.duracion.minimo} y ${DURACION_MAXIMA} s`];
  }
  return [];
}

// Textos listos para dibujar: los que faltan toman su valor por defecto.
export function textosCompletos(id, textos, idioma = 'es') {
  const p = plantillaPorId(id);
  const t = {};
  for (const c of p ? p.campos : []) {
    const v = textos && typeof textos[c.clave] === 'string' ? textos[c.clave].trim() : '';
    t[c.clave] = v || (c.porDefecto ? enIdioma(c.porDefecto, idioma) : '');
  }
  return t;
}
