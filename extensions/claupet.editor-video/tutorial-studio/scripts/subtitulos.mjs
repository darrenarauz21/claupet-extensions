#!/usr/bin/env node
// subtitulos.mjs — genera un .srt a partir del narracion.json de ElevenLabs.
//
// Los tiempos salen de la alineación real carácter a carácter: nunca se estiman.
// El texto que se muestra NO es el que se le dio a la voz: la narración lleva
// grafías fonéticas para que el locutor pronuncie bien ("bakend", "páiplain"),
// y el subtítulo tiene que mostrar la palabra de verdad.
//
//   node subtitulos.mjs <narracion.json> [salida.srt]
//   node subtitulos.mjs --todos <carpeta de videos>

import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';

// Grafía fonética → palabra real. Se aplica por palabra completa, respetando
// mayúscula inicial. Las entradas de varias palabras van primero.
const FONETICA = [
  // Las entradas largas van primero: se aplican en orden y una corta podria
  // partir a una larga por la mitad.
  ['ese cu ele server', 'SQL Server'],   // convencion de la serie desde el 4.4
  ['tar punto ge zeta', '.tar.gz'],      // convencion de la serie desde el 4.5
  ['error quinientos dos', 'error 502'], // del 6.4: el codigo se dicta, se muestra en cifras
  ['mil un bytes', '1 001 bytes'],       // del 6.1: el archivo de llaves
  ['redis ce ele i', 'redis-cli'],
  ['inade biai', 'INADEH BI'],
  ['pe de efe', 'PDF'],
  ['dipsík chat', 'deepseek-chat'],
  ['a pe i', 'API'],
  ['ka pe i', 'KPI'],
  ['bakend', 'backend'],
  ['páiplain', 'pipeline'],
  ['dóquer', 'Docker'],
  ['suáguer', 'Swagger'],
  ['prometeus', 'Prometheus'],
  ['cuadrant', 'Qdrant'],
  ['uídyets', 'widgets'],
  ['uídyet', 'widget'],
  ['tókens', 'tokens'],
  ['proxi', 'proxy'],
  ['yobs', 'jobs'],
  ['yob', 'job'],
  ['guit', 'Git'],
  ['olap', 'OLAP'],
  ['i a', 'IA'],
];

const MAX_LINEA = 42;   // caracteres por línea
const MAX_LINEAS = 2;
const MAX_CUE = Math.max(MAX_LINEA * MAX_LINEAS, 1);
const MIN_DUR = 0.9;    // s — un subtítulo nunca parpadea
const MAX_DUR = 6.5;    // s

