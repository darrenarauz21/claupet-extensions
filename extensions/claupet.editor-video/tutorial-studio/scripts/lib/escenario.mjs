// escenario.mjs — la "capa 2" de metodo-premium.md, hecha con ffmpeg: la toma
// nunca se muestra cruda. Flota en una ventana con barra y sombra sobre un
// degradado que deriva despacio de principio a fin; entre escenas solo cambia
// el contenido de la ventana, con un fundido.
//
// Las láminas fijas (fondo, marco con sombra y máscara de las esquinas) las
// dibuja el Chromium de showreel con el CSS del método: así hay fuentes,
// sombras suaves y bordes sin dientes, sin depender de un ffmpeg con freetype.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { SHOWREEL_DEPS } from './entorno.mjs';

export const LIENZO = { w: 1920, h: 1080 };
const FONDO = { w: 2112, h: 1188 };   // 10 % más grande que el lienzo: margen para la deriva
const ANCHO_VENTANA = 1600;           // a 1600 px de ancho la toma de showreel entra 1:1, sin reescalar
const BARRA = 52;
const RADIO = 20;
const MARGEN_MINIMO = 40;             // nunca pegar la ventana al borde del lienzo

export const FUNDIDO = 0.4;           // s de fundido entre escenas
const ENTRADA = 0.7;                  // s que tarda la ventana en aparecer
const SALIDA = 0.6;                   // s que tarda en irse al final
const SUBIDA = 46;                    // px que sube la ventana al entrar

const par = (n) => Math.round(n / 2) * 2;

// Dónde va la ventana para una toma de ancho × alto.
export function geometria(ancho, alto) {
  let w = ANCHO_VENTANA;
  let hv = par((w * alto) / ancho);
  const maxAlto = LIENZO.h - 2 * MARGEN_MINIMO - BARRA;
  if (hv > maxAlto) {
    hv = par(maxAlto);
    w = par((hv * ancho) / alto);
  }
  const h = hv + BARRA;
  const x = par((LIENZO.w - w) / 2);
  const y = par((LIENZO.h - h) / 2);
  return { x, y, w, h, video: { x, y: y + BARRA, w, h: hv } };
}

// Texto de la barra de la ventana: el del guion, o el dominio del sistema.
export function textoBarra(guion) {
  const e = guion.escenario;
  if (e && typeof e === 'object' && typeof e.barra === 'string') return e.barra;
  const url = guion.url || guion.escenas?.[0]?.url || '';
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.host : '';
  } catch {
    return '';
  }
}

const escaparHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const BASE = 'html,body{margin:0;padding:0;overflow:hidden}';

function htmlFondo() {
  return `<!doctype html><style>${BASE}
body{width:${FONDO.w}px;height:${FONDO.h}px;background:
  radial-gradient(1320px 880px at 18% 12%, rgba(192,38,211,0.55), transparent 60%),
  radial-gradient(1100px 990px at 85% 80%, rgba(37,99,235,0.50), transparent 60%),
  linear-gradient(145deg, #2a1150 0%, #4c1d95 45%, #1e1b4b 100%);}
</style><body></body>`;
}

function htmlMarco(geo, barra) {
  return `<!doctype html><style>${BASE}
body{width:${LIENZO.w}px;height:${LIENZO.h}px;background:transparent}
.win{position:absolute;left:${geo.x}px;top:${geo.y}px;width:${geo.w}px;height:${geo.h}px;
  border-radius:${RADIO}px;overflow:hidden;
  box-shadow:0 50px 120px rgba(0,0,0,0.55),0 0 0 1px rgba(255,255,255,0.10)}
.chrome{height:${BARRA}px;box-sizing:border-box;display:flex;align-items:center;gap:10px;padding:0 20px;
  background:rgba(16,14,28,0.92);border-bottom:1px solid rgba(255,255,255,0.08)}
.dot{width:13px;height:13px;border-radius:50%;flex:none}
.r{background:#ff5f57}.y{background:#febc2e}.g{background:#28c840}
.url{margin-left:16px;font-family:"JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;font-size:22px;color:#b9b9c6;
  white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
</style><body><div class="win"><div class="chrome">
<span class="dot r"></span><span class="dot y"></span><span class="dot g"></span>
<span class="url">${escaparHtml(barra)}</span></div></div></body>`;
}

