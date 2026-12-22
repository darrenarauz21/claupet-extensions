// comercial.mjs — los comerciales animados (comercial/), de 12.5 s a 125 BPM.
// "pelicula" elige cuál:
//   - venta (por defecto): un producto pasa por el checkout, se paga, un contador
//     llena el aforo y termina en "Agotado" y la marca. WebGL (Three.js).
//   - agentes: una consola de agentes de IA; una instrucción, los pasos en vivo,
//     tres agentes a la vez, el plan que avanza y la marca. Canvas 2D.
//
// Un comercial es una carpeta con comercial.json (solo los campos que cambian
// del brief.json de su película), marca.json (la misma marca de las plantillas) y,
// si se quiere, otra música. De ahí salen:
//   - salida/comercial.html: la película sola, sin servidor, para abrir y tocar.
//   - salida/comercial.mp4: el video, dibujado cuadro por cuadro en el Chromium
//     de showreel. La página se sirve desde un origen inventado y no sale a la red.
//
// Lo que se ve es simulado: no procesa pagos, no llama a ningún agente ni
// muestra datos reales.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { extname, isAbsolute, join, resolve } from 'node:path';
import { PLUGIN_ROOT, resolverFfmpeg } from './entorno.mjs';
import { exigirMarca } from './marca.mjs';
import { lanzarChromium } from './motion.mjs';
import { archivoDelProyecto, exigirCarpetaPropia, exigirNoEnlace, tieneControl, tomarCandado } from './seguro.mjs';

const RECURSOS = join(PLUGIN_ROOT, 'comercial');
const ORIGEN = 'http://comercial.localhost';
export const DURACION = 12.5;
export const BPM = 125;
export const ANCHOS = [640, 960, 1280, 1920, 3840];
export const FPS_VALIDOS = [24, 30, 60];
// Lo propio de cada película: sus archivos y los campos de su brief (textos con
// su largo máximo, textos que pueden ir vacíos y colores).
const PELICULAS = {
  venta: {
    carpeta: RECURSOS,
    three: true,
    fuentes: [],
    textos: { brand: 14, event: 14, date: 9, time: 8, city: 16 },
    opcionales: {},
    colores: ['blue', 'purple', 'highlight', 'shade', 'lime', 'mint'],
  },
  agentes: {
    carpeta: join(RECURSOS, 'agentes'),
    three: false,
    fuentes: [{ familia: 'Mono', peso: 500, archivo: 'mono-500.woff2' }, { familia: 'Mono', peso: 700, archivo: 'mono-700.woff2' }],
    textos: { brand: 14 },
    opcionales: { producto: 14, lema: 48, apoyo: 60 },
    colores: ['acento'],
  },
};
export const NOMBRES_PELICULAS = Object.keys(PELICULAS);
const MONEDAS = ['£', '$', '€'];
const TIPOS_MUSICA = { '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.flac': 'audio/flac' };
const MAX_MUSICA = 25 * 1024 * 1024;
const MAX_ESCENA = 512 * 1024;
const COLOR = /^#[0-9a-f]{6}$/i;
// Chromium usa la GPU si hay y, si no, SwiftShader (WebGL por software).
const BANDERAS_WEBGL = ['--enable-gpu', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling'];

export const rutasComercial = (raiz) => {
  const r = resolve(raiz);
  return { raiz: r, comercial: join(r, 'comercial.json'), salida: join(r, 'salida'), revision: join(r, 'revision'), trabajo: join(r, '.trabajo') };
};

export const briefPorDefecto = (pelicula = 'venta') => JSON.parse(readFileSync(join(PELICULAS[pelicula].carpeta, 'brief.json'), 'utf8'));

function tinte(a, b, k) {
  const n = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
  const A = n(a);
  const B = n(b);
  return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * k).toString(16).padStart(2, '0')).join('');
}

// Lo que la marca del proyecto aporta al brief: nombre y colores. El brief
// del comercial manda sobre la marca.
function desdeMarca(m, pelicula) {
  const d = {};
  if (m.nombre && m.nombre.length <= PELICULAS[pelicula].textos.brand) d.brand = m.nombre;
  const [c0, c1, c2] = m.colores;
  if (pelicula === 'agentes') return { ...d, acento: c0 };
  d.blue = c0;
  d.purple = tinte(c0, '#000000', 0.1);
  d.highlight = tinte(c0, '#ffffff', 0.2);
  d.shade = tinte(c0, '#000000', 0.3);
  d.lime = c1;
  d.mint = c2 || tinte(c1, '#ffffff', 0.35);
  return d;
}