function aplicarFonetica(txt) {
  let out = txt;
  for (const [mal, bien] of FONETICA) {
    const re = new RegExp(`\\b${mal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'giu');
    out = out.replace(re, (m) => {
      // Si la grafía fonética venía capitalizada, se capitaliza la real.
      const esMayus = m[0] === m[0].toUpperCase() && m[0] !== m[0].toLowerCase();
      return esMayus ? bien[0].toUpperCase() + bien.slice(1) : bien;
    });
  }
  return out;
}

function reloj(s) {
  const ms = Math.max(0, Math.round(s * 1000));
  const h = String(Math.floor(ms / 3600000)).padStart(2, '0');
  const m = String(Math.floor(ms / 60000) % 60).padStart(2, '0');
  const seg = String(Math.floor(ms / 1000) % 60).padStart(2, '0');
  const mil = String(ms % 1000).padStart(3, '0');
  return `${h}:${m}:${seg},${mil}`;
}

// Parte el texto en tramos de subtítulo, devolviendo índices de carácter.
function tramos(texto) {
  const res = [];
  let ini = 0;
  const n = texto.length;
  // Cortes preferentes: fin de frase > coma/punto y coma/dos puntos > espacio.
  const esFin = (i) => /[.!?…]/.test(texto[i]) && (i + 1 >= n || /[\s"»)]/.test(texto[i + 1]));
  const esPausa = (i) => /[,;:]/.test(texto[i]);

  while (ini < n) {
    while (ini < n && /\s/.test(texto[ini])) ini++;
    if (ini >= n) break;
    const tope = Math.min(n, ini + MAX_CUE);
    if (tope >= n) { res.push([ini, n]); break; }

    let corte = -1;
    for (let i = tope - 1; i > ini + 20; i--) if (esFin(i)) { corte = i + 1; break; }
    if (corte < 0) for (let i = tope - 1; i > ini + 20; i--) if (esPausa(i)) { corte = i + 1; break; }
    if (corte < 0) for (let i = tope - 1; i > ini + 20; i--) if (/\s/.test(texto[i])) { corte = i; break; }
    if (corte < 0) corte = tope;
    res.push([ini, corte]);
    ini = corte;
  }
  return res;
}

function envolver(txt) {
  const palabras = txt.trim().split(/\s+/);
  const lineas = [];
  let actual = '';
  for (const p of palabras) {
    if (!actual) { actual = p; continue; }
    if ((actual + ' ' + p).length <= MAX_LINEA) actual += ' ' + p;
    else { lineas.push(actual); actual = p; }
  }
  if (actual) lineas.push(actual);
  return lineas.slice(0, MAX_LINEAS).join('\n') + (lineas.length > MAX_LINEAS ? ' ' + lineas.slice(MAX_LINEAS).join(' ') : '');
}

function generar(rutaJson, rutaSrt) {
  const j = JSON.parse(readFileSync(rutaJson, 'utf8'));
  const a = j.alignment;
  if (!a?.character_start_times_seconds) throw new Error(`${rutaJson}: sin alineación`);
  const st = a.character_start_times_seconds;
  const en = a.character_end_times_seconds;
  const texto = j.texto;
  const dur = j.duracion ?? en[en.length - 1];

  const bloques = tramos(texto);
  const cues = [];
  for (let k = 0; k < bloques.length; k++) {
    const [i0, i1] = bloques[k];
    const crudo = texto.slice(i0, i1).replace(/\s+/g, ' ').trim();
    if (!crudo) continue;
    let ini = st[i0] ?? 0;
    let fin = en[Math.min(i1 - 1, en.length - 1)] ?? dur;
    if (!(fin > ini)) fin = ini + MIN_DUR;
    cues.push({ ini, fin, txt: envolver(aplicarFonetica(crudo)) });
  }

  // Sanear: sin solapes, duración mínima, sin pasarse del audio.
  for (let k = 0; k < cues.length; k++) {
    const sig = cues[k + 1];
    if (cues[k].fin - cues[k].ini < MIN_DUR) {
      cues[k].fin = cues[k].ini + MIN_DUR;
    }
    if (cues[k].fin - cues[k].ini > MAX_DUR) cues[k].fin = cues[k].ini + MAX_DUR;
    if (sig && cues[k].fin > sig.ini) cues[k].fin = Math.max(cues[k].ini + 0.4, sig.ini - 0.04);
    if (cues[k].fin > dur) cues[k].fin = dur;
  }

  const srt = cues
    .map((c, k) => `${k + 1}\n${reloj(c.ini)} --> ${reloj(c.fin)}\n${c.txt}\n`)
    .join('\n');
  writeFileSync(rutaSrt, srt, 'utf8');
  return cues.length;
}

const args = process.argv.slice(2);
if (args[0] === '--todos') {
  const raiz = args[1] || '.';
  let total = 0;
  for (const d of readdirSync(raiz)) {
    for (const sub of ['assets/audio/narracion.json', 'escenario/assets/audio/narracion.json']) {
      const p = join(raiz, d, sub);
      if (!existsSync(p)) continue;
      const salida = join(raiz, d, `${d}.srt`);
      try {
        const n = generar(p, salida);
        console.log(`${d}: ${n} subtítulos → ${basename(salida)}`);
        total++;
      } catch (e) {
        console.error(`${d}: ${e.message}`);
      }
    }
  }
  console.log(`\n${total} archivos .srt generados.`);
} else if (args[0]) {
  const salida = args[1] || join(dirname(args[0]), 'narracion.srt');
  console.log(`${generar(args[0], salida)} subtítulos → ${salida}`);
} else {
  console.error('uso: subtitulos.mjs <narracion.json> [salida.srt]  |  --todos <carpeta>');
  process.exit(1);
}