// Blanco donde se ve la toma, negro donde no: redondea las esquinas de abajo
// (las de arriba quedan bajo la barra).
function htmlMascara(geo) {
  return `<!doctype html><style>${BASE}
body{width:${geo.video.w}px;height:${geo.video.h}px;background:#000}
div{width:100%;height:100%;background:#fff;border-radius:0 0 ${RADIO}px ${RADIO}px}
</style><body><div></div></body>`;
}

// Dibuja las tres láminas en <carpeta> y devuelve sus rutas. Si ya están
// dibujadas con el mismo HTML (sello.txt), no vuelve a abrir Chromium.
export async function dibujarLaminas(carpeta, geo, barra) {
  mkdirSync(carpeta, { recursive: true });
  const archivos = {
    fondo: join(carpeta, 'fondo.png'),
    marco: join(carpeta, 'marco.png'),
    mascara: join(carpeta, 'mascara.png'),
  };
  const laminas = [
    { archivo: archivos.fondo, html: htmlFondo(), tam: FONDO, transparente: false },
    { archivo: archivos.marco, html: htmlMarco(geo, barra), tam: LIENZO, transparente: true },
    { archivo: archivos.mascara, html: htmlMascara(geo), tam: { w: geo.video.w, h: geo.video.h }, transparente: false },
  ];

  const sello = join(carpeta, 'sello.txt');
  const huella = createHash('sha1').update(JSON.stringify(laminas)).digest('hex');
  const listas = Object.values(archivos).every((a) => existsSync(a));
  if (listas && existsSync(sello) && readFileSync(sello, 'utf8') === huella) return archivos;

  const pw = join(SHOWREEL_DEPS, 'node_modules', 'playwright', 'index.mjs');
  if (!existsSync(pw)) throw new Error('falta Playwright para dibujar el escenario: corre primero preparar.mjs (o ensambla con --sin-escenario)');
  process.env.PLAYWRIGHT_BROWSERS_PATH = join(SHOWREEL_DEPS, 'ms-playwright');
  const { chromium } = await import(pathToFileURL(pw).href);

  const navegador = await chromium.launch();
  try {
    for (const l of laminas) {
      const pagina = await navegador.newPage({ viewport: { width: l.tam.w, height: l.tam.h }, deviceScaleFactor: 1 });
      await pagina.setContent(l.html, { waitUntil: 'load' });
      await pagina.screenshot({ path: l.archivo, omitBackground: l.transparente });
      await pagina.close();
    }
  } finally {
    await navegador.close();
  }
  writeFileSync(sello, huella);
  return archivos;
}

