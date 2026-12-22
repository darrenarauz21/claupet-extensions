#!/usr/bin/env node
// comercial.mjs — los comerciales animados desde la consola (skills/comercial).
//
//   node comercial.mjs crear   --proyecto comerciales/<slug> [--pelicula venta|agentes] [--evento Pulse] [--ciudad Berlin] [--idioma es]
//   node comercial.mjs html    --proyecto comerciales/<slug>
//   node comercial.mjs cuadros --proyecto comerciales/<slug> --en 1.5,4.4,8.7,12.2 [--ancho 960]
//   node comercial.mjs render  --proyecto comerciales/<slug> [--borrador] [--ancho 1920] [--fps 60] [--muestras 5]
//
// crear deja un comercial.json de ejemplo (no pisa uno que exista); html arma
// salida/comercial.html para abrir en el navegador; cuadros guarda imágenes en
// revision/; render arma salida/comercial.mp4 (o comercial-borrador.mp4).

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { comercialDeEjemplo, cuadrosComercial, htmlComercial, leerComercial, NOMBRES_PELICULAS, renderComercial, rutasComercial } from './lib/comercial.mjs';
import { exigirCarpetaPropia, exigirNoEnlace } from './lib/seguro.mjs';

const ACCIONES = ['crear', 'html', 'cuadros', 'render'];

function leerArgs(argv) {
  const a = { accion: argv[0] };
  const numeros = { '--ancho': 'ancho', '--fps': 'fps', '--muestras': 'muestras' };
  const textos = { '--proyecto': 'proyecto', '--pelicula': 'pelicula', '--evento': 'evento', '--ciudad': 'ciudad', '--idioma': 'idioma', '--en': 'en' };
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    if (numeros[k]) a[numeros[k]] = Number(argv[++i]);
    else if (textos[k]) a[textos[k]] = argv[++i];
    else if (k === '--borrador') a.borrador = true;
    else throw new Error(`argumento desconocido: ${k}`);
  }
  if (!ACCIONES.includes(a.accion)) throw new Error(`uso: node comercial.mjs <${ACCIONES.join('|')}> --proyecto <carpeta>`);
  if (!a.proyecto) throw new Error('falta --proyecto <carpeta del comercial>');
  if (a.pelicula && !NOMBRES_PELICULAS.includes(a.pelicula)) throw new Error(`--pelicula debe ser ${NOMBRES_PELICULAS.join(' o ')}`);
  return a;
}

async function main() {
  const a = leerArgs(process.argv.slice(2));
  const rutas = rutasComercial(a.proyecto);

  if (a.accion === 'crear') {
    mkdirSync(rutas.raiz, { recursive: true });
    if (existsSync(rutas.comercial)) throw new Error(`${rutas.comercial} ya existe: no se pisa`);
    writeFileSync(rutas.comercial, JSON.stringify(comercialDeEjemplo({ pelicula: a.pelicula, evento: a.evento, ciudad: a.ciudad, idioma: a.idioma }), null, 2) + '\n', { flag: 'wx' });
    leerComercial(rutas.raiz);
    console.log(`OK ${rutas.comercial}`);
    return;
  }

  if (a.accion === 'html') {
    console.log(`OK ${htmlComercial(rutas.raiz).archivo}`);
    return;
  }

  if (a.accion === 'cuadros') {
    const tiempos = String(a.en || '').split(',').map(Number).filter((x) => Number.isFinite(x) && x >= 0);
    if (!tiempos.length) throw new Error('falta --en con segundos separados por comas, por ejemplo --en 1.5,4.4,12.2');
    mkdirSync(rutas.revision, { recursive: true });
    exigirCarpetaPropia(rutas.raiz, rutas.revision);
    for (const c of await cuadrosComercial(rutas.raiz, tiempos, { ancho: a.ancho })) {
      const archivo = join(rutas.revision, `cuadro-${c.t.toFixed(2)}.jpg`);
      exigirNoEnlace(archivo);
      writeFileSync(archivo, c.jpg);
      console.log(archivo);
    }
    return;
  }

  const r = await renderComercial(rutas.raiz, {
    borrador: !!a.borrador, ancho: a.ancho, fps: a.fps, muestras: a.muestras, avance: (t) => console.log('· ' + t),
  });
  console.log(`OK ${r.mp4} · ${r.cuadros} cuadros · ${r.ancho} px · ${r.fps} fps`);
}

main().catch((e) => {
  console.error('comercial: ' + (e.message || e));
  process.exit(1);
});
