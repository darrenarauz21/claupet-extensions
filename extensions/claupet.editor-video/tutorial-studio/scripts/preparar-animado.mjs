#!/usr/bin/env node
// preparar-animado.mjs — deja esta PC lista para producir video animado narrado.
//
// Revisa e instala lo que hace falta:
//   - Node 18+
//   - ffmpeg con libx264 (del sistema, o ffmpeg-static en ~/.tutorial-studio)
//   - las skills de HyperFrames en ~/.claude/skills
//   - el paquete hyperframes en la caché de npx
//
// La API key de ElevenLabs no se revisa aquí: vive en el llavero del sistema y
// solo la recibe el servidor MCP "voz" (herramienta consultar_creditos).
//
// Uso:
//   node preparar-animado.mjs            instala lo que falte
//   node preparar-animado.mjs --revisar  solo informa, no instala

import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import {
  HERRAMIENTAS, FFMPEG_STATIC_VERSION, HYPERFRAMES_VERSION,
  ffmpegIncluido, ffmpegSistemaSirve, npm,
} from './lib/entorno.mjs';

const soloRevisar = process.argv.includes('--revisar');

let faltaAlgo = false;
const ok = (m) => console.log('  [ok]    ' + m);
const falta = (m) => { faltaAlgo = true; console.log('  [falta] ' + m); };
const info = (m) => console.log('  ...     ' + m);

const SKILLS_DIR = join(homedir(), '.claude', 'skills');
const SKILLS_NECESARIAS = ['hyperframes', 'hyperframes-cli', 'hyperframes-registry'];

console.log('\nPreparando esta PC para video animado narrado\n');

// ---------------------------------------------------------------- 1. Node
const nodeMayor = Number(process.versions.node.split('.')[0]);
if (nodeMayor >= 18) ok('Node ' + process.versions.node);
else falta('Node ' + process.versions.node + ': hace falta 18 o superior (nodejs.org)');

// ---------------------------------------------------------------- 2. ffmpeg + ffprobe
// HyperFrames invoca AMBOS por PATH. Ojo: ffmpeg-static trae solo ffmpeg; el
// ffprobe viene en otro paquete y en otra carpeta. Para no pedir dos rutas,
// se copian los dos binarios a una sola carpeta: ~/.tutorial-studio/herramientas/bin
const BIN = join(HERRAMIENTAS, 'bin');
const EXE = process.platform === 'win32' ? '.exe' : '';
const FFPROBE_STATIC_VERSION = '3.1.0';

const enPath = (cmd) => {
  const r = spawnSync(cmd, ['-version'], { encoding: 'utf8', shell: process.platform === 'win32' });
  return r.status === 0;
};
const instalarEn = (spec) => {
  mkdirSync(HERRAMIENTAS, { recursive: true });
  const pkg = join(HERRAMIENTAS, 'package.json');
  if (!existsSync(pkg)) {
    writeFileSync(pkg, JSON.stringify({ name: 'tutorial-studio-herramientas', private: true }, null, 2) + '\n');
  }
  // Sin --ignore-scripts: el postinstall es el que baja el binario.
  return npm(['install', spec, '--save-exact', '--no-audit', '--no-fund'], HERRAMIENTAS);
};
const ffprobeIncluido = () => {
  const pkg = join(HERRAMIENTAS, 'package.json');
  if (!existsSync(pkg)) return null;
  try {
    const m = createRequire(pkg)('ffprobe-static');
    const p = typeof m === 'string' ? m : m && m.path;
    return p && existsSync(p) ? p : null;
  } catch { return null; }
};

let rutaFfmpeg = null;
const sistemaCompleto = ffmpegSistemaSirve() && enPath('ffprobe');

