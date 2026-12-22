// servidor-editor.mjs — sirve la página del editor de un proyecto en
// http://127.0.0.1:<puerto>. Lo arrancan scripts/editor.mjs y la herramienta
// editor_open del servidor MCP.
//
// Seguridad (la página puede guardar la edición y lanzar renders):
//   - Solo escucha en 127.0.0.1.
//   - Se entra con un enlace de un solo uso: /abrir?t=<enlace> vale una vez y
//     por ENLACE_VIGENTE ms. Al usarlo se crea una sesión aparte, aleatoria, que
//     queda en una cookie HttpOnly y SameSite=Strict. Así el enlace que pasó por
//     la línea de comandos del navegador, el historial o el registro del agente
//     ya no sirve para entrar.
//   - El Host tiene que ser el del servidor (contra DNS rebinding) y los POST
//     tienen que venir de la misma página (Origin).
//   - Los archivos se piden por id de escena, validado contra el guion; nunca
//     por ruta. Tienen que ser archivos comunes dentro del proyecto. Los
//     estáticos son una lista fija. El logo y la fuente de la marca se piden
//     por nombre fijo (/media/marca/logo y /media/marca/fuente) y salen de
//     marca.json validado.

import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, mkdirSync, readFileSync, statSync, watch } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { guardarEdicion, leerEdicion } from './edicion.mjs';
import { rutasProyecto } from './guion.mjs';
import { pedirAlAsistente } from './asistente.mjs';
import { consultarCreditos, faltaPara, hayClaupet, hayClave, motorDe, motorPorDefecto, vocesDisponibles } from './motor-voz.mjs';
import { VOCES_CLAUPET } from './voz-claupet.mjs';
import { ajustesDeEscena, guardarAjustesVoz, regenerarVoces, resumenVoces } from './voces.mjs';
import { abrirProyecto } from './montaje.mjs';
import { lanzarRender, miniaturasDeEscena, ondaDeEscena, palabrasDeEscena, vistaProyecto } from './proyecto.mjs';
import { archivoDelProyecto, exigirCarpetaPropia } from './seguro.mjs';
import { guardarMarca, leerMarca } from './marca.mjs';
import { IDS_PLANTILLAS } from '../../motion/catalogo.js';

const AQUI = dirname(fileURLToPath(import.meta.url));
const PAGINA = join(AQUI, '..', '..', 'editor');
const MOTION = join(AQUI, '..', '..', 'motion');
const JS = 'text/javascript; charset=utf-8';
const ESTATICOS = {
  '/': { archivo: join(PAGINA, 'index.html'), tipo: 'text/html; charset=utf-8' },
  '/editor.css': { archivo: join(PAGINA, 'editor.css'), tipo: 'text/css; charset=utf-8' },
  '/editor.js': { archivo: join(PAGINA, 'editor.js'), tipo: JS },
  '/plantillas.js': { archivo: join(PAGINA, 'plantillas.js'), tipo: JS },
  '/operaciones.mjs': { archivo: join(AQUI, 'operaciones.mjs'), tipo: JS },
  // El motor de las plantillas: el mismo que usa la exportación.
  ...Object.fromEntries(['dibujo', 'catalogo', 'motor'].map((n) => [`/motion/${n}.js`, { archivo: join(MOTION, n + '.js'), tipo: JS }])),
  ...Object.fromEntries(IDS_PLANTILLAS.map((id) => [`/motion/plantillas/${id}.js`, { archivo: join(MOTION, 'plantillas', id + '.js'), tipo: JS }])),
};
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const MAX_CUERPO = 1024 * 1024;
const LATIDO = 25000;
const ENLACE_VIGENTE = 10 * 60 * 1000;
const MAX_PEDIDO = 4000;

const abiertos = new Map(); // raíz del proyecto → editor en marcha

// Cierra todos los editores abiertos por este proceso.
export async function cerrarEditores() {
  await Promise.all([...abiertos.values()].map((e) => e.cerrar()));
}

const aleatorio = () => randomBytes(24).toString('base64url');

function iguales(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
}

function cookie(req, nombre) {
  for (const parte of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nombre) return v.join('=');
  }
  return null;
}

