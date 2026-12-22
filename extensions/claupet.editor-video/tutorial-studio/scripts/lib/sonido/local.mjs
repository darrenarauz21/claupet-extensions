// local.mjs — instala y arranca ACE-Step 1.5 en la máquina de la persona.
//
// Necesita git y uv (https://docs.astral.sh/uv/) en el PATH. Clona la versión
// fijada del repositorio oficial en ~/.tutorial-studio/ace-step-1.5 y corre
// `uv sync` (Python 3.11 y sus paquetes, unos GB). Los modelos (de 5 a 9 GB)
// se bajan solos la primera vez que arranca el servidor. Rinde mejor con una
// GPU NVIDIA, AMD o Apple; en CPU funciona pero tarda mucho más.

import { spawnSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { HOME } from '../entorno.mjs';
import { ErrorSonido } from './red.mjs';

export const REPO_ACESTEP = 'https://github.com/ace-step/ACE-Step-1.5';
export const VERSION_ACESTEP = 'v0.1.8';
export const CARPETA_ACESTEP = join(HOME, 'ace-step-1.5');
export const PUERTO_ACESTEP = 8001;

function tiene(programa) {
  const r = spawnSync(programa, ['--version'], { stdio: 'ignore', shell: false });
  return r.status === 0;
}

function correr(programa, args, cwd) {
  const r = spawnSync(programa, args, { cwd, stdio: 'inherit', shell: false });
  if (r.status !== 0) throw new ErrorSonido(`falló: ${programa} ${args.join(' ')}`);
}

export function acestepInstalado() {
  return existsSync(join(CARPETA_ACESTEP, 'pyproject.toml'));
}

// Instala (o actualiza a la versión fijada). Muestra la salida de git y uv.
export function prepararAceStep() {
  const faltan = ['git', 'uv'].filter((p) => !tiene(p));
  if (faltan.length) {
    throw new ErrorSonido(`Faltan ${faltan.join(' y ')} en el PATH. git: https://git-scm.com/downloads · uv: https://docs.astral.sh/uv/getting-started/installation/`);
  }
  if (!acestepInstalado()) {
    correr('git', ['clone', '--depth', '1', '--branch', VERSION_ACESTEP, REPO_ACESTEP, CARPETA_ACESTEP]);
  } else {
    correr('git', ['fetch', '--depth', '1', 'origin', 'tag', VERSION_ACESTEP], CARPETA_ACESTEP);
    correr('git', ['checkout', '--quiet', VERSION_ACESTEP], CARPETA_ACESTEP);
  }
  correr('uv', ['sync'], CARPETA_ACESTEP);
  return CARPETA_ACESTEP;
}

// Arranca el servidor en primer plano (Ctrl+C lo detiene). Solo escucha en
// esta máquina; para ofrecerlo a otras, use un proxy con https y clave.
export function iniciarAceStep({ puerto = PUERTO_ACESTEP } = {}) {
  if (!acestepInstalado()) throw new ErrorSonido('ACE-Step no está instalado: corra primero `node sonido.mjs preparar-acestep`.');
  const hijo = spawn('uv', ['run', 'acestep-api', '--host', '127.0.0.1', '--port', String(puerto)], { cwd: CARPETA_ACESTEP, stdio: 'inherit', shell: false });
  return new Promise((ok) => hijo.on('close', ok));
}
