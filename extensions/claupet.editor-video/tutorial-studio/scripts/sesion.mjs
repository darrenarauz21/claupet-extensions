#!/usr/bin/env node
// sesion.mjs — guarda una sesión iniciada para grabar sistemas que piden login.
// Abre una ventana de Chrome (o Edge en Windows); la persona entra con su
// usuario y cierra la ventana. Las cookies y el localStorage quedan en
// <proyecto>/.sesion/estado.json, que grabar.mjs usa si guion.sesion apunta ahí.
//
//   node sesion.mjs --proyecto <dir> --url <página de login> [--minutos 10]
//
// El archivo contiene la sesión real: no se comparte ni se sube a git.

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SHOWREEL_DEPS } from './lib/entorno.mjs';
import { rutasProyecto } from './lib/guion.mjs';

function leerArgs(argv) {
  const a = { minutos: 10 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--proyecto') a.proyecto = argv[++i];
    else if (k === '--url') a.url = argv[++i];
    else if (k === '--minutos') a.minutos = Number(argv[++i]);
    else throw new Error('argumento desconocido: ' + k);
  }
  if (!a.proyecto || !a.url) throw new Error('uso: node sesion.mjs --proyecto <dir> --url <página de login>');
  return a;
}

// El Chromium de showreel es "headless shell" y no abre ventanas, así que se
// usa el navegador instalado en la PC a través del mismo Playwright.
async function abrirNavegador() {
  const pw = join(SHOWREEL_DEPS, 'node_modules', 'playwright', 'index.mjs');
  if (!existsSync(pw)) throw new Error('falta Playwright: corre primero preparar.mjs');
  const { chromium } = await import(pathToFileURL(pw).href);
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({ channel, headless: false, args: ['--ignore-certificate-errors'] });
    } catch { /* se prueba el siguiente */ }
  }
  throw new Error('no se encontró Google Chrome ni Microsoft Edge instalados');
}

async function main() {
  const a = leerArgs(process.argv.slice(2));
  const rutas = rutasProyecto(a.proyecto);
  const carpeta = join(rutas.raiz, '.sesion');
  const destino = join(carpeta, 'estado.json');
  mkdirSync(carpeta, { recursive: true });
  writeFileSync(join(carpeta, '.gitignore'), '*\n');

  const navegador = await abrirNavegador();
  const contexto = await navegador.newContext({ viewport: null, ignoreHTTPSErrors: true });
  const pagina = await contexto.newPage();
  await pagina.goto(a.url);
  console.log('Inicia sesión en la ventana que se abrió y luego CIÉRRALA para guardar.');

  // Se guarda cada 2 s mientras la ventana sigue abierta: al cerrarla ya no se
  // puede leer el contexto, así que vale la última copia.
  let guardadas = 0;
  const limite = Date.now() + a.minutos * 60000;
  while (navegador.isConnected() && pagina.isClosed() === false && Date.now() < limite) {
    try {
      await contexto.storageState({ path: destino });
      guardadas++;
    } catch { /* la ventana se está cerrando */ }
    await new Promise((r) => setTimeout(r, 2000));
  }
  await navegador.close().catch(() => {});

  if (!guardadas) throw new Error('no se alcanzó a guardar la sesión');
  console.log('OK sesión guardada en ' + destino);
  console.log('En guion.json pon:  "sesion": ".sesion/estado.json"');
}

main().catch((e) => {
  console.error('sesion: ' + (e.message || e));
  process.exit(2);
});