function rutaMusica(raiz, valor, errores) {
  if (typeof valor !== 'string' || !valor.trim() || tieneControl(valor) || isAbsolute(valor)) {
    errores.push('"musica" debe ser una ruta relativa a la carpeta del comercial');
    return null;
  }
  const archivo = resolve(raiz, valor);
  const tipo = TIPOS_MUSICA[extname(archivo).toLowerCase()];
  if (!tipo) { errores.push(`"musica" debe ser ${Object.keys(TIPOS_MUSICA).join(', ')}`); return null; }
  if (!archivoDelProyecto(raiz, archivo)) { errores.push(`"musica": ${valor} no es un archivo dentro de la carpeta del comercial`); return null; }
  if (statSync(archivo).size > MAX_MUSICA) { errores.push('"musica" pesa más de 25 MB'); return null; }
  return { archivo, tipo };
}

// Una escena propia del proyecto (para otro producto): un .js dentro de la
// carpeta, que reemplaza a la de su película. Corre en la página del
// comercial, sin red, igual que la escena de serie.
function rutaEscena(raiz, valor, errores) {
  if (typeof valor !== 'string' || !valor.trim() || tieneControl(valor) || isAbsolute(valor) || extname(valor).toLowerCase() !== '.js') {
    errores.push('"escena" debe ser la ruta relativa de un .js dentro de la carpeta del comercial');
    return null;
  }
  const archivo = resolve(raiz, valor);
  if (!archivoDelProyecto(raiz, archivo)) { errores.push(`"escena": ${valor} no es un archivo dentro de la carpeta del comercial`); return null; }
  if (statSync(archivo).size > MAX_ESCENA) { errores.push('"escena" pesa más de 512 KB'); return null; }
  return archivo;
}

// Valida y completa un comercial. Lanza un Error con la lista de problemas.
// Devuelve { pelicula, brief, musica, escena }.
export function normalizarComercial(cambios, raiz, marca) {
  const errores = [];
  if (!cambios || typeof cambios !== 'object' || Array.isArray(cambios)) throw new Error('comercial.json debe ser un objeto');
  const pelicula = cambios.pelicula ?? 'venta';
  if (!NOMBRES_PELICULAS.includes(pelicula)) throw new Error(`comercial.json: "pelicula" debe ser ${NOMBRES_PELICULAS.join(' o ')}`);
  const { textos, opcionales, colores } = PELICULAS[pelicula];
  const base = briefPorDefecto(pelicula);
  const permitidas = new Set([...Object.keys(base), 'musica', 'escena']);
  for (const k of Object.keys(cambios)) if (!permitidas.has(k)) errores.push(`"${k}" no es un campo de la película "${pelicula}" (campos: ${[...permitidas].join(', ')})`);
  const { musica: musicaCruda, escena: escenaCruda, ...resto } = cambios;
  const brief = { ...base, ...(marca && marca.existe ? desdeMarca(marca.marca, pelicula) : {}), ...resto };
  for (const [k, max] of Object.entries(textos)) {
    if (typeof brief[k] !== 'string' || !brief[k].trim() || brief[k].length > max || tieneControl(brief[k])) errores.push(`"${k}" debe tener de 1 a ${max} caracteres`);
  }
  for (const [k, max] of Object.entries(opcionales)) {
    if (typeof brief[k] !== 'string' || brief[k].length > max || tieneControl(brief[k])) errores.push(`"${k}" debe tener hasta ${max} caracteres`);
  }
  if (pelicula === 'venta') {
    if (!Number.isInteger(brief.unitPrice) || brief.unitPrice < 10 || brief.unitPrice > 49) errores.push('"unitPrice" debe ser un entero de 10 a 49: el contador de la plantilla tiene dos cifras');
    if (!MONEDAS.includes(brief.currency)) errores.push(`"currency" debe ser ${MONEDAS.join(', ')}`);
  }
  if (!['es', 'en'].includes(brief.idioma)) errores.push('"idioma" debe ser "es" o "en"');
  for (const k of colores) if (typeof brief[k] !== 'string' || !COLOR.test(brief[k])) errores.push(`"${k}" debe ser un color #RRGGBB`);
  const musica = musicaCruda === undefined || musicaCruda === null ? null : rutaMusica(raiz, musicaCruda, errores);
  const escena = escenaCruda === undefined || escenaCruda === null ? null : rutaEscena(raiz, escenaCruda, errores);
  if (errores.length) throw new Error('comercial.json tiene errores:\n  - ' + errores.join('\n  - '));
  for (const k of colores) brief[k] = brief[k].toLowerCase();
  return { pelicula, brief, musica, escena };
}

