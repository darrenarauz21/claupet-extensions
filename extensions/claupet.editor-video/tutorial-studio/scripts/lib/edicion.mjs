// edicion.mjs — lee, valida y guarda <proyecto>/edicion.json: el montaje del
// tutorial (qué tomas van, en qué orden, cortadas dónde y cómo se unen).
// El formato está descrito en skills/tutorial/referencia-edicion.md.
//
// guion.json dice QUÉ se graba y qué dice la voz; edicion.json dice CÓMO se
// monta lo grabado. Si no existe, la edición es la de siempre: cada escena del
// guion, en su orden, completa y con fundido. La persona (desde el editor) y
// el agente (desde las herramientas MCP) cambian el mismo archivo.

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { leerGuion } from './guion.mjs';
import { exigirNoEnlace, tomarCandado } from './seguro.mjs';

export const VERSION_FORMATO = 1;
export const TRANSICIONES = ['fundido', 'corte'];
export const PAUSA_INICIO = 0.4;   // s de imagen antes de que empiece a hablar
export const PAUSA_FINAL = 0.8;    // s de imagen después de la última palabra

const ID_VALIDO = /^[a-z0-9][a-z0-9_-]*$/i;
const MAX_PAUSA = 10;

export const rutaEdicion = (rutas) => join(rutas.raiz, 'edicion.json');

// La edición de siempre: una toma por escena, en el orden del guion.
export function edicionDesdeGuion(guion) {
  return {
    version: VERSION_FORMATO,
    revision: 0,
    clips: guion.escenas.map((e) => ({ id: e.id, escena: e.id })),
  };
}

const esNumero = (x) => typeof x === 'number' && Number.isFinite(x);

function validarTramo(valor, donde, errores) {
  if (valor === undefined || valor === true || valor === false) return;
  if (!valor || typeof valor !== 'object') {
    errores.push(`${donde} debe ser true, false o { "entrada": s, "salida": s }`);
    return;
  }
  if (valor.entrada !== undefined && (!esNumero(valor.entrada) || valor.entrada < 0)) errores.push(`${donde}.entrada debe ser un número de segundos ≥ 0`);
  if (valor.salida !== undefined && valor.salida !== null && (!esNumero(valor.salida) || valor.salida <= (valor.entrada || 0))) {
    errores.push(`${donde}.salida debe ser mayor que la entrada (o null para llegar al final)`);
  }
}

// Valida la edición contra el guion y devuelve una copia con todos los valores
// por defecto puestos. Lanza un Error con la lista de problemas.
export function normalizarEdicion(ed, guion) {
  const errores = [];
  if (!ed || typeof ed !== 'object') throw new Error('edicion.json debe ser un objeto');
  if (ed.version !== undefined && ed.version !== VERSION_FORMATO) errores.push(`"version" ${ed.version} no es compatible (se espera ${VERSION_FORMATO})`);
  if (ed.revision !== undefined && (!Number.isInteger(ed.revision) || ed.revision < 0)) errores.push('"revision" debe ser un entero ≥ 0');
  if (!Array.isArray(ed.clips) || ed.clips.length === 0) errores.push('"clips" debe ser una lista con al menos un clip');
  if (ed.reemplazos !== undefined && !(Array.isArray(ed.reemplazos)
    && ed.reemplazos.every((r) => Array.isArray(r) && r.length === 2 && typeof r[0] === 'string' && r[0].trim() && typeof r[1] === 'string'))) {
    errores.push('"reemplazos" debe ser una lista de pares ["como se dice", "como se escribe"]');
  }

  const escenas = new Set(guion.escenas.map((e) => e.id));
  const vistos = new Set();
  for (const [i, c] of (Array.isArray(ed.clips) ? ed.clips : []).entries()) {
    const donde = `clips[${i}]`;
    if (!c || typeof c !== 'object') { errores.push(`${donde} debe ser un objeto`); continue; }
    if (typeof c.id !== 'string' || !ID_VALIDO.test(c.id)) errores.push(`${donde}.id debe ser texto simple (letras, números, - y _)`);
    else if (vistos.has(c.id)) errores.push(`${donde}.id "${c.id}" está repetido`);
    else vistos.add(c.id);
    if (typeof c.escena !== 'string' || !escenas.has(c.escena)) errores.push(`${donde}.escena "${c.escena}" no es una escena del guion`);
    if (c.entrada !== undefined && (!esNumero(c.entrada) || c.entrada < 0)) errores.push(`${donde}.entrada debe ser un número de segundos ≥ 0`);
    if (c.salida !== undefined && c.salida !== null && (!esNumero(c.salida) || c.salida <= (c.entrada || 0))) {
      errores.push(`${donde}.salida debe ser mayor que la entrada (o null para llegar al final de la toma)`);
    }
    validarTramo(c.voz, `${donde}.voz`, errores);
    if (c.ajuste !== undefined && typeof c.ajuste !== 'boolean') errores.push(`${donde}.ajuste debe ser true o false`);
    if (c.transicion !== undefined && !TRANSICIONES.includes(c.transicion)) errores.push(`${donde}.transicion debe ser ${TRANSICIONES.map((t) => `"${t}"`).join(' o ')}`);
    for (const k of ['pausa_inicio', 'pausa_final']) {
      if (c[k] !== undefined && (!esNumero(c[k]) || c[k] < 0 || c[k] > MAX_PAUSA)) errores.push(`${donde}.${k} debe estar entre 0 y ${MAX_PAUSA} s`);
    }
    if (c.subtitulos !== undefined && c.subtitulos !== null) {
      if (!Array.isArray(c.subtitulos)) errores.push(`${donde}.subtitulos debe ser una lista de { "ini", "fin", "texto" }`);
      else {
        for (const [j, s] of c.subtitulos.entries()) {
          if (!s || !esNumero(s.ini) || !esNumero(s.fin) || s.ini < 0 || s.fin <= s.ini || typeof s.texto !== 'string') {
            errores.push(`${donde}.subtitulos[${j}] necesita "ini" ≥ 0, "fin" > "ini" (s desde el inicio del clip) y "texto"`);
          }
        }
      }
    }
  }
  if (errores.length) throw new Error('edicion.json tiene errores:\n  - ' + errores.join('\n  - '));

  const clips = ed.clips.map((c) => ({
    id: c.id,
    escena: c.escena,
    entrada: c.entrada || 0,
    salida: c.salida ?? null,
    voz: c.voz === false ? false : {
      entrada: (typeof c.voz === 'object' && c.voz.entrada) || 0,
      salida: typeof c.voz === 'object' && esNumero(c.voz.salida) ? c.voz.salida : null,
    },
    ajuste: c.ajuste !== false,
    transicion: c.transicion || 'fundido',
    pausa_inicio: c.pausa_inicio ?? PAUSA_INICIO,
    pausa_final: c.pausa_final ?? PAUSA_FINAL,
    subtitulos: c.subtitulos ? c.subtitulos.map((s) => ({ ini: s.ini, fin: s.fin, texto: s.texto })) : null,
  }));
  return {
    version: VERSION_FORMATO,
    revision: ed.revision || 0,
    reemplazos: ed.reemplazos || [],
    clips,
  };
}

