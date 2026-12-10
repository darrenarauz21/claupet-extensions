// seguro.mjs — cuidados al escribir dentro de un proyecto que puede venir de
// otra persona (un zip o un clon conservan enlaces simbólicos) y candados para
// que dos procesos no pisen el mismo archivo.

import { closeSync, lstatSync, openSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';

// Si `dir` está dentro de un worktree secundario de git (como las sesiones que
// abre Claupet), devuelve { raiz, principal }: la raíz de ese worktree y la del
// repositorio principal. Si no, null. Lee los archivos de git en vez de
// ejecutar git, para no correr un git.exe que alguien haya dejado en la carpeta.
export function worktreeGit(dir) {
  let d = resolve(dir);
  for (;;) {
    let st = null;
    try { st = lstatSync(join(d, '.git')); } catch { /* sigue subiendo */ }
    if (st) {
      if (!st.isFile()) return null; // una carpeta .git: es el repositorio principal
      const m = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(join(d, '.git'), 'utf8'));
      if (!m) return null;
      const gitdir = resolve(d, m[1]);
      let comun;
      try { comun = resolve(gitdir, readFileSync(join(gitdir, 'commondir'), 'utf8').trim()); } catch { return null; } // un submódulo
      if (basename(comun) !== '.git') return null; // un repositorio sin carpeta de trabajo
      return { raiz: d, principal: dirname(comun) };
    }
    const padre = dirname(d);
    if (padre === d) return null;
    d = padre;
  }
}

// ¿`ruta` queda dentro de `raiz` (o es ella)? Compara rutas reales.
export function estaDentro(raiz, ruta) {
  const r = relative(realpathSync(raiz), realpathSync(ruta));
  return r === '' || (!r.startsWith('..') && !isAbsolute(r));
}

// Una carpeta del proyecto donde se escribe tiene que estar de verdad dentro
// del proyecto: si es un enlace a otro lado, escribir ahí pisaría archivos ajenos.
export function exigirCarpetaPropia(raiz, carpeta) {
  if (!estaDentro(raiz, carpeta)) throw new Error(`${carpeta} apunta fuera del proyecto (¿un enlace simbólico?): no se escribe ahí`);
}

// Un archivo que se va a sobrescribir no puede ser un enlace simbólico.
export function exigirNoEnlace(archivo) {
  let s;
  try { s = lstatSync(archivo); } catch { return; } // no existe: se crea
  if (s.isSymbolicLink()) throw new Error(`${archivo} es un enlace simbólico: no se sobrescribe`);
}

// Un archivo que se lee y se muestra (toma, voz, salida) tiene que ser un
// archivo común dentro del proyecto.
export function archivoDelProyecto(raiz, archivo) {
  try {
    return lstatSync(archivo).isFile() && estaDentro(raiz, archivo);
  } catch {
    return false;
  }
}

function procesoVivo(pid) {
  if (!pid) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

const dormir = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Candado de archivo con el PID dentro. Un candado de un proceso que ya no
// existe se ignora. Con `esperar` (ms) reintenta antes de rendirse.
// Devuelve la función que lo suelta.
export function tomarCandado(archivo, { esperar = 0, mensaje = 'el archivo está en uso' } = {}) {
  const hasta = Date.now() + esperar;
  for (;;) {
    try {
      const fd = openSync(archivo, 'wx');
      writeFileSync(fd, String(process.pid));
      closeSync(fd);
      return () => { try { unlinkSync(archivo); } catch { /* ya no está */ } };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let pid = 0;
      try { pid = Number(readFileSync(archivo, 'utf8')) || 0; } catch { /* lo soltaron recién */ }
      if (pid && !procesoVivo(pid)) {
        try { unlinkSync(archivo); } catch { /* otro lo borró */ }
        continue;
      }
      if (Date.now() >= hasta) throw new Error(`${mensaje}${pid ? ` (proceso ${pid})` : ''}`);
      dormir(25);
    }
  }
}

export const tieneControl = (s) => /[\u0000-\u001f\u007f]/.test(s);
