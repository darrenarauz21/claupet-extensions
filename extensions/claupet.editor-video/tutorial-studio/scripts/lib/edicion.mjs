// edicion.mjs — lee, valida y guarda <proyecto>/edicion.json: el montaje del
// tutorial. El formato está descrito en skills/tutorial/referencia-edicion.md.
//
// guion.json dice QUÉ se graba y qué dice la voz; edicion.json dice CÓMO se
// monta lo grabado, en dos pistas:
//   - clips: la pista de video, en orden. Cada clip es un tramo de la toma de
//     una escena.
//   - voces: la pista de voz. Cada voz es un tramo del audio de una escena.
//     Vinculada a un clip ("clip"), empieza "en" segundos después del inicio de
//     ese clip y se mueve con él; libre, empieza en el segundo "en" del video.
// Si no existe, la edición es la de siempre: cada escena con su voz, en orden.
// La persona (desde el editor) y el agente (desde el MCP) cambian el mismo archivo.
//
// Un clip también puede ser una plantilla de motion (motion/): en vez de
// "escena" lleva "plantilla", "duracion" y "textos", y se dibuja con la marca
// del proyecto (marca.json).
//
// La versión 1 juntaba la toma y la voz en cada clip; se convierte sola al leerla.

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { IDS_PLANTILLAS, erroresDuracion, erroresTextos, plantillaPorId } from '../../motion/catalogo.js';
import { leerGuion } from './guion.mjs';
import { exigirNoEnlace, tomarCandado } from './seguro.mjs';

export const VERSION_FORMATO = 2;
export const TRANSICIONES = ['fundido', 'corte'];
export const PAUSA_INICIO = 0.4;   // s de imagen antes de que empiece a hablar (voz vinculada)
export const PAUSA_FINAL = 0.8;    // s de imagen después de la última palabra

const ID_VALIDO = /^[a-z0-9][a-z0-9_-]*$/i;
const MAX_PAUSA = 10;
const MAX_POSICION = 3600;

export const rutaEdicion = (rutas) => join(rutas.raiz, 'edicion.json');

// La edición de siempre: cada escena con su toma y, si tiene narración, su voz.
export function edicionDesdeGuion(guion) {
  return {
    version: VERSION_FORMATO,
    revision: 0,
    clips: guion.escenas.map((e) => ({ id: e.id, escena: e.id })),
    voces: guion.escenas.filter((e) => e.narracion.trim() !== '').map((e) => ({ id: e.id, escena: e.id, clip: e.id })),
  };
}

const esNumero = (x) => typeof x === 'number' && Number.isFinite(x);

// Versión 1 → 2: la voz y los subtítulos de cada clip pasan a la pista de voz.
function desdeVersion1(ed) {
  const clips = (Array.isArray(ed.clips) ? ed.clips : []).map((c) => {
    const o = { id: c.id, escena: c.escena };
    if (c.entrada !== undefined) o.entrada = c.entrada;
    if (c.salida !== undefined) o.salida = c.salida;
    if (c.ajuste !== undefined) o.ajuste = c.ajuste;
    if (c.transicion !== undefined) o.transicion = c.transicion;
    if (c.pausa_final !== undefined) o.pausa_final = c.pausa_final;
    return o;
  });
  const voces = (Array.isArray(ed.clips) ? ed.clips : []).filter((c) => c && c.voz !== false).map((c) => {
    const pausa = esNumero(c.pausa_inicio) ? c.pausa_inicio : PAUSA_INICIO;
    const o = { id: c.id, escena: c.escena, clip: c.id, en: pausa };
    if (c.voz && typeof c.voz === 'object') {
      if (c.voz.entrada !== undefined) o.entrada = c.voz.entrada;
      if (c.voz.salida !== undefined) o.salida = c.voz.salida;
    }
    // En la versión 1 los subtítulos a mano iban desde el inicio del clip; ahora, desde el de la voz.
    if (Array.isArray(c.subtitulos)) {
      o.subtitulos = c.subtitulos
        .map((s) => ({ ini: Math.max(0, s.ini - pausa), fin: s.fin - pausa, texto: s.texto }))
        .filter((s) => s.fin > s.ini);
    }
    return o;
  });
  return { version: VERSION_FORMATO, revision: ed.revision, reemplazos: ed.reemplazos, clips, voces };
}