function json(res, codigo, datos) {
  const cuerpo = JSON.stringify(datos);
  res.writeHead(codigo, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(cuerpo);
}

function texto(res, codigo, mensaje) {
  res.writeHead(codigo, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(mensaje);
}

function leerCuerpo(req) {
  return new Promise((ok, mal) => {
    let tam = 0;
    const partes = [];
    req.on('data', (d) => {
      tam += d.length;
      if (tam > MAX_CUERPO) { mal(new Error('cuerpo demasiado grande')); req.destroy(); return; }
      partes.push(d);
    });
    req.on('end', () => {
      try { ok(JSON.parse(Buffer.concat(partes).toString('utf8') || '{}')); }
      catch { mal(new Error('el cuerpo no es JSON válido')); }
    });
    req.on('error', mal);
  });
}

// Un archivo de video o audio del proyecto, con Range para poder adelantar y
// retroceder. Si el archivo falla a mitad o el navegador corta, se cierra todo.
function servirMedio(req, res, raiz, archivo, tipo) {
  if (!archivoDelProyecto(raiz, archivo)) return texto(res, 404, 'No existe');
  const total = statSync(archivo).size;
  const base = { 'Content-Type': tipo, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  const rango = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  let opciones = {};
  if (!rango) {
    res.writeHead(200, { ...base, 'Content-Length': total });
  } else {
    let ini = rango[1] === '' ? null : Number(rango[1]);
    let fin = rango[2] === '' ? null : Number(rango[2]);
    if (ini === null) { ini = Math.max(0, total - (fin || 0)); fin = total - 1; }
    if (fin === null || fin >= total) fin = total - 1;
    if (ini > fin || ini >= total) {
      res.writeHead(416, { ...base, 'Content-Range': `bytes */${total}` });
      res.end();
      return;
    }
    res.writeHead(206, { ...base, 'Content-Range': `bytes ${ini}-${fin}/${total}`, 'Content-Length': fin - ini + 1 });
    opciones = { start: ini, end: fin };
  }
  pipeline(createReadStream(archivo, opciones), res, () => { /* corte del cliente o error de lectura: pipeline cierra los dos */ });
}

// Arranca (o reutiliza) el editor de un proyecto.
// Devuelve { puerto, url, enlace(), cerrar() }: `url` es un primer enlace de
// un solo uso y `enlace()` crea otro.
export async function abrirEditor(raiz, { puerto = 0 } = {}) {
  const rutas = rutasProyecto(raiz);
  if (abiertos.has(rutas.raiz)) return abiertos.get(rutas.raiz);
  leerEdicion(rutas.raiz); // falla aquí si el proyecto no sirve

  const enlaces = new Map();   // enlace de un solo uso → vence (ms)
  const sesiones = new Set();  // sesiones abiertas con un enlace
  const clientes = new Set();
  const trabajo = { en_curso: false, borrador: true, inicio: null, fin: null, ok: null, texto: '' };
  // El asistente: un pedido a la vez; la sesión de Claude sigue entre pedidos.
  const asistente = { en_curso: false, sesion: null, parar: null, pasos: [] };
  // La regeneración de voces: una tanda a la vez.
  const regeneracion = { en_curso: false, pasos: [] };
  let vocesCache = null; // { hasta, datos }
  let nombreCookie = 'ts';
  let hostsValidos = [];
  let origenes = [];

  const avisar = (tipo, datos = {}) => {
    const linea = `event: cambio\ndata: ${JSON.stringify({ tipo, ...datos })}\n\n`;
    for (const c of clientes) c.write(linea);
  };

  // Cambios hechos fuera de la página (el agente, otra ventana, un render por CLI).
  mkdirSync(rutas.trabajo, { recursive: true });
  exigirCarpetaPropia(rutas.raiz, rutas.trabajo);
  const esperas = new Map();
  const conRetardo = (clave, fn) => {
    clearTimeout(esperas.get(clave));
    esperas.set(clave, setTimeout(fn, 150));
  };
  const vigilar = (carpeta, fn) => {
    const v = watch(carpeta, fn);
    // Sin esto, un EMFILE o la carpeta borrada tumban el proceso (y con él el MCP).
    v.on('error', (e) => console.error('editor: se dejó de vigilar ' + carpeta + ': ' + e.message));
    return v;
  };
  const vigilantes = [
    vigilar(rutas.raiz, (_, archivo) => {
      if (archivo === 'edicion.json') conRetardo('edicion', () => avisar('edicion'));
      if (archivo === 'marca.json') conRetardo('marca', () => avisar('marca'));
    }),
    vigilar(rutas.trabajo, (_, archivo) => {
      if (archivo && String(archivo).endsWith('.linea.json')) conRetardo('render', () => avisar('render'));
    }),
  ];

  const escenaValida = (id) => leerEdicion(rutas.raiz).guion.escenas.some((e) => e.id === id);

  function usarEnlace(valor) {
    const ahora = Date.now();
    for (const [k, vence] of enlaces) if (vence < ahora) enlaces.delete(k);
    for (const k of enlaces.keys()) {
      if (iguales(valor, k)) { enlaces.delete(k); return true; }
    }
    return false;
  }

  function sesionValida(valor) {
    if (!valor) return false;
    for (const s of sesiones) if (iguales(valor, s)) return true;
    return false;
  }

  async function atender(req, res) {
    const url = new URL(req.url, 'http://x');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    if (!hostsValidos.includes(String(req.headers.host || ''))) return texto(res, 421, 'Host no permitido');

    if (req.method === 'GET' && url.pathname === '/abrir') {
      if (!usarEnlace(url.searchParams.get('t') || '')) {
        // Si esta misma persona ya entró, el enlace usado la lleva a la página.
        if (sesionValida(cookie(req, nombreCookie))) {
          res.writeHead(302, { Location: '/', 'Cache-Control': 'no-store' });
          return res.end();
        }
        return texto(res, 403, 'Enlace usado o vencido: pide otro (editor_open, o vuelve a correr editor.mjs).');
      }
      const sesion = aleatorio();
      sesiones.add(sesion);
      res.writeHead(302, { 'Set-Cookie': `${nombreCookie}=${sesion}; HttpOnly; SameSite=Strict; Path=/`, Location: '/', 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (!sesionValida(cookie(req, nombreCookie))) return texto(res, 403, 'Sin acceso: abre el enlace que dio el editor.');
    if (req.method === 'POST' && !origenes.includes(req.headers.origin)) return texto(res, 403, 'Origen no permitido');

    try {
      if (req.method === 'GET' && ESTATICOS[url.pathname]) {
        const e = ESTATICOS[url.pathname];
        res.writeHead(200, { 'Content-Type': e.tipo, 'Cache-Control': 'no-store', 'Content-Security-Policy': CSP });
        return res.end(readFileSync(e.archivo));
      }

      if (req.method === 'GET' && url.pathname === '/api/vista') {
        return json(res, 200, { vista: vistaProyecto(rutas.raiz), trabajo });
      }

      if (req.method === 'GET' && url.pathname === '/api/palabras') {
        const { guion } = leerEdicion(rutas.raiz);
        const escena = url.searchParams.get('escena');
        if (!guion.escenas.some((e) => e.id === escena)) return json(res, 404, { error: 'No es una escena del guion' });
        try { return json(res, 200, { palabras: palabrasDeEscena(rutas, escena) }); }
        catch (e) { return json(res, 200, { palabras: [], aviso: e.message }); }
      }

      if (req.method === 'POST' && url.pathname === '/api/edicion') {
        const cuerpo = await leerCuerpo(req);
        if (!Number.isInteger(cuerpo.revision) || !cuerpo.edicion || typeof cuerpo.edicion !== 'object') {
          return json(res, 400, { error: 'Faltan "revision" y "edicion"' });
        }
        const { guion } = leerEdicion(rutas.raiz);
        try {
          const nueva = guardarEdicion(rutas, cuerpo.edicion, guion, { revisionEsperada: cuerpo.revision });
          return json(res, 200, { revision: nueva.revision, sinCambios: !!nueva.sinCambios, vista: vistaProyecto(rutas.raiz) });
        } catch (e) {
          return json(res, e.conflicto ? 409 : 400, { error: e.message });
        }
      }

      if (req.method === 'POST' && url.pathname === '/api/marca') {
        const cuerpo = await leerCuerpo(req);
        if (!cuerpo.cambios || typeof cuerpo.cambios !== 'object' || Array.isArray(cuerpo.cambios)) return json(res, 400, { error: 'Faltan "cambios"' });
        try {
          guardarMarca(rutas.raiz, cuerpo.cambios);
          return json(res, 200, { vista: vistaProyecto(rutas.raiz) });
        } catch (e) {
          return json(res, 400, { error: e.message });
        }
      }

      const deMarca = /^\/media\/marca\/(logo|fuente)$/.exec(url.pathname);
      if (req.method === 'GET' && deMarca) {
        const { archivos, errores } = leerMarca(rutas.raiz);
        const a = errores.length ? null : archivos[deMarca[1]];
        if (!a) return texto(res, 404, 'No hay ' + deMarca[1]);
        res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
        return servirMedio(req, res, rutas.raiz, a.archivo, a.tipo);
      }

      if (req.method === 'POST' && url.pathname === '/api/render') {
        // Se reserva antes de cualquier await: dos pedidos juntos no pasan los dos.
        if (trabajo.en_curso) return json(res, 409, { error: 'Ya se está armando un video', trabajo });
        trabajo.en_curso = true;
        let cuerpo;
        try { cuerpo = await leerCuerpo(req); } catch (e) { trabajo.en_curso = false; return json(res, 400, { error: e.message }); }
        Object.assign(trabajo, { borrador: cuerpo.borrador !== false, inicio: Date.now(), fin: null, ok: null, texto: '' });
        avisar('trabajo', { trabajo });
        lanzarRender(rutas.raiz, { borrador: trabajo.borrador }).then((r) => {
          Object.assign(trabajo, { en_curso: false, fin: Date.now(), ok: r.ok, texto: r.texto });
          avisar('trabajo', { trabajo });
        });
        return json(res, 202, { trabajo });
      }

      if (req.method === 'GET' && url.pathname === '/api/onda') {
        const escena = url.searchParams.get('escena');
        if (!escenaValida(escena)) return json(res, 404, { error: 'No es una escena del guion' });
        try { return json(res, 200, { onda: ondaDeEscena(abrirProyecto(rutas.raiz), escena) }); }
        catch (e) { return json(res, 200, { onda: null, aviso: e.message }); }
      }

      if (req.method === 'GET' && url.pathname === '/api/miniaturas') {
        const escena = url.searchParams.get('escena');
        if (!escenaValida(escena)) return json(res, 404, { error: 'No es una escena del guion' });
        try {
          const m = miniaturasDeEscena(abrirProyecto(rutas.raiz), escena);
          return json(res, 200, { n: m.n, cada: m.cada, w: m.w, h: m.h, url: `/media/miniaturas/${encodeURIComponent(escena)}` });
        } catch (e) { return json(res, 200, { aviso: e.message }); }
      }

      if (req.method === 'GET' && url.pathname === '/api/voz') {
        const { guion } = leerEdicion(rutas.raiz);
        return json(res, 200, {
          hayClave: hayClave(), hayClaupet: hayClaupet(), motor: motorPorDefecto(), vocesClaupet: VOCES_CLAUPET.map((v) => v.id),
          ...resumenVoces(guion), regeneracion,
        });
      }

      if (req.method === 'GET' && url.pathname === '/api/voz/voces') {
        if (!hayClaupet() && !hayClave()) return json(res, 200, { voces: [], aviso: 'Sin la voz de Claupet ni clave de ElevenLabs.' });
        if (!vocesCache || vocesCache.hasta < Date.now()) {
          const datos = await vocesDisponibles();
          if (datos.aviso) return json(res, 200, datos);
          vocesCache = { hasta: Date.now() + 10 * 60 * 1000, datos };
        }
        return json(res, 200, vocesCache.datos);
      }

      if (req.method === 'GET' && url.pathname === '/api/voz/creditos') {
        try { return json(res, 200, await consultarCreditos()); }
        catch (e) { return json(res, 200, { aviso: e.message }); }
      }

      if (req.method === 'POST' && url.pathname === '/api/voz/ajustes') {
        const cuerpo = await leerCuerpo(req);
        const escena = cuerpo.escena === null || cuerpo.escena === undefined ? null : String(cuerpo.escena);
        if (escena !== null && !escenaValida(escena)) return json(res, 404, { error: 'No es una escena del guion' });
        const cambios = {};
        for (const k of ['voz', 'velocidad', 'estabilidad', 'estilo']) if (cuerpo[k] !== undefined) cambios[k] = cuerpo[k];
        if (cuerpo.quitar === true) cambios.quitar = true;
        try { guardarAjustesVoz(rutas, escena, cambios); }
        catch (e) { return json(res, 400, { error: e.message }); }
        const { guion } = leerEdicion(rutas.raiz);
        return json(res, 200, resumenVoces(guion));
      }

      if (req.method === 'POST' && url.pathname === '/api/voz/regenerar') {
        if (regeneracion.en_curso) return json(res, 409, { error: 'Ya se está generando voz.' });
        regeneracion.en_curso = true;
        let cuerpo;
        try { cuerpo = await leerCuerpo(req); } catch (e) { regeneracion.en_curso = false; return json(res, 400, { error: e.message }); }
        const escenas = Array.isArray(cuerpo.escenas) ? cuerpo.escenas.filter((x) => typeof x === 'string' && escenaValida(x)) : [];
        if (!escenas.length) { regeneracion.en_curso = false; return json(res, 400, { error: 'Indique qué escenas regenerar.' }); }
        // Cada escena con el motor de su voz: Claupet por defecto, ElevenLabs si eligió una de sus voces.
        const { guion: g } = leerEdicion(rutas.raiz);
        const falta = [...new Set(escenas.map((id) => motorDe(ajustesDeEscena(g, id).voz)))].map(faltaPara).find(Boolean);
        if (falta) { regeneracion.en_curso = false; return json(res, 400, { error: falta }); }
        regeneracion.pasos = [];
        const paso = (p) => { regeneracion.pasos.push(p); avisar('voz', { paso: p, en_curso: regeneracion.en_curso }); };
        regenerarVoces(rutas.raiz, escenas, paso).then((r) => {
          regeneracion.en_curso = false;
          avisar('voz', { fin: r, en_curso: false });
        }, (e) => {
          regeneracion.en_curso = false;
          avisar('voz', { paso: { escena: null, estado: 'error', texto: e.message }, en_curso: false });
        });
        return json(res, 202, { en_curso: true });
      }

      if (req.method === 'GET' && url.pathname === '/api/asistente') {
        return json(res, 200, { en_curso: asistente.en_curso, pasos: asistente.pasos, conversacion: !!asistente.sesion });
      }

      if (req.method === 'POST' && url.pathname === '/api/asistente') {
        if (asistente.en_curso) return json(res, 409, { error: 'El asistente todavía está trabajando en el pedido anterior.' });
        asistente.en_curso = true;
        let cuerpo;
        try { cuerpo = await leerCuerpo(req); } catch (e) { asistente.en_curso = false; return json(res, 400, { error: e.message }); }
        const pedido = typeof cuerpo.pedido === 'string' ? cuerpo.pedido.trim() : '';
        const contexto = typeof cuerpo.contexto === 'string' ? cuerpo.contexto.slice(0, 400) : '';
        if (!pedido || pedido.length > MAX_PEDIDO) { asistente.en_curso = false; return json(res, 400, { error: `El pedido tiene que tener entre 1 y ${MAX_PEDIDO} caracteres.` }); }
        if (cuerpo.nueva === true) asistente.sesion = null;
        asistente.pasos = [{ tipo: 'pedido', texto: pedido }];
        const emitir = (ev) => {
          if (ev.sesion) asistente.sesion = ev.sesion;
          if (ev.tipo !== 'inicio') asistente.pasos.push(ev);
          if (ev.tipo === 'fin') { asistente.en_curso = false; asistente.parar = null; }
          avisar('asistente', { paso: ev, en_curso: asistente.en_curso });
        };
        avisar('asistente', { paso: asistente.pasos[0], en_curso: true });
        const r = pedirAlAsistente({ raiz: rutas.raiz, trabajo: rutas.trabajo, pedido, contexto, sesion: asistente.sesion, modelo: process.env.TUTORIAL_STUDIO_MODELO }, emitir);
        asistente.parar = r.parar;
        return json(res, 202, { en_curso: true });
      }

      if (req.method === 'POST' && url.pathname === '/api/asistente/parar') {
        if (asistente.parar) asistente.parar();
        return json(res, 200, { en_curso: asistente.en_curso });
      }

      if (req.method === 'POST' && url.pathname === '/api/asistente/nueva') {
        if (asistente.en_curso) return json(res, 409, { error: 'Espera a que termine o detenlo.' });
        asistente.sesion = null;
        asistente.pasos = [];
        return json(res, 200, { conversacion: false });
      }

      if (req.method === 'GET' && url.pathname === '/api/eventos') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
        res.write(': listo\n\n');
        clientes.add(res);
        const latido = setInterval(() => res.write(': latido\n\n'), LATIDO);
        req.on('close', () => { clearInterval(latido); clientes.delete(res); });
        return undefined;
      }

      const medio = /^\/media\/(toma|voz|salida|miniaturas)\/([a-z0-9][a-z0-9_-]*)$/i.exec(url.pathname);
      if (req.method === 'GET' && medio) {
        const [, tipo, id] = medio;
        if (tipo === 'miniaturas') {
          if (!escenaValida(id)) return texto(res, 404, 'No es una escena del guion');
          const m = miniaturasDeEscena(abrirProyecto(rutas.raiz), id);
          return servirMedio(req, res, rutas.raiz, m.archivo, 'image/jpeg');
        }
        if (tipo === 'salida') {
          if (id !== 'borrador' && id !== 'tutorial') return texto(res, 404, 'No existe');
          return servirMedio(req, res, rutas.raiz, join(rutas.salida, id + '.mp4'), 'video/mp4');
        }
        const { guion } = leerEdicion(rutas.raiz);
        if (!guion.escenas.some((e) => e.id === id)) return texto(res, 404, 'No es una escena del guion');
        return tipo === 'toma'
          ? servirMedio(req, res, rutas.raiz, join(rutas.video, id + '.mp4'), 'video/mp4')
          : servirMedio(req, res, rutas.raiz, join(rutas.audio, id + '.mp3'), 'audio/mpeg');
      }

      return texto(res, 404, 'No existe');
    } catch (e) {
      return json(res, 500, { error: e.message });
    }
  }

  const servidor = createServer((req, res) => { atender(req, res).catch((e) => json(res, 500, { error: e.message })); });
  await new Promise((ok, mal) => {
    servidor.once('error', mal);
    servidor.listen(puerto, '127.0.0.1', ok);
  });
  const p = servidor.address().port;
  nombreCookie = `ts_${p}`;
  hostsValidos = [`127.0.0.1:${p}`, `localhost:${p}`];
  origenes = hostsValidos.map((h) => 'http://' + h);

  const enlace = () => {
    const t = aleatorio();
    enlaces.set(t, Date.now() + ENLACE_VIGENTE);
    return `http://127.0.0.1:${p}/abrir?t=${t}`;
  };

  const editor = {
    puerto: p,
    url: enlace(),
    enlace,
    cerrar: () => new Promise((ok) => {
      for (const v of vigilantes) v.close();
      if (asistente.parar) asistente.parar();
      for (const c of clientes) c.end();
      abiertos.delete(rutas.raiz);
      servidor.close(() => ok());
    }),
  };
  abiertos.set(rutas.raiz, editor);
  return editor;
}

// Abre una dirección http en el navegador de la persona, sin pasar por una shell.
export function abrirNavegador(url) {
  const [programa, args] = process.platform === 'win32'
    ? ['rundll32', ['url.dll,FileProtocolHandler', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(programa, args, { stdio: 'ignore', detached: true }).unref();
    return true;
  } catch {
    return false;
  }
}