if (sistemaCompleto) {
  ok('ffmpeg y ffprobe del sistema (con libx264) — ya están en el PATH');
} else {
  if (ffmpegSistemaSirve() && !enPath('ffprobe')) {
    info('hay ffmpeg en el PATH pero no ffprobe; HyperFrames necesita los dos');
  }
  // ffmpeg
  let binFf = ffmpegIncluido();
  if (!binFf && !soloRevisar) {
    info('instalando ffmpeg-static ' + FFMPEG_STATIC_VERSION + ' (una sola vez, ~70 MB)');
    instalarEn('ffmpeg-static@' + FFMPEG_STATIC_VERSION);
    binFf = ffmpegIncluido();
  }
  // ffprobe
  let binFp = ffprobeIncluido();
  if (!binFp && !soloRevisar) {
    info('instalando ffprobe-static ' + FFPROBE_STATIC_VERSION);
    instalarEn('ffprobe-static@' + FFPROBE_STATIC_VERSION);
    binFp = ffprobeIncluido();
  }

  if (binFf && binFp) {
    // los dos juntos en una sola carpeta, para que baste con anteponer una ruta
    mkdirSync(BIN, { recursive: true });
    copyFileSync(binFf, join(BIN, 'ffmpeg' + EXE));
    copyFileSync(binFp, join(BIN, 'ffprobe' + EXE));
    rutaFfmpeg = BIN;
    ok('ffmpeg y ffprobe listos en ' + BIN);
  } else if (soloRevisar) {
    if (!binFf) falta('ffmpeg: no hay uno del sistema con libx264 ni el incluido');
    if (!binFp) falta('ffprobe: falta (HyperFrames lo necesita además de ffmpeg)');
  } else {
    falta('ffmpeg/ffprobe: falló la instalación. Instala ffmpeg completo a mano '
      + '(Windows: winget install Gyan.FFmpeg · Mac: brew install ffmpeg) y reinicia la terminal.');
  }
}

// ---------------------------------------------------------------- 3. Skills de HyperFrames
const presentes = SKILLS_NECESARIAS.filter((s) => existsSync(join(SKILLS_DIR, s, 'SKILL.md')));
if (presentes.length === SKILLS_NECESARIAS.length) {
  ok('skills de HyperFrames en ~/.claude/skills (' + presentes.join(', ') + ')');
} else if (soloRevisar) {
  falta('skills de HyperFrames: faltan ' + SKILLS_NECESARIAS.filter((s) => !presentes.includes(s)).join(', '));
} else {
  info('instalando las skills de HyperFrames en ~/.claude/skills');
  const r = process.platform === 'win32'
    ? spawnSync('npx --yes hyperframes@' + HYPERFRAMES_VERSION + ' skills update', { stdio: 'inherit', shell: true })
    : spawnSync('npx', ['--yes', 'hyperframes@' + HYPERFRAMES_VERSION, 'skills', 'update'], { stdio: 'inherit' });
  const ahora = SKILLS_NECESARIAS.filter((s) => existsSync(join(SKILLS_DIR, s, 'SKILL.md')));
  if (ahora.length === SKILLS_NECESARIAS.length) {
    ok('skills de HyperFrames instaladas — reinicia Claude Code para que las cargue');
  } else if (r.status === 0) {
    falta('skills de HyperFrames: el comando corrió pero no aparecieron todas. Corre a mano: npx hyperframes skills update');
  } else {
    falta('skills de HyperFrames: falló "npx hyperframes skills update" (¿hay internet?)');
  }
}

// ---------------------------------------------------------------- 4. CLI de HyperFrames
const ver = process.platform === 'win32'
  ? spawnSync('npx --yes hyperframes@' + HYPERFRAMES_VERSION + ' --version', { encoding: 'utf8', shell: true })
  : spawnSync('npx', ['--yes', 'hyperframes@' + HYPERFRAMES_VERSION, '--version'], { encoding: 'utf8' });
if (ver.status === 0) ok('CLI de HyperFrames ' + HYPERFRAMES_VERSION + ' en la caché de npx');
else falta('CLI de HyperFrames: no responde. Revisa la conexión a internet.');

// ---------------------------------------------------------------- Resumen
console.log('');
if (rutaFfmpeg) {
  console.log('IMPORTANTE — ffmpeg no está en el PATH del sistema.');
  console.log('Antes de "npm run render", antepón su carpeta:');
  console.log('');
  console.log('  PATH_FFMPEG=' + rutaFfmpeg);
  console.log('');
}
if (faltaAlgo) {
  console.log('Faltan cosas (ver [falta] arriba).');
  process.exit(1);
}
console.log('Todo listo para producir video animado.');
