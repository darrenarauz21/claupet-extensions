#!/usr/bin/env node
// film.mjs — el modo film de producto desde la consola (skills/film).
//
//   node film.mjs crear   --proyecto films/<slug> [--titulo "Mi producto"]
//   node film.mjs revisar --proyecto films/<slug>
//   node film.mjs cuadros --proyecto films/<slug> --en 1.5,4,9.2 [--ancho 960]
//   node film.mjs render  --proyecto films/<slug> [--borrador] [--nombre film]
//
// crear deja un film.json de ejemplo (no pisa uno que exista); revisar valida
// y muestra la línea de tiempo; cuadros guarda PNG en revision/ para mirarlos;
// render arma salida/film.mp4 (o salida/film-borrador.mp4 con --borrador).

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cuadrosFilm, filmDeEjemplo, leerFilm, renderFilm, rutasFilm, tablaFilm } from './lib/film.mjs';
import { exigirCarpetaPropia, exigirNoEnlace } from './lib/seguro.mjs';

const ACCIONES = ['crear', 'revisar', 'cuadros', 'render'];

function leerArgs(argv) {
  const a = { accion: argv[0] };
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--proyecto') a.proyecto = argv[++i];
    else if (k === '--titulo') a.titulo = argv[++i];
    else if (k === '--en') a.en = argv[++i];
    else if (k === '--ancho') a.ancho = Number(argv[++i]);
    else if (k === '--nombre') a.nombre = argv[++i];
    else if (k === '--borrador') a.borrador = true;
    else throw new Error(`argumento desconocido: ${k}`);
  }
  if (!ACCIONES.includes(a.accion)) throw new Error(`uso: node film.mjs <${ACCIONES.join('|')}> --proyecto <carpeta>`);
  if (!a.proyecto) throw new Error('falta --proyecto <carpeta del film>');
  if (a.nombre !== undefined && !/^[a-z0-9][a-z0-9_-]*$/i.test(a.nombre)) throw new Error('--nombre debe ser texto simple (letras, números, - y _)');
  return a;
}

async function main() {
  const a = leerArgs(process.argv.slice(2));
  const rutas = rutasFilm(a.proyecto);

  if (a.accion === 'crear') {
    mkdirSync(rutas.raiz, { recursive: true });
    if (existsSync(rutas.film)) throw new Error(`${rutas.film} ya existe: no se pisa`);
    writeFileSync(rutas.film, JSON.stringify(filmDeEjemplo(a.titulo || 'Mi producto'), null, 2) + '\n', { flag: 'wx' });
    console.log(`OK ${rutas.film}\n` + tablaFilm(leerFilm(rutas.raiz).film));
    return;
  }

  if (a.accion === 'revisar') {
    console.log(tablaFilm(leerFilm(rutas.raiz).film));
    return;
  }

  if (a.accion === 'cuadros') {
    const tiempos = String(a.en || '').split(',').map(Number).filter((x) => Number.isFinite(x) && x >= 0);
    if (!tiempos.length) throw new Error('falta --en con segundos separados por comas, por ejemplo --en 1,3.5,8');
    mkdirSync(rutas.revision, { recursive: true });
    exigirCarpetaPropia(rutas.raiz, rutas.revision);
    const ancho = Number.isFinite(a.ancho) ? Math.min(3840, Math.max(320, Math.round(a.ancho))) : 960;
    for (const c of await cuadrosFilm(rutas.raiz, tiempos, { ancho })) {
      const archivo = join(rutas.revision, `cuadro-${c.t.toFixed(2)}.png`);
      exigirNoEnlace(archivo);
      writeFileSync(archivo, c.png);
      console.log(`${archivo}  (${c.escena})`);
    }
    return;
  }

  const r = await renderFilm(rutas.raiz, { borrador: !!a.borrador, nombre: a.nombre, avance: (t) => console.log('· ' + t) });
  console.log(`OK ${r.mp4} · ${r.total.toFixed(2)} s · ${r.tamano} · ${r.fps} fps`);
}

main().catch((e) => {
  console.error('film: ' + (e.message || e));
  process.exit(1);
});