function validarTramo(c, donde, errores) {
  if (c.entrada !== undefined && (!esNumero(c.entrada) || c.entrada < 0)) errores.push(`${donde}.entrada debe ser un número de segundos ≥ 0`);
  if (c.salida !== undefined && c.salida !== null && (!esNumero(c.salida) || c.salida <= (c.entrada || 0))) {
    errores.push(`${donde}.salida debe ser mayor que la entrada (o null para llegar al final)`);
  }
}

// Un clip de plantilla no tiene toma: ni escena, ni entrada, ni salida, ni ajuste.
function validarPlantilla(c, donde, errores) {
  if (typeof c.plantilla !== 'string' || !plantillaPorId(c.plantilla)) {
    errores.push(`${donde}.plantilla "${c.plantilla}" no existe (hay: ${IDS_PLANTILLAS.join(', ')})`);
    return;
  }
  for (const k of ['escena', 'entrada', 'salida', 'ajuste']) {
    if (c[k] !== undefined) errores.push(`${donde}.${k} no va en un clip de plantilla: su largo se cambia con "duracion"`);
  }
  if (c.duracion !== undefined) errores.push(...erroresDuracion(c.plantilla, c.duracion, `${donde}.duracion`));
  errores.push(...erroresTextos(c.plantilla, c.textos, `${donde}.textos`));
}

// Textos de un clip de plantilla sin los vacíos, en el orden de sus campos.
function textosLimpios(c) {
  const campos = plantillaPorId(c.plantilla).campos.map((x) => x.clave);
  const t = {};
  for (const k of campos) if (typeof c.textos?.[k] === 'string' && c.textos[k].trim()) t[k] = c.textos[k].trim();
  return t;
}

function validarSubtitulos(lista, donde, errores) {
  if (lista === undefined || lista === null) return;
  if (!Array.isArray(lista)) { errores.push(`${donde} debe ser una lista de { "ini", "fin", "texto" }`); return; }
  for (const [j, s] of lista.entries()) {
    if (!s || !esNumero(s.ini) || !esNumero(s.fin) || s.ini < 0 || s.fin <= s.ini || typeof s.texto !== 'string') {
      errores.push(`${donde}[${j}] necesita "ini" ≥ 0, "fin" > "ini" (s desde el inicio de la voz) y "texto"`);
    }
  }
}