export function leerComercial(raiz) {
  const rutas = rutasComercial(raiz);
  if (!existsSync(rutas.comercial)) throw new Error('No existe ' + rutas.comercial);
  if (statSync(rutas.comercial).size > 64 * 1024) throw new Error('comercial.json pesa más de 64 KB');
  let cambios;
  try { cambios = JSON.parse(readFileSync(rutas.comercial, 'utf8')); }
  catch (e) { throw new Error('comercial.json no es JSON válido: ' + e.message); }
  const marca = exigirMarca(rutas.raiz);
  return { rutas, marca, ...normalizarComercial(cambios, rutas.raiz, marca) };
}

// Un comercial de ejemplo: solo los campos que suele cambiar cada producto.
export function comercialDeEjemplo({ pelicula = 'venta', evento = 'Pulse', ciudad = 'Berlin', idioma = 'es' } = {}) {
  if (pelicula !== 'venta') return { pelicula, producto: '', lema: '', apoyo: '', idioma };
  return { event: evento.slice(0, PELICULAS.venta.textos.event), city: ciudad.slice(0, PELICULAS.venta.textos.city), date: idioma === 'en' ? '24 Aug' : '24 ago', time: '22:00', currency: '€', unitPrice: 35, idioma };
}

const base64 = (archivo) => readFileSync(archivo).toString('base64');
const json = (o) => JSON.stringify(o).replace(/</g, '\\u003c');

