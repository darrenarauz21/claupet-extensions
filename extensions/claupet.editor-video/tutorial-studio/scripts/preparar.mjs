#!/usr/bin/env node
// preparar.mjs — deja la PC lista para grabar tutoriales. Se corre una vez por
// máquina (y no pasa nada si se repite: lo que ya está instalado se salta).
//
//   node preparar.mjs             # instala lo que falte (~150 MB la primera vez)
//   node preparar.mjs --revisar   # solo informa; sale con 1 si falta algo
//   node preparar.mjs --demo <dir> # copia el proyecto de ejemplo para probar
//
// Instala en ~/.tutorial-studio:
//   - Chromium + Playwright fijados por showreel (para grabar el navegador)
//   - ffmpeg-static, solo si no hay un ffmpeg del sistema con libx264
// La API key de ElevenLabs no se revisa aquí: vive en el llavero del sistema y
// solo la recibe el servidor MCP "voz" (herramienta consultar_creditos).

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  HERRAMIENTAS, HOME, PLUGIN_ROOT, SHOWREEL_DEPS, SHOWREEL_SCRIPTS, FFMPEG_STATIC_VERSION,
  ffmpegIncluido, ffmpegSistemaSirve, npm,
} from './lib/entorno.mjs';

const iDemo = process.argv.indexOf('--demo');
if (iDemo > 0) {
  const destino = resolve(process.argv[iDemo + 1] || 'tutoriales/demo');
  if (existsSync(join(destino, 'guion.json'))) {
    console.error('preparar: ya existe ' + join(destino, 'guion.json') + '; no se sobrescribe');
    process.exit(2);
  }
  cpSync(join(PLUGIN_ROOT, 'ejemplos', 'demo'), destino, { recursive: true });
  console.log('OK proyecto de ejemplo en ' + destino);
  process.exit(0);
}

const soloRevisar = process.argv.includes('--revisar');
let faltaAlgo = false;

const ok = (m) => console.log('  [ok]    ' + m);
const falta = (m) => { faltaAlgo = true; console.log('  [falta] ' + m); };

console.log('tutorial-studio · preparación (' + HOME + ')');

// 1. Node 18+ (fetch nativo y lo que exige showreel)
const nodeMayor = Number(process.versions.node.split('.')[0]);
if (nodeMayor >= 18) ok('node ' + process.version);
else falta('node ' + process.version + ' es muy viejo: instala Node 18 o superior desde https://nodejs.org');

// 2. ffmpeg
if (ffmpegSistemaSirve()) {
  ok('ffmpeg del sistema (con libx264)');
} else if (ffmpegIncluido()) {
  ok('ffmpeg incluido (ffmpeg-static ' + FFMPEG_STATIC_VERSION + ')');
} else if (soloRevisar) {
  falta('ffmpeg: no hay uno del sistema con libx264 ni el incluido');
} else {
  console.log('  ...     instalando ffmpeg-static ' + FFMPEG_STATIC_VERSION + ' (una sola vez, ~70 MB)');
  mkdirSync(HERRAMIENTAS, { recursive: true });
  const pkg = join(HERRAMIENTAS, 'package.json');
  if (!existsSync(pkg)) writeFileSync(pkg, JSON.stringify({ name: 'tutorial-studio-herramientas', private: true }, null, 2) + '\n');
  // Sin --ignore-scripts: el postinstall de ffmpeg-static es el que baja el binario.
  const instalado = npm(['install', 'ffmpeg-static@' + FFMPEG_STATIC_VERSION, '--save-exact', '--no-audit', '--no-fund'], HERRAMIENTAS);
  if (instalado && ffmpegIncluido()) ok('ffmpeg incluido instalado');
  else falta('ffmpeg: falló la instalación de ffmpeg-static. Alternativa: instala ffmpeg a mano (Windows: winget install Gyan.FFmpeg · Mac: brew install ffmpeg)');
}

// 3. Chromium de showreel. ensure-deps.mjs lee SHOWREEL_DEPS_DIR al cargarse,
// por eso se fija antes del import dinámico.
process.env.SHOWREEL_DEPS_DIR = SHOWREEL_DEPS;
const deps = await import(pathToFileURL(join(SHOWREEL_SCRIPTS, 'ensure-deps.mjs')).href);
const sello = join(SHOWREEL_DEPS, '.pinned');
const chromiumListo = existsSync(sello) && readFileSync(sello, 'utf8').trim() === deps.PLAYWRIGHT_VERSION;

if (chromiumListo) {
  ok('Chromium para grabar (playwright ' + deps.PLAYWRIGHT_VERSION + ')');
} else if (soloRevisar) {
  falta('Chromium para grabar: no instalado todavía');
} else {
  console.log('  ...     instalando playwright ' + deps.PLAYWRIGHT_VERSION + ' + Chromium (una sola vez, ~90 MB)');
  try {
    deps.ensureDeps({ quiet: true });
    ok('Chromium para grabar instalado');
  } catch (e) {
    falta('Chromium: ' + (e.message || e));
  }
}

console.log(faltaAlgo
  ? (soloRevisar ? 'Falta preparar esta PC: corre preparar.mjs sin --revisar.' : 'Hubo errores: revisa los mensajes de arriba.')
  : 'Todo listo para grabar.');
process.exit(faltaAlgo ? 1 : 0);
