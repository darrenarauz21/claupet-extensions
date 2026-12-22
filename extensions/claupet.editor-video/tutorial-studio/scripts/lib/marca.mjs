// marca.mjs — lee, valida y guarda <proyecto>/marca.json: la identidad que
// usan las plantillas de motion (nombre, colores, logo y fuente). El formato
// está en skills/tutorial/referencia-edicion.md.
//
// El logo y la fuente son rutas relativas al proyecto. Solo se aceptan
// archivos comunes dentro de él, con extensión y tamaño conocidos: la página
// del editor y el Chromium de exportación los piden por nombre fijo
// (/media/marca/logo, /media/marca/fuente), nunca por ruta.

import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { extname, isAbsolute, join, resolve } from 'node:path';
import { erroresMarca, normalizarMarca } from '../../motion/marca.js';
import { archivoDelProyecto, exigirNoEnlace, tieneControl, tomarCandado } from './seguro.mjs';

export const TIPOS_LOGO = { '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
export const TIPOS_FUENTE = { '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2' };
const MAXIMOS = { logo: 5 * 1024 * 1024, fuente: 10 * 1024 * 1024 };
const CAMPOS = ['nombre', 'colores', 'oscuro', 'claro', 'logo', 'fuente'];

export const rutaMarca = (raiz) => join(raiz, 'marca.json');

// Resuelve el logo o la fuente. Devuelve { archivo, tipo } o lanza un Error
// que la persona entiende.
function archivoDeMarca(raiz, campo, relativo) {
  const tipos = campo === 'logo' ? TIPOS_LOGO : TIPOS_FUENTE;
  if (typeof relativo !== 'string' || !relativo.trim() || tieneControl(relativo) || isAbsolute(relativo)) {
    throw new Error(`"${campo}" debe ser una ruta relativa al proyecto, por ejemplo marca/${campo === 'logo' ? 'logo.svg' : 'fuente.ttf'}`);
  }
  const archivo = resolve(raiz, relativo);
  const tipo = tipos[extname(archivo).toLowerCase()];
  if (!tipo) throw new Error(`"${campo}" debe ser ${Object.keys(tipos).join(', ')}`);
  if (!archivoDelProyecto(raiz, archivo)) throw new Error(`"${campo}": ${relativo} no es un archivo dentro del proyecto`);
  if (statSync(archivo).size > MAXIMOS[campo]) throw new Error(`"${campo}": ${relativo} pesa más de ${MAXIMOS[campo] / 1024 / 1024} MB`);
  return { archivo, tipo };
}

function validarCruda(raiz, cruda) {
  const errores = erroresMarca(cruda);
  const archivos = { logo: null, fuente: null };
  for (const k of Object.keys(cruda || {})) if (!CAMPOS.includes(k)) errores.push(`"${k}" no es un campo de marca.json (campos: ${CAMPOS.join(', ')})`);
  if (!errores.length) {
    for (const campo of ['logo', 'fuente']) {
      if (cruda[campo] === undefined || cruda[campo] === null) continue;
      try { archivos[campo] = archivoDeMarca(raiz, campo, cruda[campo]); } catch (e) { errores.push(e.message); }
    }
  }
  return { errores, archivos };
}

const huellaArchivo = (a) => {
  if (!a) return null;
  const s = statSync(a.archivo);
  return `${s.size}:${Math.round(s.mtimeMs)}`;
};

// Lee la marca del proyecto. Nunca lanza por un marca.json con errores: los
// devuelve en `errores` y usa la marca por defecto, así el editor puede
// mostrarlos. Quien exporta debe exigir que no haya errores.
// Devuelve { marca, cruda, archivos, errores, huella, existe }.
export function leerMarca(raiz) {
  const archivo = rutaMarca(raiz);
  let cruda = {};
  let errores = [];
  const existe = existsSync(archivo);
  if (existe) {
    try { cruda = JSON.parse(readFileSync(archivo, 'utf8')); }
    catch (e) { errores = ['marca.json no es JSON válido: ' + e.message]; cruda = {}; }
  }
  const v = errores.length ? { errores: [], archivos: { logo: null, fuente: null } } : validarCruda(raiz, cruda);
  errores = [...errores, ...v.errores];
  const archivos = errores.length ? { logo: null, fuente: null } : v.archivos;
  const marca = normalizarMarca(errores.length ? {} : cruda, { tieneLogo: !!archivos.logo, tieneFuente: !!archivos.fuente });
  const huella = createHash('sha1')
    .update(JSON.stringify({ marca, logo: huellaArchivo(archivos.logo), fuente: huellaArchivo(archivos.fuente) }))
    .digest('hex').slice(0, 12);
  return { marca, cruda: errores.length ? {} : cruda, archivos, errores, huella, existe };
}

// Lanza si marca.json tiene errores: para exportar no se adivina.
export function exigirMarca(raiz) {
  const m = leerMarca(raiz);
  if (m.errores.length) throw new Error('marca.json tiene errores:\n  - ' + m.errores.join('\n  - '));
  return m;
}

// Cambia marca.json. `cambios`: los campos a poner; null borra uno (vuelve al
// valor por defecto). Valida todo antes de escribir y escribe de forma atómica.
export function guardarMarca(raiz, cambios) {
  if (!cambios || typeof cambios !== 'object' || Array.isArray(cambios)) throw new Error('los cambios de la marca deben ser un objeto');
  const archivo = rutaMarca(raiz);
  exigirNoEnlace(archivo);
  const soltar = tomarCandado(archivo + '.lock', { esperar: 3000, mensaje: 'marca.json se está guardando desde otro lado' });
  try {
    const actual = leerMarca(raiz);
    if (actual.errores.length && actual.existe) {
      throw new Error('marca.json tiene errores; corrígelo a mano antes de cambiarlo:\n  - ' + actual.errores.join('\n  - '));
    }
    const base = { ...actual.cruda };
    for (const [k, v] of Object.entries(cambios)) {
      if (!CAMPOS.includes(k)) throw new Error(`"${k}" no es un campo de la marca (campos: ${CAMPOS.join(', ')})`);
      if (v === null) delete base[k];
      else base[k] = v;
    }
    const { errores } = validarCruda(raiz, base);
    if (errores.length) throw new Error('la marca no sirve:\n  - ' + errores.join('\n  - '));
    const tmp = `${archivo}.${randomBytes(6).toString('hex')}.tmp`;
    writeFileSync(tmp, JSON.stringify(base, null, 2) + '\n', { flag: 'wx' });
    renameSync(tmp, archivo);
    return leerMarca(raiz);
  } finally {
    soltar();
  }
}