// La película entera en un solo HTML, sin red.
export function construirHtml({ pelicula = 'venta', brief, musica, marca, escena = null }) {
  const { carpeta, three, fuentes } = PELICULAS[pelicula];
  const caras = fuentes.map((x) => `@font-face{font-family:${x.familia};src:url(data:font/woff2;base64,${base64(join(carpeta, x.archivo))});font-weight:${x.peso}}`).join('\n');
  const audio = musica ? `data:${musica.tipo};base64,${base64(musica.archivo)}` : `data:audio/wav;base64,${base64(join(carpeta, 'mix.wav'))}`;
  const logo = marca.archivos.logo ? `data:${marca.archivos.logo.tipo};base64,${base64(marca.archivos.logo.archivo)}` : null;
  const titulo = (brief.event || [brief.brand, brief.producto].filter(Boolean).join(' ')).replace(/[<&>"]/g, '');
  const tocar = brief.idioma === 'es' ? { cargando: 'Cargando…', tocar: 'Reproducir', pausa: 'Pausa', pos: 'Posición', sinWebgl: 'Use un navegador con WebGL2 y gráficos activados.' }
    : { cargando: 'Loading…', tocar: 'Play', pausa: 'Pause', pos: 'Position', sinWebgl: 'Use a WebGL2 browser with graphics enabled.' };
  return `<!doctype html><html lang=${brief.idioma}><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1"><title>${titulo}</title>
<style>@font-face{font-family:I;src:url(data:font/woff2;base64,${base64(join(RECURSOS, 'inter.woff2'))});font-weight:100 900}
${caras}
body{background:#111214;display:grid;place-content:center;min-height:100svh;margin:0;color:white;font:16px I,system-ui}
main{width:min(100vw,154svh,1600px)}canvas{display:block;width:100%;aspect-ratio:16/9;cursor:pointer}
footer{display:flex;align-items:center;gap:14px;padding:14px}button{padding:12px 18px;border:none;border-radius:99px;font:inherit;cursor:pointer}input{flex:1;min-width:60px;accent-color:#aaa5ff}output{font-variant-numeric:tabular-nums}</style>
<main><section></section><footer><button disabled>${tocar.cargando}</button><input type=range min=0 max=12.48 value=0 step=.01 aria-label="${tocar.pos}"><output>0.0s</output></footer></main>
<audio preload="auto" src="${audio}"></audio>
${three ? `<script>${readFileSync(join(RECURSOS, 'three.js'), 'utf8')}
</script>` : ''}<script type="module">
const brief=${json(brief)},TOCAR=${json(tocar)};
let logoMarca=null
async function boot(){
if(${json(logo)}){logoMarca=new Image();logoMarca.src=${json(logo)};try{await logoMarca.decode()}catch{logoMarca=null}}
${readFileSync(escena || join(carpeta, 'escena.js'), 'utf8')}
const play=document.querySelector('button'),track=document.querySelector('audio'),seek=document.querySelector('input'),time=document.querySelector('output')
document.querySelector('section').append(out)
function show(t){window.draw(t,false);seek.value=t;time.textContent=t.toFixed(1)+'s'}
let id
function update(){show(track.currentTime);if(!track.paused)id=requestAnimationFrame(update)}
function toggle(){if(track.paused){if(track.currentTime>=12.45)track.currentTime=0;track.play()}else track.pause()}
play.disabled=false;play.innerText=TOCAR.tocar;play.onclick=out.onclick=toggle
track.onplay=()=>{play.innerText=TOCAR.pausa;cancelAnimationFrame(id);update()}
track.onpause=()=>{play.innerText=TOCAR.tocar;cancelAnimationFrame(id)}
seek.oninput=()=>{track.pause();track.currentTime=Number(seek.value);show(track.currentTime)}
show(0);window.ready=true
}
boot().catch(e=>{document.querySelector('section').textContent=TOCAR.sinWebgl+' '+e.message;console.error(e)})
</script></html>`;
}

function guardar(archivo, contenido) {
  exigirNoEnlace(archivo);
  const tmp = archivo + '.tmp';
  exigirNoEnlace(tmp);
  writeFileSync(tmp, contenido);
  renameSync(tmp, archivo);
}

// Construye salida/comercial.html y devuelve su ruta y el HTML.
export function htmlComercial(raiz) {
  const c = leerComercial(raiz);
  mkdirSync(c.rutas.salida, { recursive: true });
  exigirCarpetaPropia(c.rutas.raiz, c.rutas.salida);
  const html = construirHtml(c);
  const archivo = join(c.rutas.salida, 'comercial.html');
  guardar(archivo, html);
  return { ...c, html, archivo };
}

// Abre la película en Chromium, servida desde un origen inventado.
async function abrirPelicula(html, ancho, muestras) {
  const navegador = await lanzarChromium(BANDERAS_WEBGL);
  try {
    const p = await navegador.newPage({ viewport: { width: 1280, height: 800 } });
    const errores = [];
    p.on('pageerror', (e) => errores.push(e.message));
    await p.route('**/*', (r) => {
      const url = new URL(r.request().url());
      if (url.origin === ORIGEN && url.pathname === '/comercial.html') return r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: html });
      return r.abort();
    });
    await p.goto(`${ORIGEN}/comercial.html?w=${ancho}&multi=${muestras}`);
    try {
      await p.waitForFunction(() => window.ready === true, null, { timeout: 60000 });
    } catch {
      throw new Error('la película no cargó' + (errores.length ? ': ' + errores.join('; ') : ' (¿WebGL2 no disponible?)'));
    }
    return { navegador, p };
  } catch (e) {
    await navegador.close();
    throw e;
  }
}

// Cuadros sueltos (JPEG) en los segundos `tiempos`. Devuelve [{ t, jpg }].
export async function cuadrosComercial(raiz, tiempos, { ancho = 960 } = {}) {
  const { html } = htmlComercial(raiz);
  const { navegador, p } = await abrirPelicula(html, ANCHOS.includes(ancho) ? ancho : 960, 1);
  try {
    const salida = [];
    for (const t of tiempos) {
      const b64 = await p.evaluate((x) => window.draw(x), Math.min(DURACION - 0.02, Math.max(0, t)));
      salida.push({ t, jpg: Buffer.from(b64, 'base64') });
    }
    return salida;
  } finally {
    await navegador.close();
  }
}

