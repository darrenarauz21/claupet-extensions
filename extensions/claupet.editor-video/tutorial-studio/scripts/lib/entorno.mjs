// entorno.mjs — rutas, ffmpeg y variables de entorno compartidas por los scripts.
//
// Lo pesado (Chromium de showreel y ffmpeg) vive en ~/.tutorial-studio y no
// dentro del plugin: la carpeta del plugin cambia con cada versión y se
// volvería a descargar todo en cada actualización.

import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

export const PLUGIN_ROOT = join(HERE, '..', '..');
export const SHOWREEL_SCRIPTS = join(PLUGIN_ROOT, 'vendor', 'showreel', 'scripts');
export const HOME = process.env.TUTORIAL_STUDIO_HOME || join(homedir(), '.tutorial-studio');
export const SHOWREEL_DEPS = join(HOME, 'showreel-deps');
export const HERRAMIENTAS = join(HOME, 'herramientas');
export const FFMPEG_STATIC_VERSION = '5.3.0';
// CLI de HyperFrames que usan preparar-animado.mjs (render) y verificar-voz.mjs (transcripción).
export const HYPERFRAMES_VERSION = '0.8.185';

// ffmpeg del sistema solo sirve si trae libx264: showreel exporta mp4 en H.264.
export function ffmpegSistemaSirve() {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], { encoding: 'utf8' });
  return r.status === 0 && /libx264/.test(r.stdout);
}

// Binario que instala preparar.mjs con el paquete npm ffmpeg-static.
export function ffmpegIncluido() {
  const pkg = join(HERRAMIENTAS, 'package.json');
  if (!existsSync(pkg)) return null;
  try {
    const bin = createRequire(pkg)('ffmpeg-static');
    return bin && existsSync(bin) ? bin : null;
  } catch {
    return null;
  }
}

// Devuelve { bin, origen } o null si no hay ningún ffmpeg usable.
export function resolverFfmpeg() {
  if (ffmpegSistemaSirve()) return { bin: 'ffmpeg', origen: 'sistema' };
  const bin = ffmpegIncluido();
  return bin ? { bin, origen: 'incluido' } : null;
}

// En Windows la variable se llama "Path"; al copiar process.env a un objeto
// plano la comparación deja de ignorar mayúsculas, así que se busca la clave.
function anteponerAlPath(env, dir) {
  const clave = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
  return { ...env, [clave]: dir + delimiter + (env[clave] || '') };
}

// Entorno para los procesos de showreel: su Chromium en ~/.tutorial-studio y,
// si no hay ffmpeg del sistema, el incluido primero en el PATH (showreel lo
// llama por nombre).
export function entornoShowreel() {
  let env = { ...process.env, SHOWREEL_DEPS_DIR: SHOWREEL_DEPS };
  const ff = resolverFfmpeg();
  if (ff && ff.origen === 'incluido') env = anteponerAlPath(env, dirname(ff.bin));
  return env;
}

// Ejecuta npm de forma portable: en Windows es npm.cmd y necesita shell.
// Solo recibe argumentos literales del propio plugin.
export function npm(args, cwd) {
  const r = process.platform === 'win32'
    ? spawnSync(['npm', ...args].join(' '), { cwd, stdio: 'inherit', shell: true })
    : spawnSync('npm', args, { cwd, stdio: 'inherit' });
  return r.status === 0;
}
