#!/usr/bin/env node
// editor.mjs — abre el editor del montaje de un proyecto en el navegador.
//
//   node editor.mjs --proyecto <dir> [--puerto N] [--sin-abrir]
//
// Sirve la página en http://127.0.0.1:<puerto> (un puerto libre si no se da) y
// abre el navegador con un enlace de un solo token. Sigue corriendo hasta Ctrl+C.
// Lo que se cambia en la página se guarda en <dir>/edicion.json; lo que cambia
// el agente con las herramientas MCP aparece en la página sin recargar.

import { abrirEditor, abrirNavegador } from './lib/servidor-editor.mjs';

function leerArgs(argv) {
  const a = { abrir: true, puerto: 0 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--proyecto') a.proyecto = argv[++i];
    else if (k === '--puerto') a.puerto = Number(argv[++i]);
    else if (k === '--sin-abrir') a.abrir = false;
    else throw new Error('argumento desconocido: ' + k);
  }
  if (!a.proyecto) throw new Error('falta --proyecto <carpeta del tutorial>');
  if (!Number.isInteger(a.puerto) || a.puerto < 0 || a.puerto > 65535) throw new Error('--puerto debe ser un número de 0 a 65535');
  return a;
}

async function main() {
  const a = leerArgs(process.argv.slice(2));
  const editor = await abrirEditor(a.proyecto, { puerto: a.puerto });
  console.log(`Editor en ${editor.url}`);
  console.log('El enlace lleva la llave de acceso: no lo compartas. Ctrl+C para cerrar.');
  if (a.abrir) abrirNavegador(editor.url);
  const salir = async () => { await editor.cerrar(); process.exit(0); };
  process.on('SIGINT', salir);
  process.on('SIGTERM', salir);
}

main().catch((e) => {
  console.error('editor: ' + (e.message || e));
  process.exit(2);
});