// Valida la edición contra el guion y devuelve una copia con todos los valores
// por defecto puestos. Lanza un Error con la lista de problemas.
export function normalizarEdicion(entrada, guion) {
  if (!entrada || typeof entrada !== 'object') throw new Error('edicion.json debe ser un objeto');
  const esV1 = entrada.version === 1 || (entrada.version === undefined && entrada.voces === undefined);
  const ed = esV1 ? desdeVersion1(entrada) : entrada;

  const errores = [];
  if (ed.version !== undefined && ed.version !== VERSION_FORMATO) errores.push(`"version" ${ed.version} no es compatible (se espera ${VERSION_FORMATO})`);
  if (ed.revision !== undefined && (!Number.isInteger(ed.revision) || ed.revision < 0)) errores.push('"revision" debe ser un entero ≥ 0');
  if (!Array.isArray(ed.clips) || ed.clips.length === 0) errores.push('"clips" debe ser una lista con al menos un clip');
  if (ed.voces !== undefined && !Array.isArray(ed.voces)) errores.push('"voces" debe ser una lista');
  if (ed.reemplazos !== undefined && !(Array.isArray(ed.reemplazos)
    && ed.reemplazos.every((r) => Array.isArray(r) && r.length === 2 && typeof r[0] === 'string' && r[0].trim() && typeof r[1] === 'string'))) {
    errores.push('"reemplazos" debe ser una lista de pares ["como se dice", "como se escribe"]');
  }

  const escenas = new Set(guion.escenas.map((e) => e.id));
  const idsClips = new Set();
  for (const [i, c] of (Array.isArray(ed.clips) ? ed.clips : []).entries()) {
    const donde = `clips[${i}]`;
    if (!c || typeof c !== 'object') { errores.push(`${donde} debe ser un objeto`); continue; }
    if (typeof c.id !== 'string' || !ID_VALIDO.test(c.id)) errores.push(`${donde}.id debe ser texto simple (letras, números, - y _)`);
    else if (idsClips.has(c.id)) errores.push(`${donde}.id "${c.id}" está repetido`);
    else idsClips.add(c.id);
    if (c.plantilla !== undefined) {
      validarPlantilla(c, donde, errores);
    } else {
      if (typeof c.escena !== 'string' || !escenas.has(c.escena)) errores.push(`${donde}.escena "${c.escena}" no es una escena del guion`);
      validarTramo(c, donde, errores);
      if (c.ajuste !== undefined && typeof c.ajuste !== 'boolean') errores.push(`${donde}.ajuste debe ser true o false`);
    }
    if (c.transicion !== undefined && !TRANSICIONES.includes(c.transicion)) errores.push(`${donde}.transicion debe ser ${TRANSICIONES.map((t) => `"${t}"`).join(' o ')}`);
    if (c.pausa_final !== undefined && (!esNumero(c.pausa_final) || c.pausa_final < 0 || c.pausa_final > MAX_PAUSA)) errores.push(`${donde}.pausa_final debe estar entre 0 y ${MAX_PAUSA} s`);
  }

  const idsVoces = new Set();
  for (const [i, v] of (Array.isArray(ed.voces) ? ed.voces : []).entries()) {
    const donde = `voces[${i}]`;
    if (!v || typeof v !== 'object') { errores.push(`${donde} debe ser un objeto`); continue; }
    if (typeof v.id !== 'string' || !ID_VALIDO.test(v.id)) errores.push(`${donde}.id debe ser texto simple (letras, números, - y _)`);
    else if (idsVoces.has(v.id)) errores.push(`${donde}.id "${v.id}" está repetido`);
    else idsVoces.add(v.id);
    if (typeof v.escena !== 'string' || !escenas.has(v.escena)) errores.push(`${donde}.escena "${v.escena}" no es una escena del guion`);
    validarTramo(v, donde, errores);
    if (v.clip !== undefined && v.clip !== null && !idsClips.has(v.clip)) errores.push(`${donde}.clip "${v.clip}" no es un clip de la pista de video`);
    const vinculada = v.clip !== undefined && v.clip !== null;
    if (!vinculada && v.en === undefined) errores.push(`${donde}.en falta: una voz libre necesita el segundo del video en que empieza`);
    if (v.en !== undefined && (!esNumero(v.en) || v.en < 0 || v.en > MAX_POSICION)) errores.push(`${donde}.en debe ser un número de segundos entre 0 y ${MAX_POSICION}`);
    validarSubtitulos(v.subtitulos, `${donde}.subtitulos`, errores);
  }
  if (errores.length) throw new Error('edicion.json tiene errores:\n  - ' + errores.join('\n  - '));

  const clips = ed.clips.map((c) => (c.plantilla !== undefined
    ? {
      id: c.id,
      escena: null,
      plantilla: c.plantilla,
      duracion: c.duracion ?? plantillaPorId(c.plantilla).duracion.base,
      textos: textosLimpios(c),
      entrada: 0,
      salida: null,
      ajuste: false,
      transicion: c.transicion || 'fundido',
      pausa_final: c.pausa_final ?? PAUSA_FINAL,
    }
    : {
      id: c.id,
      escena: c.escena,
      entrada: c.entrada || 0,
      salida: c.salida ?? null,
      ajuste: c.ajuste !== false,
      transicion: c.transicion || 'fundido',
      pausa_final: c.pausa_final ?? PAUSA_FINAL,
    }));
  const voces = (ed.voces || []).map((v) => {
    const vinculada = v.clip !== undefined && v.clip !== null;
    return {
      id: v.id,
      escena: v.escena,
      entrada: v.entrada || 0,
      salida: v.salida ?? null,
      clip: vinculada ? v.clip : null,
      en: v.en ?? PAUSA_INICIO,
      subtitulos: v.subtitulos ? v.subtitulos.map((s) => ({ ini: s.ini, fin: s.fin, texto: s.texto })) : null,
    };
  });
  return {
    version: VERSION_FORMATO,
    revision: ed.revision || 0,
    reemplazos: ed.reemplazos || [],
    clips,
    voces,
  };
}

// Escenas del guion que no aparecen ni en el video ni en la voz.
export function escenasSinUsar(edicion, guion) {
  const usadas = new Set([...edicion.clips.filter((c) => c.escena).map((c) => c.escena), ...edicion.voces.map((v) => v.escena)]);
  return guion.escenas.map((e) => e.id).filter((id) => !usadas.has(id));
}

