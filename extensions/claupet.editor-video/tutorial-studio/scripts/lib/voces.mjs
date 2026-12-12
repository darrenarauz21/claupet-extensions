// voces.mjs — cómo suena la voz de cada escena y su regeneración desde el editor.
//
// Los ajustes viven en guion.json, porque dicen cómo se genera la voz (igual que
// el texto de la narración):
//   "voz": "F4" | "M1" (Claupet) | "<voice_id>" (ElevenLabs), "voz_ajustes": { velocidad, estabilidad, estilo }   todo el proyecto
//   escenas[i].voz y escenas[i].voz_ajustes                                  solo esa escena
// /tutorial los usa al generar la voz y el editor al regenerarla.
//
// Regenerar cambia los tiempos del audio. Los cortes de las voces de esa escena
// se reubican por palabra (el texto es el mismo), así no quedan cortando otras
// palabras.

import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { compactar, guardarEdicion, leerEdicion } from './edicion.mjs';
import { erroresAjustes, reubicarCorte } from './elevenlabs.mjs';
import { generarVoz } from './motor-voz.mjs';
import { exigirNoEnlace, tomarCandado } from './seguro.mjs';
import { palabras } from './subtitulos.mjs';

export const AJUSTES_POR_DEFECTO = { velocidad: 1, estabilidad: 0.5, estilo: 0 };
const VOZ_VALIDA = /^[A-Za-z0-9_-]{1,64}$/;

// Ajustes que se usan para una escena: los suyos, o los del proyecto, o los de siempre.
export function ajustesDeEscena(guion, id) {
  const e = guion.escenas.find((x) => x.id === id) || {};
  return {
    voz: e.voz || guion.voz || null,
    ...AJUSTES_POR_DEFECTO,
    ...(guion.voz_ajustes || {}),
    ...(e.voz_ajustes || {}),
    propios: !!(e.voz || e.voz_ajustes),
  };
}

// Lo que el editor muestra en la sección "Cómo suena".
export function resumenVoces(guion) {
  return {
    proyecto: { voz: guion.voz || null, ...AJUSTES_POR_DEFECTO, ...(guion.voz_ajustes || {}) },
    escenas: Object.fromEntries(guion.escenas.map((e) => [e.id, { ...ajustesDeEscena(guion, e.id), caracteres: e.narracion.trim().length }])),
  };
}

// Cambia los ajustes de voz en guion.json. escena = null cambia los del proyecto.
// cambios: { voz, velocidad, estabilidad, estilo } (null en un campo lo quita),
// o { quitar: true } para que la escena vuelva a usar los del proyecto.
export function guardarAjustesVoz(rutas, escena, cambios) {
  const archivo = rutas.guion;
  exigirNoEnlace(archivo);
  const soltar = tomarCandado(archivo + '.lock', { esperar: 3000, mensaje: 'guion.json se está guardando desde otro lado' });
  try {
    const g = JSON.parse(readFileSync(archivo, 'utf8'));
    const destino = escena === null ? g : (g.escenas || []).find((e) => e.id === escena);
    if (!destino) throw new Error(`"${escena}" no es una escena del guion`);
    if (cambios.quitar) {
      if (escena === null) throw new Error('El proyecto no se puede quitar: cambie sus ajustes.');
      delete destino.voz;
      delete destino.voz_ajustes;
    } else {
      if (cambios.voz !== undefined) {
        if (cambios.voz === null || cambios.voz === '') delete destino.voz;
        else if (typeof cambios.voz !== 'string' || !VOZ_VALIDA.test(cambios.voz)) throw new Error('La voz no es válida: F4 o M1 (Claupet) o un id de ElevenLabs.');
        else destino.voz = cambios.voz;
      }
      const ajustes = { ...(destino.voz_ajustes || {}) };
      for (const k of Object.keys(AJUSTES_POR_DEFECTO)) {
        if (cambios[k] === null) delete ajustes[k];
        else if (cambios[k] !== undefined) ajustes[k] = Math.round(Number(cambios[k]) * 100) / 100;
      }
      const errores = erroresAjustes(ajustes);
      if (errores.length) throw new Error(errores.join('; '));
      if (Object.keys(ajustes).length) destino.voz_ajustes = ajustes;
      else delete destino.voz_ajustes;
    }
    const tmp = `${archivo}.${randomBytes(6).toString('hex')}.tmp`;
    writeFileSync(tmp, JSON.stringify(g, null, 2) + '\n', { flag: 'wx' });
    renameSync(tmp, archivo);
  } finally {
    soltar();
  }
}

const palabrasDe = (archivo) => {
  try {
    const d = JSON.parse(readFileSync(archivo, 'utf8'));
    return d.alignment ? palabras(d.alignment) : [];
  } catch { return []; }
};

// Regenera la voz de las escenas pedidas, una por una. alPaso recibe
// { escena, estado: 'generando' | 'lista' | 'error', texto }.
// Devuelve { hechas, errores }.
export async function regenerarVoces(raiz, escenas, alPaso) {
  let hechas = 0;
  let errores = 0;
  for (const id of escenas) {
    const { guion, rutas } = leerEdicion(raiz);
    const i = guion.escenas.findIndex((e) => e.id === id);
    const e = guion.escenas[i];
    if (!e || !e.narracion.trim()) { alPaso({ escena: id, estado: 'error', texto: 'No tiene narración.' }); errores++; continue; }
    const ajustes = ajustesDeEscena(guion, id);
    const salida = join(rutas.audio, id + '.mp3');
    const tiempos = join(rutas.audio, id + '.json');
    exigirNoEnlace(salida);
    exigirNoEnlace(tiempos);
    const viejas = existsSync(tiempos) ? palabrasDe(tiempos) : [];
    alPaso({ escena: id, estado: 'generando', texto: `Generando ${e.narracion.trim().length} caracteres…` });
    try {
      await generarVoz({
        texto: e.narracion,
        salida,
        voice_id: ajustes.voz || undefined,
        velocidad: ajustes.velocidad,
        estabilidad: ajustes.estabilidad,
        estilo: ajustes.estilo,
        texto_anterior: guion.escenas[i - 1]?.narracion || undefined,
        texto_siguiente: guion.escenas[i + 1]?.narracion || undefined,
      });
    } catch (err) {
      alPaso({ escena: id, estado: 'error', texto: err.message });
      errores++;
      continue;
    }
    // Los cortes de las voces de esta escena pasan al audio nuevo, por palabra.
    const nuevas = palabrasDe(tiempos);
    const { edicion } = leerEdicion(raiz);
    const ed = structuredClone(compactar(edicion));
    let tocadas = 0;
    for (const v of ed.voces) {
      if (v.escena !== id) continue;
      const entrada = v.entrada ? reubicarCorte(viejas, nuevas, v.entrada) : 0;
      const salidaV = v.salida != null ? reubicarCorte(viejas, nuevas, v.salida) : null;
      if (entrada) v.entrada = entrada; else delete v.entrada;
      if (salidaV != null) v.salida = salidaV; else delete v.salida;
      tocadas++;
    }
    if (tocadas) {
      try { guardarEdicion(rutas, ed, guion); } catch (err) { alPaso({ escena: id, estado: 'error', texto: 'La voz quedó, pero no se pudieron reubicar sus cortes: ' + err.message }); }
    }
    hechas++;
    alPaso({ escena: id, estado: 'lista', texto: 'Voz nueva lista.' + (viejas.length && nuevas.length && viejas.length !== nuevas.length ? ' Cambió la cantidad de palabras: revise los cortes.' : '') });
  }
  return { hechas, errores };
}
