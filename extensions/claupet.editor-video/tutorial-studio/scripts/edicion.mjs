#!/usr/bin/env node
// edicion.mjs — crea y revisa la edición de un proyecto (edicion.json).
//
//   node edicion.mjs crear   --proyecto <dir> [--forzar]   escribe la edición de siempre
//   node edicion.mjs revisar --proyecto <dir>              valida y muestra la línea de tiempo
//
// La línea de tiempo de "revisar" es estimada: sale de las duraciones y del
// ajuste a la voz, sin codificar nada. El render real puede variar en un cuadro.

import { existsSync } from 'node:fs';
import { relative } from 'node:path';
import { edicionDesdeGuion, escenasSinUsar, guardarEdicion, leerEdicion, rutaEdicion } from './lib/edicion.mjs';
import { abrirProyecto, estimarLinea } from './lib/montaje.mjs';

function leerArgs(argv) {
  const a = { accion: argv[0], forzar: false };
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--proyecto') a.proyecto = argv[++i];
    else if (k === '--forzar') a.forzar = true;
    else throw new Error('argumento desconocido: ' + k);
  }
  if (!['crear', 'revisar'].includes(a.accion)) throw new Error('uso: edicion.mjs crear|revisar --proyecto <dir> [--forzar]');
  if (!a.proyecto) throw new Error('falta --proyecto <carpeta del tutorial>');
  return a;
}

function crear(a) {
  const { guion, rutas } = leerEdicion(a.proyecto, { usarArchivo: false });
  const archivo = rutaEdicion(rutas);
  if (existsSync(archivo) && !a.forzar) throw new Error(`ya existe ${relative(process.cwd(), archivo)}: usa --forzar para volver a la edición de siempre`);
  const ed = guardarEdicion(rutas, edicionDesdeGuion(guion), guion);
  console.log(`OK ${relative(process.cwd(), archivo)} · revisión ${ed.revision} · ${ed.clips.length} clips`);
}

function revisar(a) {
  const ctx = abrirProyecto(a.proyecto);
  const linea = estimarLinea(ctx);
  const seg = (x) => x.toFixed(1).padStart(5) + ' s';
  console.log(ctx.desdeArchivo ? `edicion.json · revisión ${ctx.edicion.revision}` : 'sin edicion.json: edición de siempre');
  console.log('clip'.padEnd(22) + 'escena'.padEnd(22) + 'inicio   fin      voz      transición');
  for (const [i, f] of linea.entries()) {
    const c = ctx.edicion.clips[i];
    console.log(f.id.padEnd(22) + f.escena.padEnd(22) + seg(f.inicio) + '  ' + seg(f.fin) + '  ' + (f.voz ? seg(f.voz) : '     —') + '    ' + (i === 0 ? '' : c.transicion));
  }
  const total = linea.length ? linea[linea.length - 1].fin : 0;
  console.log(`total estimado: ${total.toFixed(1)} s`);
  const sueltas = escenasSinUsar(ctx.edicion, ctx.guion);
  if (sueltas.length) console.log('AVISO: escenas del guion que no están en la edición: ' + sueltas.join(', '));
}

try {
  const a = leerArgs(process.argv.slice(2));
  if (a.accion === 'crear') crear(a);
  else revisar(a);
  process.exit(0);
} catch (e) {
  console.error('edicion: ' + (e.message || e));
  process.exit(e.message && e.message.startsWith('uso:') ? 2 : 1);
}