// Grafo de ffmpeg del escenario.
//   Entradas: 0..n-1 los clips de cada escena (ya con su voz), n el fondo,
//   n+1 el marco, n+2 la máscara.
//   duraciones: duración real del video de cada clip, en orden.
// La línea de tiempo no cambia: cada escena empieza en el mismo segundo que
// sin escenario, así la voz (concatenada aparte) y los subtítulos siguen igual.
// Para el fundido, la escena que se va congela su último cuadro durante el
// fundido en vez de que la siguiente empiece antes.
// transiciones[i] dice cómo entra la escena i: 'fundido' (por defecto) o
// 'corte' (sin fundido). La de la primera escena no se usa.
// superpuestos: clips de plantilla que van a pantalla completa encima de todo,
// cada uno { entrada (índice de la entrada de ffmpeg), inicio, duracion,
// fundeEntrada, fundeSalida }. Con fundido de salida, su último cuadro se
// sostiene mientras aparece lo que sigue.
export function filtroEscenario({ n, duraciones, total, geo, anchoClip, altoClip, fps, transiciones = [], superpuestos = [] }) {
  const f = [];
  const t = (x) => x.toFixed(3);
  const funde = (i) => (transiciones[i] || 'fundido') === 'fundido';

  for (let i = 0; i < n; i++) {
    const relleno = i < n - 1 && funde(i + 1) ? `,tpad=stop_mode=clone:stop_duration=${t(FUNDIDO + 0.2)}` : '';
    f.push(`[${i}:v]settb=AVTB${relleno}[c${i}]`);
  }
  let previo = 'c0';
  let inicio = 0;
  for (let i = 1; i < n; i++) {
    inicio += duraciones[i - 1];
    if (funde(i)) f.push(`[${previo}][c${i}]xfade=transition=fade:duration=${FUNDIDO}:offset=${t(inicio)}[x${i}]`);
    else f.push(`[${previo}][c${i}]concat=n=2:v=1:a=0[x${i}]`);
    previo = `x${i}`;
  }

  // La toma en RGBA con las esquinas de abajo redondeadas.
  const escala = anchoClip === geo.video.w && altoClip === geo.video.h
    ? ''
    : `scale=${geo.video.w}:${geo.video.h}:flags=lanczos,`;
  f.push(`[${previo}]${escala}scale=in_color_matrix=auto,format=rgba[toma]`);
  f.push(`[${n + 2}:v]format=gray,loop=loop=-1:size=1,settb=AVTB,setpts=N/${fps}/TB[mascara]`);
  f.push('[toma][mascara]alphamerge=shortest=1[tomar]');

  // Marco + toma = la ventana, que entra subiendo y se va al final.
  f.push(`[${n + 1}:v]format=rgba,loop=loop=-1:size=1,settb=AVTB,setpts=N/${fps}/TB[marco]`);
  f.push(`[marco][tomar]overlay=x=${geo.video.x}:y=${geo.video.y}:shortest=1:format=auto[ventana0]`);
  const salida = Math.max(0, total - SALIDA);
  f.push(`[ventana0]format=rgba,fade=t=in:st=0:d=${ENTRADA}:alpha=1,fade=t=out:st=${t(salida)}:d=${SALIDA}:alpha=1[ventana]`);

  // El fondo deriva despacio (dos senos con periodos distintos, como el
  // backgroundPosition en yoyo del método) para que la imagen nunca esté quieta.
  const mx = (FONDO.w - LIENZO.w) / 2;
  const my = (FONDO.h - LIENZO.h) / 2;
  f.push(`[${n}:v]format=rgb24,loop=loop=-1:size=1,settb=AVTB,setpts=N/${fps}/TB,`
    + `crop=w=${LIENZO.w}:h=${LIENZO.h}:x='${mx}+${mx}*sin(2*PI*t/26)':y='${my}+${my}*sin(2*PI*t/19+1)'[fondo]`);

  const y = `${SUBIDA}*pow(1-min(t/${ENTRADA},1),3)+${SUBIDA / 2}*pow(max(0,(t-${t(salida)})/${SALIDA}),2)`;
  f.push(`[fondo][ventana]overlay=x=0:y='${y}':eval=frame:shortest=1:format=auto[base0]`);

  // Las plantillas, a pantalla completa, cada una en su tramo.
  let base = 'base0';
  superpuestos.forEach((p, i) => {
    const fin = p.inicio + p.duracion;
    const sostener = p.fundeSalida ? `,tpad=stop_mode=clone:stop_duration=${t(FUNDIDO)}` : '';
    const fundidos = (p.fundeEntrada ? `,fade=t=in:st=${t(p.inicio)}:d=${FUNDIDO}:alpha=1` : '')
      + (p.fundeSalida ? `,fade=t=out:st=${t(fin)}:d=${FUNDIDO}:alpha=1` : '');
    const hasta = fin + (p.fundeSalida ? FUNDIDO : 0);
    f.push(`[${p.entrada}:v]scale=${LIENZO.w}:${LIENZO.h}:flags=lanczos,settb=AVTB${sostener},`
      + `setpts=PTS-STARTPTS+${t(p.inicio)}/TB,format=rgba${fundidos}[sp${i}]`);
    f.push(`[${base}][sp${i}]overlay=x=0:y=0:eof_action=pass:format=auto:enable='between(t,${t(p.inicio)},${t(hasta)})'[base${i + 1}]`);
    base = `base${i + 1}`;
  });

  f.push(`[${base}]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,`
    + 'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv[v]');

  return f.join(';\n');
}

// Etiquetas de color para un MP4 que todos los reproductores muestren igual.
export const COLOR_BT709 = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