// Arma el MP4. borrador: 960 px, 30 fps y una muestra por cuadro.
export async function renderComercial(raiz, { borrador = true, ancho, fps, muestras, avance = () => {} } = {}) {
  const w = borrador ? 960 : (ancho ?? 1920);
  const f = borrador ? 30 : (fps ?? 60);
  const n = borrador ? 1 : (muestras ?? 5);
  if (!ANCHOS.includes(w)) throw new Error(`el ancho debe ser ${ANCHOS.join(', ')}`);
  if (!FPS_VALIDOS.includes(f)) throw new Error(`los fps deben ser ${FPS_VALIDOS.join(', ')}`);
  if (!Number.isInteger(n) || n < 1 || n > 8) throw new Error('las muestras por cuadro van de 1 a 8');
  const ff = resolverFfmpeg();
  if (!ff) throw new Error('no hay ffmpeg usable: corre primero preparar.mjs');

  const c = htmlComercial(raiz);
  mkdirSync(c.rutas.trabajo, { recursive: true });
  exigirCarpetaPropia(c.rutas.raiz, c.rutas.trabajo);
  const candado = join(c.rutas.trabajo, 'comercial.lock');
  exigirNoEnlace(candado);
  const soltar = tomarCandado(candado, { mensaje: 'ya hay un render de este comercial en curso' });
  const mp4 = join(c.rutas.salida, borrador ? 'comercial-borrador.mp4' : 'comercial.mp4');
  exigirNoEnlace(mp4);
  const tmp = mp4.replace(/\.mp4$/, '.tmp.mp4');
  exigirNoEnlace(tmp);
  const audio = c.musica ? c.musica.archivo : join(PELICULAS[c.pelicula].carpeta, 'mix.wav');
  const total = Math.round(DURACION * f);
  let peli = null;
  let proceso = null;
  try {
    avance(`abriendo la película (${w}×${Math.round(w * 9 / 16)}, ${f} fps, ${n} muestra${n > 1 ? 's' : ''} por cuadro)`);
    peli = await abrirPelicula(c.html, w, n);
    proceso = spawn(ff.bin, [
      '-hide_banner', '-loglevel', 'error', '-y',
      '-f', 'image2pipe', '-framerate', String(f), '-c:v', 'mjpeg', '-i', 'pipe:0',
      '-protocol_whitelist', 'file', '-i', audio,
      '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709,format=yuv420p',
      '-c:v', 'libx264', '-crf', borrador ? '23' : '15', '-preset', borrador ? 'veryfast' : 'fast',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
      '-af', `apad,atrim=0:${DURACION},afade=t=out:st=${DURACION - 0.6}:d=0.6,loudnorm=I=-14:TP=-1.5:LRA=9`,
      '-ar', '48000', '-ac', '2', '-c:a', 'aac', '-b:a', '256k', '-t', String(DURACION),
      '-movflags', '+faststart', tmp,
    ], { stdio: ['pipe', 'ignore', 'pipe'] });
    let errores = '';
    proceso.stderr.on('data', (d) => { errores += d; });
    const termina = new Promise((ok) => proceso.on('close', ok));
    for (let i = 0; i < total; i++) {
      const b64 = await peli.p.evaluate((t) => window.draw(t), i / f);
      if (proceso.exitCode !== null) throw new Error('ffmpeg se detuvo:\n' + errores.slice(-800));
      if (!proceso.stdin.write(Buffer.from(b64, 'base64'))) await new Promise((ok) => proceso.stdin.once('drain', ok));
      if (i % Math.max(1, Math.round(f * 2.5)) === 0) avance(`cuadro ${i} de ${total}`);
    }
    proceso.stdin.end();
    if (await termina !== 0) throw new Error('ffmpeg falló:\n' + errores.slice(-1200));
    renameSync(tmp, mp4);
    return { mp4, html: c.archivo, cuadros: total, ancho: w, fps: f, muestras: n };
  } catch (e) {
    if (proceso && proceso.exitCode === null) proceso.kill();
    try { unlinkSync(tmp); } catch { /* no llegó a crearse */ }
    throw e;
  } finally {
    if (peli) await peli.navegador.close();
    soltar();
  }
}
