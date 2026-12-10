// seguro.mjs — cuidados al escribir dentro de un proyecto que puede venir de
// otra persona (un zip o un clon conservan enlaces simbólicos) y candados para
// que dos procesos no pisen el mismo archivo.

import { closeSync, lstatSync, openSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from 'node:fs';
import { isAbsolute, relative } from 'node:path';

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
