#!/usr/bin/env node
// inspeccionar.mjs — lista los elementos con los que se puede interactuar en una
// página (botones, enlaces, campos, selects) con un selector CSS único para
// cada uno, para escribir los pasos del guion sin adivinar.
//
//   node inspeccionar.mjs --proyecto <dir> [--url <url>] [--max 150]
//
// Abre la página en el Chromium de showreel con el mismo ancho que la
// grabación y, si guion.sesion existe, con la sesión iniciada.

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SHOWREEL_DEPS } from './lib/entorno.mjs';
import { resolverUrl, rutasProyecto } from './lib/guion.mjs';

function leerArgs(argv) {
  const a = { max: 150 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--proyecto') a.proyecto = argv[++i];
    else if (k === '--url') a.url = argv[++i];
    else if (k === '--max') a.max = Number(argv[++i]);
    else throw new Error('argumento desconocido: ' + k);
  }
  if (!a.proyecto) throw new Error('uso: node inspeccionar.mjs --proyecto <dir> [--url <url>]');
  return a;
}

// Corre dentro de la página: devuelve [{ sel, tipo, texto }].
function elementosInteractivos(max) {
  const unico = (s) => { try { return document.querySelectorAll(s).length === 1; } catch { return false; } };
  const comillas = (v) => v.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const selector = (el) => {
    const tag = el.tagName.toLowerCase();
    if (el.id && unico('#' + CSS.escape(el.id))) return '#' + CSS.escape(el.id);
    for (const attr of ['data-testid', 'data-test', 'data-cy', 'name', 'aria-label', 'placeholder', 'title', 'href']) {
      const v = el.getAttribute(attr);
      const s = v && `${tag}[${attr}="${comillas(v)}"]`;
      if (s && unico(s)) return s;
    }
    const partes = [];
    for (let n = el; n && n.nodeType === 1 && n !== document.body; n = n.parentElement) {
      if (n.id && unico('#' + CSS.escape(n.id))) { partes.unshift('#' + CSS.escape(n.id)); break; }
      let i = 1;
      for (let h = n.previousElementSibling; h; h = h.previousElementSibling) if (h.tagName === n.tagName) i++;
      partes.unshift(`${n.tagName.toLowerCase()}:nth-of-type(${i})`);
    }
    return partes.join(' > ');
  };
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && st.visibility !== 'hidden' && st.display !== 'none';
  };
  const texto = (el) => {
    // Un <label> que envuelve al campo incluye su texto (en un select, todas las opciones).
    const etiqueta = el.labels && el.labels[0] ? el.labels[0].innerText.replace(el.innerText || '', '') : '';
    const t = etiqueta.trim() || el.getAttribute('aria-label')
      || el.getAttribute('placeholder') || el.innerText || el.value || el.getAttribute('title') || '';
    return t.replace(/\s+/g, ' ').trim().slice(0, 60);
  };
  const consulta = 'h1, h2, h3, a[href], button, input:not([type=hidden]), select, textarea, ' +
    '[role=button], [role=link], [role=tab], [role=menuitem], [role=checkbox], [onclick]';
  return [...document.querySelectorAll(consulta)].filter(visible).slice(0, max).map((el) => ({
    sel: selector(el),
    tipo: el.tagName.toLowerCase() + (el.type && el.tagName !== 'BUTTON' ? ':' + el.type : '') +
      (el.getAttribute('role') ? '[' + el.getAttribute('role') + ']' : ''),
    texto: texto(el),
    opciones: el.tagName === 'SELECT' ? [...el.options].map((o) => o.text.trim()).filter(Boolean).slice(0, 12) : undefined,
  }));
}

async function main() {
  const a = leerArgs(process.argv.slice(2));
  const rutas = rutasProyecto(a.proyecto);
  const g = existsSync(rutas.guion) ? JSON.parse(readFileSync(rutas.guion, 'utf8')) : {};
  const url = a.url || g.url;
  if (!url) throw new Error('falta --url (y guion.json no tiene "url")');
  const sesion = g.sesion ? resolve(rutas.raiz, g.sesion) : null;

  const pw = join(SHOWREEL_DEPS, 'node_modules', 'playwright', 'index.mjs');
  if (!existsSync(pw)) throw new Error('falta Playwright: corre primero preparar.mjs');
  process.env.PLAYWRIGHT_BROWSERS_PATH = join(SHOWREEL_DEPS, 'ms-playwright');
  const { chromium } = await import(pathToFileURL(pw).href);

  // Mismo trato del TLS que rec.mjs: sin esto, un certificado autofirmado
  // (https://localhost del INADEH) tumba la navegacion y se imprime about:blank
  // sin ningun error, como si la pagina no tuviera elementos.
  const tlsInseguro = process.env.SHOWREEL_INSECURE_TLS === '1';
  const navegador = await chromium.launch(tlsInseguro ? { args: ['--ignore-certificate-errors'] } : {});
  try {
    const ancho = g.ancho || 1600;
    const contexto = await navegador.newContext({
      viewport: { width: ancho, height: Math.round(ancho * 9 / 16) },
      ...(tlsInseguro ? { ignoreHTTPSErrors: true } : {}),
      ...(sesion && existsSync(sesion) ? { storageState: sesion } : {}),
    });
    const pagina = await contexto.newPage();
    await pagina.goto(resolverUrl(url, rutas.raiz), { waitUntil: 'networkidle', timeout: 45000 }).catch(() => {});
    console.log(`# ${await pagina.title()} — ${pagina.url()}`);
    for (const e of await pagina.evaluate(elementosInteractivos, a.max)) {
      console.log(`${e.sel}\t${e.tipo}\t${e.texto}${e.opciones ? '\topciones: ' + e.opciones.join(' | ') : ''}`);
    }
  } finally {
    await navegador.close();
  }
}

main().catch((e) => {
  console.error('inspeccionar: ' + (e.message || e));
  process.exit(2);
});