// Escenas del guion que no aparecen en ningún clip (p. ej. agregadas después).
export function escenasSinUsar(edicion, guion) {
  const usadas = new Set(edicion.clips.map((c) => c.escena));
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
    const o = { id: c.id, escena: c.escena };
    if (c.entrada) o.entrada = c.entrada;
    if (c.salida !== null) o.salida = c.salida;
    if (c.voz === false) o.voz = false;
    else if (c.voz.entrada || c.voz.salida !== null) {
      o.voz = {};
      if (c.voz.entrada) o.voz.entrada = c.voz.entrada;
      if (c.voz.salida !== null) o.voz.salida = c.voz.salida;
    }
    if (!c.ajuste) o.ajuste = false;
    if (c.transicion !== 'fundido') o.transicion = c.transicion;
    if (c.pausa_inicio !== PAUSA_INICIO) o.pausa_inicio = c.pausa_inicio;
    if (c.pausa_final !== PAUSA_FINAL) o.pausa_final = c.pausa_final;
    if (c.subtitulos) o.subtitulos = c.subtitulos;
    return o;
  });
  const o = { version: VERSION_FORMATO, revision: edicion.revision };
  if (edicion.reemplazos && edicion.reemplazos.length) o.reemplazos = edicion.reemplazos;
  o.clips = clips;
  return o;
}

// Guarda la edición de forma atómica (archivo temporal + rename) y sube la
// revisión. Si se pasa `revisionEsperada` y el archivo ya va en otra, falla:
// alguien más (la persona o el agente) lo cambió entre medio.
// Leer la revisión, comprobarla y escribir van bajo un candado: la página y el
// agente pueden ser procesos distintos que guardan a la vez.
export function guardarEdicion(rutas, edicion, guion, { revisionEsperada } = {}) {
  const archivo = rutaEdicion(rutas);
  exigirNoEnlace(archivo);
  const soltar = tomarCandado(archivo + '.lock', { esperar: 3000, mensaje: 'edicion.json se está guardando desde otro lado' });
  try {
    let actual = 0;
    if (existsSync(archivo)) {
      try { actual = JSON.parse(readFileSync(archivo, 'utf8')).revision || 0; } catch { actual = 0; }
    }
    if (revisionEsperada !== undefined && revisionEsperada !== actual) {
      const e = new Error(`edicion.json cambió mientras tanto (revisión ${actual}, se esperaba ${revisionEsperada}): vuelve a leerla`);
      e.conflicto = true;
      throw e;
    }
    const nueva = normalizarEdicion({ ...edicion, revision: actual + 1 }, guion);
    const tmp = `${archivo}.${randomBytes(6).toString('hex')}.tmp`;
    writeFileSync(tmp, JSON.stringify(compactar(nueva), null, 2) + '\n', { flag: 'wx' });
    renameSync(tmp, archivo);
    return nueva;
  } finally {
    soltar();
  }
}
