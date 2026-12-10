// narracion.mjs — la narración de un proyecto como lista de palabras con su tiempo y
// su párrafo, venga de donde venga. Lo usan verificar-voz.mjs y anclar.mjs.
//
// Dos formas de archivo:
//   - La de voz.mjs (generar_narracion):
//       { texto, duracion, alignment: { characters, character_start_times_seconds,
//         character_end_times_seconds } }
//     Hay un tiempo por carácter, con los saltos de línea del texto incluidos.
//   - La del conector de ElevenLabs o la de una transcripción:
//       { texto, duracion, palabras: [[texto, ini, fin], …] }  o bien  words: [{ text, start, end }]
//     El párrafo de cada palabra sale de contar las palabras de cada párrafo de `texto`.
//
// Un párrafo (separado por una línea en blanco) es una escena: GUIA-VOZ §3.

import { readFileSync } from 'node:fs';

export const redondear = (x) => Math.round(x * 1000) / 1000;

// Para comparar palabras: sin mayúsculas, sin tildes y sin signos.
export function normalizar(palabra) {
  return String(palabra).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
}

function desdeCaracteres(a) {
  const c = a.characters;
  const ini = a.character_start_times_seconds;
  const fin = a.character_end_times_seconds;
  const palabras = [];
  let actual = null;
  let parrafo = 0;
  let saltos = 0;
  for (let i = 0; i < c.length; i++) {
    if (/\s/.test(c[i])) {
      if (actual) { palabras.push(actual); actual = null; }
      if (c[i] === '\n') saltos++;
      continue;
    }
    if (!actual) {
      if (saltos >= 2 && palabras.length) parrafo++;
      saltos = 0;
      actual = { texto: '', ini: ini[i], fin: fin[i], parrafo };
    }
    actual.texto += c[i];
    actual.fin = fin[i];
  }
  if (actual) palabras.push(actual);
  return palabras;
}

function conParrafos(lista, texto) {
  if (!texto) return lista.map((p) => ({ ...p, parrafo: 0 }));
  const parrafos = texto.split(/\n\s*\n/).map((p) => p.split(/\s+/).filter(Boolean)).filter((p) => p.length);
  const total = parrafos.reduce((s, p) => s + p.length, 0);
  if (total !== lista.length) {
    throw new Error(`el texto tiene ${total} palabras y la alineación ${lista.length}: no son del mismo audio`);
  }
  const salida = [];
  let k = 0;
  parrafos.forEach((p, pi) => p.forEach((w) => {
    const x = lista[k++];
    if (normalizar(w) !== normalizar(x.texto)) {
      throw new Error(`palabra ${k}: el texto dice "${w}" y la alineación "${x.texto}"`);
    }
    salida.push({ ...x, parrafo: pi });
  }));
  return salida;
}

// { texto, duracion, palabras: [{ texto, ini, fin, parrafo }], parrafos }
export function leerNarracion(archivo) {
  let d;
  try { d = JSON.parse(readFileSync(archivo, 'utf8')); }
  catch (e) { throw new Error(`no se pudo leer ${archivo}: ${e.message}`); }

  let palabras;
  if (d.alignment && Array.isArray(d.alignment.characters)) {
    palabras = desdeCaracteres(d.alignment);
  } else {
    let lista = null;
    if (Array.isArray(d.palabras)) lista = d.palabras.map(([texto, ini, fin]) => ({ texto, ini, fin }));
    else if (Array.isArray(d.words)) {
      lista = d.words.filter((w) => (w.type || 'word') === 'word').map((w) => ({ texto: w.text, ini: w.start, fin: w.end }));
    }
    if (!lista) throw new Error(`${archivo}: no trae "alignment" (voz.mjs) ni "palabras"/"words"`);
    palabras = conParrafos(lista, d.texto);
  }
  if (!palabras.length) throw new Error(`${archivo}: la narración no tiene palabras`);

  const duracion = Number(d.duracion) || palabras[palabras.length - 1].fin;
  return {
    texto: d.texto ?? palabras.map((p) => p.texto).join(' '),
    duracion,
    palabras,
    parrafos: palabras[palabras.length - 1].parrafo + 1,
  };
}

// Silencio real entre el último sonido de cada párrafo y el primero del siguiente.
export function pausasEntreParrafos(narr) {
  const pausas = [];
  for (let k = 1; k < narr.parrafos; k++) {
    const ultima = narr.palabras.filter((p) => p.parrafo === k - 1).pop();
    const primera = narr.palabras.find((p) => p.parrafo === k);
    pausas.push({ antes: ultima, despues: primera, dur: redondear(primera.ini - ultima.fin) });
  }
  return pausas;
}

// Una escena por párrafo. Cada corte cae en la mitad de la pausa entre párrafos, así
// el cambio de escena coincide con un silencio y no con una palabra. La última escena
// dura hasta el final del audio más `cola` segundos de imagen.
export function calcularCortes(narr, cola = 0.7) {
  const bordes = [0, ...pausasEntreParrafos(narr).map((p) => redondear((p.antes.fin + p.despues.ini) / 2)),
    redondear(narr.duracion + cola)];
  return Array.from({ length: narr.parrafos }, (_, k) => ({
    ini: bordes[k], fin: bordes[k + 1], dur: redondear(bordes[k + 1] - bordes[k]),
  }));
}