// Lee el proyecto: guion + edición (la del archivo o la de siempre).
// Devuelve { guion, rutas, edicion, desdeArchivo }.
export function leerEdicion(proyecto, { usarArchivo = true } = {}) {
  const { guion, rutas } = leerGuion(proyecto);
  const archivo = rutaEdicion(rutas);
  if (!usarArchivo || !existsSync(archivo)) {
    return { guion, rutas, edicion: normalizarEdicion(edicionDesdeGuion(guion), guion), desdeArchivo: false };
  }
  let crudo;
  try { crudo = JSON.parse(readFileSync(archivo, 'utf8')); }
  catch (e) { throw new Error('edicion.json no es JSON válido: ' + e.message); }
  return { guion, rutas, edicion: normalizarEdicion(crudo, guion), desdeArchivo: true };
}

// Forma compacta para guardar: sin los valores que son los de por defecto,
// así el archivo se lee y se compara a mano.
export function compactar(edicion) {
  const clips = edicion.clips.map((c) => {
    if (c.plantilla) {
      const o = { id: c.id, plantilla: c.plantilla, duracion: c.duracion };
      if (Object.keys(c.textos).length) o.textos = c.textos;
      if (c.transicion !== 'fundido') o.transicion = c.transicion;
      if (c.pausa_final !== PAUSA_FINAL) o.pausa_final = c.pausa_final;
      return o;
    }
    const o = { id: c.id, escena: c.escena };
    if (c.entrada) o.entrada = c.entrada;
    if (c.salida !== null) o.salida = c.salida;
    if (!c.ajuste) o.ajuste = false;
    if (c.transicion !== 'fundido') o.transicion = c.transicion;
    if (c.pausa_final !== PAUSA_FINAL) o.pausa_final = c.pausa_final;
    return o;
  });
  const voces = edicion.voces.map((v) => {
    const o = { id: v.id, escena: v.escena };
    if (v.entrada) o.entrada = v.entrada;
    if (v.salida !== null) o.salida = v.salida;
    if (v.clip) o.clip = v.clip;
    if (!v.clip || v.en !== PAUSA_INICIO) o.en = v.en;
    if (v.subtitulos) o.subtitulos = v.subtitulos;
    return o;
  });
  const o = { version: VERSION_FORMATO, revision: edicion.revision };
  if (edicion.reemplazos && edicion.reemplazos.length) o.reemplazos = edicion.reemplazos;
  o.clips = clips;
  o.voces = voces;
  return o;
}

const sinRevision = (compacta) => JSON.stringify({ ...compacta, revision: 0 });

// Guarda la edición de forma atómica (archivo temporal + rename) y sube la
// revisión. Si se pasa `revisionEsperada` y el archivo ya va en otra, falla:
// alguien más (la persona o el agente) lo cambió entre medio.
// Si la edición no cambió nada, no escribe ni sube la revisión (sinCambios).
// Leer la revisión, comprobarla y escribir van bajo un candado: la página y el
// agente pueden ser procesos distintos que guardan a la vez.
export function guardarEdicion(rutas, edicion, guion, { revisionEsperada } = {}) {
  const archivo = rutaEdicion(rutas);
  exigirNoEnlace(archivo);
  const soltar = tomarCandado(archivo + '.lock', { esperar: 3000, mensaje: 'edicion.json se está guardando desde otro lado' });
  try {
    let actual = 0;
    let previa = null;
    if (existsSync(archivo)) {
      try {
        const crudo = JSON.parse(readFileSync(archivo, 'utf8'));
        actual = crudo.revision || 0;
        previa = normalizarEdicion(crudo, guion);
      } catch { actual = 0; }
    } else {
      previa = normalizarEdicion(edicionDesdeGuion(guion), guion);
    }
    if (revisionEsperada !== undefined && revisionEsperada !== actual) {
      const e = new Error(`edicion.json cambió mientras tanto (revisión ${actual}, se esperaba ${revisionEsperada}): vuelve a leerla`);
      e.conflicto = true;
      throw e;
    }
    const candidata = normalizarEdicion({ ...edicion, version: VERSION_FORMATO, revision: actual }, guion);
    if (previa && existsSync(archivo) && sinRevision(compactar(candidata)) === sinRevision(compactar(previa))) {
      return { ...candidata, sinCambios: true };
    }
    const nueva = { ...candidata, revision: actual + 1 };
    const tmp = `${archivo}.${randomBytes(6).toString('hex')}.tmp`;
    writeFileSync(tmp, JSON.stringify(compactar(nueva), null, 2) + '\n', { flag: 'wx' });
    renameSync(tmp, archivo);
    return nueva;
  } finally {
    soltar();
  }
}
