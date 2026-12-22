// sonido — música y efectos para los films, los comerciales y los tutoriales.
//
// Proveedores:
//   - acestep: ACE-Step 1.5, el modelo abierto (MIT). En la máquina de la
//     persona (instalación con `sonido.mjs preparar-acestep`) o en un servidor
//     suyo con clave (ACESTEP_API_URL y ACESTEP_API_KEY). Solo música.
//   - elevenlabs: Eleven Music y efectos de sonido, con la clave de ElevenLabs
//     de la extensión. Música y efectos; gasta créditos.
//
// Cada audio se guarda en <proyecto>/audio/<nombre>.mp3 junto a
// <nombre>.json con qué se pidió y a quién, para poder rehacerlo o citarlo.

import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { exigirCarpetaPropia, exigirNoEnlace, tieneControl } from '../seguro.mjs';
import { COMPASES, LIMITES as LIMITES_ACE, estadoAceStep, musicaAceStep } from './acestep.mjs';
import { LIMITES as LIMITES_EL, efectoElevenLabs, hayClaveElevenLabs, musicaElevenLabs } from './elevenlabs.mjs';
import { ErrorSonido } from './red.mjs';

export { ErrorSonido };
export const PROVEEDORES = { musica: ['acestep', 'elevenlabs'], efecto: ['elevenlabs'] };
const NOMBRE = /^[a-z0-9][a-z0-9_-]{0,47}$/i;
const MAX_DESCRIPCION = 1000;
const MAX_LETRA = 4000;
const TONALIDAD = /^[A-G](#|b)?\s?(m|min|minor|maj|major|Major|Minor)?$/;

const enRango = (x, [a, b]) => typeof x === 'number' && Number.isFinite(x) && x >= a && x <= b;

export async function estadoSonido() {
  const ace = await estadoAceStep();
  return [
    { proveedor: 'acestep', sirve_para: ['musica'], disponible: ace.disponible, detalle: ace.disponible ? `servidor listo en ${ace.detalle}` : ace.detalle },
    { proveedor: 'elevenlabs', sirve_para: ['musica', 'efecto'], disponible: hayClaveElevenLabs(), detalle: hayClaveElevenLabs() ? 'clave configurada (gasta créditos)' : 'falta la clave de ElevenLabs' },
  ];
}

// Valida un pedido. Devuelve los errores (lista vacía si sirve).
export function erroresPedido(p) {
  const e = [];
  if (!['musica', 'efecto'].includes(p.tipo)) return ['el tipo debe ser "musica" o "efecto"'];
  if (!PROVEEDORES[p.tipo].includes(p.proveedor)) e.push(`para ${p.tipo} el proveedor debe ser ${PROVEEDORES[p.tipo].join(' o ')}`);
  if (typeof p.nombre !== 'string' || !NOMBRE.test(p.nombre)) e.push('el nombre debe ser texto simple de hasta 48 caracteres (letras, números, - y _)');
  if (typeof p.descripcion !== 'string' || !p.descripcion.trim() || p.descripcion.length > MAX_DESCRIPCION || tieneControl(p.descripcion)) e.push(`la descripción debe tener de 1 a ${MAX_DESCRIPCION} caracteres, en una línea`);
  if (p.tipo === 'musica') {
    const rango = p.proveedor === 'acestep' ? LIMITES_ACE.duracion : LIMITES_EL.musica;
    if (!enRango(p.duracion, rango)) e.push(`la duración debe estar entre ${rango[0]} y ${rango[1]} s`);
    if (p.letra !== undefined && (typeof p.letra !== 'string' || p.letra.length > MAX_LETRA)) e.push(`la letra debe ser texto de hasta ${MAX_LETRA} caracteres`);
    if (p.proveedor === 'acestep') {
      if (p.bpm !== undefined && !(Number.isInteger(p.bpm) && enRango(p.bpm, LIMITES_ACE.bpm))) e.push('bpm debe ser un entero de 30 a 300');
      if (p.tonalidad !== undefined && (typeof p.tonalidad !== 'string' || !TONALIDAD.test(p.tonalidad.trim()))) e.push('la tonalidad se escribe como "C Major", "Am" o "F# minor"');
      if (p.compas !== undefined && !COMPASES.includes(p.compas)) e.push(`el compás debe ser ${COMPASES.join(', ')}`);
      if (p.semilla !== undefined && !(Number.isInteger(p.semilla) && p.semilla >= 0 && p.semilla < 2 ** 32)) e.push('la semilla debe ser un entero positivo');
    } else {
      for (const k of ['bpm', 'tonalidad', 'compas', 'semilla', 'letra']) if (p[k] !== undefined) e.push(`${k} solo lo acepta ACE-Step: con ElevenLabs, dígalo en la descripción`);
      if (p.instrumental !== undefined && typeof p.instrumental !== 'boolean') e.push('instrumental debe ser true o false');
    }
  } else {
    if (p.duracion !== undefined && !enRango(p.duracion, LIMITES_EL.efecto)) e.push(`la duración de un efecto debe estar entre ${LIMITES_EL.efecto[0]} y ${LIMITES_EL.efecto[1]} s`);
    if (p.influencia !== undefined && !enRango(p.influencia, LIMITES_EL.influencia)) e.push('la influencia de la descripción va de 0 a 1');
    if (p.bucle !== undefined && typeof p.bucle !== 'boolean') e.push('bucle debe ser true o false');
  }
  return e;
}

// Genera y guarda el audio en <raiz>/audio/. Devuelve { archivo, relativo, proveedor, metadatos }.
export async function generarSonido(raiz, pedido, { avance = () => {} } = {}) {
  const errores = erroresPedido(pedido);
  if (errores.length) throw new ErrorSonido('El pedido de sonido no sirve:\n  - ' + errores.join('\n  - '));
  const dir = join(resolve(raiz), 'audio');
  mkdirSync(dir, { recursive: true });
  exigirCarpetaPropia(resolve(raiz), dir);
  const archivo = join(dir, `${pedido.nombre}.mp3`);
  const ficha = join(dir, `${pedido.nombre}.json`);
  for (const a of [archivo, ficha]) exigirNoEnlace(a);
  if (existsSync(archivo) && !pedido.reemplazar) throw new ErrorSonido(`audio/${pedido.nombre}.mp3 ya existe: use otro nombre o pida reemplazarlo`);

  const { tipo, proveedor } = pedido;
  avance(`pidiendo ${tipo === 'musica' ? 'la música' : 'el efecto'} a ${proveedor}`);
  const r = tipo === 'efecto'
    ? await efectoElevenLabs(pedido)
    : proveedor === 'acestep' ? await musicaAceStep({ ...pedido, avance }) : await musicaElevenLabs(pedido);

  const tmp = `${archivo}.tmp`;
  exigirNoEnlace(tmp);
  try {
    writeFileSync(tmp, r.audio);
    renameSync(tmp, archivo);
  } catch (e) {
    try { unlinkSync(tmp); } catch { /* no llegó a crearse */ }
    throw e;
  }
  const { audio, ...resto } = r;
  const registro = {
    tipo, proveedor, fecha: new Date().toISOString(),
    pedido: Object.fromEntries(Object.entries(pedido).filter(([k]) => !['tipo', 'proveedor', 'nombre', 'reemplazar'].includes(k))),
    ...resto,
  };
  writeFileSync(ficha, JSON.stringify(registro, null, 2) + '\n');
  return { archivo, relativo: `audio/${pedido.nombre}.mp3`, proveedor, metadatos: r.metadatos, bytes: audio.length };
}
