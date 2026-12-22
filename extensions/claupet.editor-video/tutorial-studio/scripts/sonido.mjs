#!/usr/bin/env node
// sonido.mjs — música y efectos desde la consola (skills/sonido).
//
//   node sonido.mjs estado
//   node sonido.mjs preparar-acestep            # instala ACE-Step 1.5 en esta máquina
//   node sonido.mjs iniciar-acestep             # arranca su servidor en 127.0.0.1:8001
//   node sonido.mjs musica --proyecto <carpeta> --nombre fondo --descripcion "..." --duracion 30
//          [--proveedor acestep|elevenlabs] [--bpm 125] [--tonalidad "C Major"] [--compas 4] [--semilla 7] [--reemplazar]
//   node sonido.mjs efecto --proyecto <carpeta> --nombre clic --descripcion "..." [--duracion 1.5] [--reemplazar]
//
// El audio queda en <carpeta>/audio/<nombre>.mp3, con <nombre>.json al lado.

import { estadoSonido, generarSonido } from './lib/sonido/index.mjs';
import { iniciarAceStep, prepararAceStep } from './lib/sonido/local.mjs';

const ACCIONES = ['estado', 'preparar-acestep', 'iniciar-acestep', 'musica', 'efecto'];

function leerArgs(argv) {
  const a = { accion: argv[0] };
  const numeros = { '--duracion': 'duracion', '--bpm': 'bpm', '--compas': 'compas', '--semilla': 'semilla', '--influencia': 'influencia' };
  const textos = { '--proyecto': 'proyecto', '--nombre': 'nombre', '--descripcion': 'descripcion', '--proveedor': 'proveedor', '--tonalidad': 'tonalidad', '--letra': 'letra' };
  for (let i = 1; i < argv.length; i++) {
    const k = argv[i];
    if (numeros[k]) a[numeros[k]] = Number(argv[++i]);
    else if (textos[k]) a[textos[k]] = argv[++i];
    else if (k === '--reemplazar') a.reemplazar = true;
    else if (k === '--bucle') a.bucle = true;
    else throw new Error(`argumento desconocido: ${k}`);
  }
  if (!ACCIONES.includes(a.accion)) throw new Error(`uso: node sonido.mjs <${ACCIONES.join('|')}> ...`);
  return a;
}

async function main() {
  const a = leerArgs(process.argv.slice(2));
  if (a.accion === 'estado') {
    for (const p of await estadoSonido()) console.log(`${p.disponible ? 'listo  ' : 'no     '} ${p.proveedor.padEnd(11)} ${p.sirve_para.join(', ').padEnd(16)} ${p.detalle}`);
    return;
  }
  if (a.accion === 'preparar-acestep') {
    console.log(`OK ACE-Step instalado en ${prepararAceStep()}\nArránquelo con: node sonido.mjs iniciar-acestep (la primera vez baja los modelos, varios GB).`);
    return;
  }
  if (a.accion === 'iniciar-acestep') {
    process.exitCode = await iniciarAceStep();
    return;
  }
  if (!a.proyecto) throw new Error('falta --proyecto <carpeta>');
  const { accion, proyecto, ...pedido } = a;
  const r = await generarSonido(proyecto, { tipo: accion, proveedor: pedido.proveedor || (accion === 'efecto' ? 'elevenlabs' : 'acestep'), ...pedido }, { avance: (t) => console.log('· ' + t) });
  console.log(`OK ${r.archivo} (${r.proveedor}, ${Math.round(r.bytes / 1024)} KB)`);
}

main().catch((e) => {
  console.error('sonido: ' + (e.message || e));
  process.exit(1);
});
