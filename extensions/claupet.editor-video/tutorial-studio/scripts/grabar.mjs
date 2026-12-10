#!/usr/bin/env node
// grabar.mjs — graba cada escena del guion con showreel (rec.mjs): una toma por
// escena, en <proyecto>/video/<id>.mp4.
//
//   node grabar.mjs --proyecto <dir>                  # todas las escenas
//   node grabar.mjs --proyecto <dir> --escena 02-alta  # solo esa (se puede repetir)
//   node grabar.mjs --proyecto <dir> --dry            # valida selectores sin grabar
//   node grabar.mjs --grammar click,fill,note         # gramática de pasos de showreel
//
// Cada toma arranca en un navegador limpio desde la url de su escena, con la
// sesión guardada en guion.sesion si la hay (ver sesion.mjs).

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join, relative, resolve } from 'node:path';
import { SHOWREEL_SCRIPTS, entornoShowreel, resolverFfmpeg } from './lib/entorno.mjs';
import { leerGuion, resolverUrl } from './lib/guion.mjs';

const REC = join(SHOWREEL_SCRIPTS, 'rec.mjs');

function rec(args) {
  return spawnSync(process.execPath, [REC, ...args], { stdio: 'inherit', env: entornoShowreel() }).status;
}

function leerArgs(argv) {
  const a = { escenas: [], dry: false, fps: 30 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--proyecto') a.proyecto = argv[++i];
    else if (k === '--escena') a.escenas.push(argv[++i]);
    else if (k === '--dry') a.dry = true;
    else if (k === '--fps') a.fps = Number(argv[++i]);
    else if (k === '--grammar') a.grammar = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : '';
    else throw new Error('argumento desconocido: ' + k);
  }
  return a;
}

function main() {
  const a = leerArgs(process.argv.slice(2));

  if (a.grammar !== undefined) return rec(['--grammar', ...(a.grammar ? [a.grammar] : [])]);
  if (!a.proyecto) throw new Error('falta --proyecto <carpeta del tutorial>');
  if (!a.dry && !resolverFfmpeg()) throw new Error('no hay ffmpeg usable: corre primero preparar.mjs');

  const { guion: g, rutas } = leerGuion(a.proyecto);
  const desconocidas = a.escenas.filter((id) => !g.escenas.some((e) => e.id === id));
  if (desconocidas.length) throw new Error('escenas que no están en el guion: ' + desconocidas.join(', '));
  const escenas = a.escenas.length ? g.escenas.filter((e) => a.escenas.includes(e.id)) : g.escenas;

  let sesion = null;
  if (g.sesion) {
    sesion = resolve(rutas.raiz, g.sesion);
    if (!existsSync(sesion)) throw new Error('guion.sesion apunta a ' + sesion + ', que no existe: créala con sesion.mjs');
  }

  mkdirSync(rutas.video, { recursive: true });
  mkdirSync(rutas.trabajo, { recursive: true });

  const resultados = [];
  for (const e of escenas) {
    // una escena puede traer su PROPIA sesión: hace falta cuando el video
    // compara lo que ven dos usuarios distintos de la misma pantalla.
    let sesionEscena = sesion;
    if (e.sesion) {
      sesionEscena = resolve(rutas.raiz, e.sesion);
      if (!existsSync(sesionEscena))
        throw new Error(`la escena ${e.id} apunta a ${sesionEscena}, que no existe: créala con sesion.mjs`);
    }
    console.log(`\n== escena ${e.id} ${a.dry ? '(dry)' : ''}==`);
    const pasos = join(rutas.trabajo, e.id + '.pasos.json');
    writeFileSync(pasos, JSON.stringify(e.pasos, null, 2) + '\n');
    const salida = join(rutas.video, e.id + '.mp4');
    const status = rec([
      resolverUrl(e.url || g.url, rutas.raiz),
      '--steps', pasos,
      ...(a.dry ? ['--dry'] : [salida]),
      '--width', String(g.ancho || 1600),
      '--fps', String(a.fps),
      ...(sesionEscena ? ['--storage-state', sesionEscena] : []),
      ...(g.showreel || []),
      ...(e.showreel || []),
    ]);
    resultados.push({ id: e.id, status, salida });
  }

  console.log('\nResumen:');
  for (const r of resultados) {
    const estado = r.status === 0 ? (a.dry ? 'SELECTORES OK' : 'GRABADO ' + relative(rutas.raiz, r.salida)) : `FALLÓ (código ${r.status})`;
    console.log(`  ${r.id}: ${estado}`);
  }
  return resultados.every((r) => r.status === 0) ? 0 : 1;
}

try {
  process.exit(main());
} catch (e) {
  console.error('grabar: ' + (e.message || e));
  process.exit(2);
}
