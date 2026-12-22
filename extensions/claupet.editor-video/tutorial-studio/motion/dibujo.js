// dibujo.js — utilidades de dibujo para las plantillas de motion.
//
// Corre igual en la página del editor (vista previa en vivo) y en el Chromium
// que exporta el video: no importa nada y no toca el DOM. Las plantillas
// dibujan en un espacio de diseño de 1920 × 1080 unidades; el motor escala.
//
// Todo es función del tiempo: el mismo segundo da siempre el mismo cuadro.

export const ANCHO = 1920;
export const ALTO = 1080;

// ---- Números y tiempo -----------------------------------------------------------

export const acotar = (x, a = 0, b = 1) => Math.min(Math.max(x, a), b);
const mezclar = (a, b, k) => a + (b - a) * k;

// Progreso 0..1 de `t` dentro del tramo [a, b].
export const tramo = (t, a, b) => (b <= a ? (t >= b ? 1 : 0) : acotar((t - a) / (b - a)));

export const salida = (p) => 1 - Math.pow(1 - p, 3);
export const suave = (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2);
export const salidaExpo = (p) => (p >= 1 ? 1 : 1 - Math.pow(2, -10 * p));

// Resorte amortiguado: 0 en s = 0, oscila y se asienta en 1. `s` en segundos.
export function resorte(s, { frecuencia = 2.4, amortiguacion = 6.5 } = {}) {
  if (s <= 0) return 0;
  return 1 - Math.exp(-amortiguacion * s) * Math.cos(2 * Math.PI * frecuencia * s);
}

// Una campana suave 0 → 1 → 0 dentro de [a, b].
export const campana = (t, a, b) => {
  const p = tramo(t, a, b);
  return p <= 0 || p >= 1 ? 0 : Math.sin(Math.PI * p);
};

// Las plantillas tienen una duración natural (`base`). Si el clip dura menos,
// todo se acelera en proporción; si dura más, la animación va a su ritmo y el
// final queda vivo (movimiento ambiente) hasta que el clip termina.
export const relojDe = (t, duracion, base) => (duracion >= base ? t : t * (base / duracion));

// ---- Azar con semilla -------------------------------------------------------------

export function semillaDe(texto) {
  let h = 2166136261;
  for (const c of String(texto)) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return h >>> 0;
}

export function azar(semilla) {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- Color --------------------------------------------------------------------------

function rgb(hex) {
  const n = parseInt(String(hex).slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export const rgba = (hex, a) => {
  const [r, g, b] = rgb(hex);
  return `rgba(${r},${g},${b},${acotar(a)})`;
};

export function tono(a, b, k) {
  const x = rgb(a);
  const y = rgb(b);
  const c = x.map((v, i) => Math.round(mezclar(v, y[i], acotar(k))));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

// Luminancia relativa (WCAG) para elegir texto claro u oscuro sobre un color.
function luminancia(hex) {
  const [r, g, b] = rgb(hex).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const sobre = (fondo, marca) => (luminancia(fondo) > 0.42 ? marca.oscuro : marca.claro);

// ---- Formas ---------------------------------------------------------------------------

export function rectRedondo(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

// Cápsula centrada en (cx, cy).
export const capsula = (ctx, cx, cy, w, h) => rectRedondo(ctx, cx - w / 2, cy - h / 2, w, h, h / 2);

// Degradado cónico que recorre los colores de la marca y vuelve al primero.
export function conico(ctx, cx, cy, angulo, colores) {
  const g = ctx.createConicGradient(angulo, cx, cy);
  const lista = [...colores, colores[0]];
  lista.forEach((c, i) => g.addColorStop(i / (lista.length - 1), c));
  return g;
}

// Borde de luz alrededor de una cápsula: un trazo nítido y dos capas de
// resplandor. `brillo` 0..1 controla cuánto se abre la luz.
export function halo(ctx, { cx, cy, w, h, angulo, colores, grosor = 3, brillo = 0.6, alfa = 1 }) {
  const estilo = conico(ctx, cx, cy, angulo, colores);
  ctx.save();
  ctx.globalAlpha = alfa;
  ctx.globalCompositeOperation = 'lighter';
  for (const [blur, ancho, a] of [[60 * brillo + 8, grosor * 10, 0.35 * brillo], [18, grosor * 4, 0.55], [0, grosor, 1]]) {
    if (a <= 0.001) continue;
    ctx.filter = blur > 0 ? `blur(${blur.toFixed(1)}px)` : 'none';
    ctx.globalAlpha = alfa * a;
    ctx.lineWidth = ancho;
    ctx.strokeStyle = estilo;
    capsula(ctx, cx, cy, w, h);
    ctx.stroke();
  }
  ctx.restore();
}

// Glifos simples de trazo (espacio de 24 × 24, centrados en el origen).
// Son de la casa: no reproducen íconos de ninguna marca.
const GLIFOS = {
  chispa: (ctx) => { ctx.moveTo(0, -10); ctx.quadraticCurveTo(1.5, -1.5, 10, 0); ctx.quadraticCurveTo(1.5, 1.5, 0, 10); ctx.quadraticCurveTo(-1.5, 1.5, -10, 0); ctx.quadraticCurveTo(-1.5, -1.5, 0, -10); },
  mas: (ctx) => { ctx.moveTo(0, -8); ctx.lineTo(0, 8); ctx.moveTo(-8, 0); ctx.lineTo(8, 0); },
  anillo: (ctx) => { ctx.moveTo(8, 0); ctx.arc(0, 0, 8, 0, Math.PI * 2); },
  play: (ctx) => { ctx.moveTo(-5, -8); ctx.lineTo(8, 0); ctx.lineTo(-5, 8); ctx.closePath(); },
  check: (ctx) => { ctx.moveTo(-8, 1); ctx.lineTo(-2.5, 6.5); ctx.lineTo(8.5, -5.5); },
  ondas: (ctx) => { for (const [x, h] of [[-7, 5], [-2.3, 10], [2.3, 7], [7, 3]]) { ctx.moveTo(x, -h); ctx.lineTo(x, h); } },
  rayo: (ctx) => { ctx.moveTo(2, -10); ctx.lineTo(-6, 2); ctx.lineTo(0, 2); ctx.lineTo(-2, 10); ctx.lineTo(6, -2); ctx.lineTo(0, -2); ctx.closePath(); },
  flecha: (ctx) => { ctx.moveTo(-8, 0); ctx.lineTo(8, 0); ctx.moveTo(2, -6); ctx.lineTo(8, 0); ctx.lineTo(2, 6); },
};
export const NOMBRES_GLIFOS = Object.keys(GLIFOS);

export function glifo(ctx, nombre, x, y, tam, color, { grosor = 2.2, relleno = false } = {}) {
  const dibujo = GLIFOS[nombre];
  if (!dibujo) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(tam / 24, tam / 24);
  ctx.beginPath();
  dibujo(ctx);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (relleno || nombre === 'chispa' || nombre === 'rayo') {
    ctx.fillStyle = color;
    ctx.fill();
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = grosor;
    ctx.stroke();
  }
  ctx.restore();
}

// ---- Texto --------------------------------------------------------------------------------

export const fuente = (peso, tam, familia) => `${peso} ${tam.toFixed(1)}px ${familia}`;

// Pone la fuente más grande (hasta `tam`) con la que `texto` entra en `max`.
export function ajustarTexto(ctx, texto, { tam, max, peso = 600, familia, minimo = 18 }) {
  let t = tam;
  ctx.font = fuente(peso, t, familia);
  while (t > minimo && ctx.measureText(texto).width > max) {
    t *= 0.94;
    ctx.font = fuente(peso, t, familia);
  }
  return t;
}

// Texto que aparece subiendo y desenfocándose menos a medida que entra.
export function textoQueSube(ctx, texto, x, y, p, { color, subida = 28, alinear = 'center' }) {
  if (p <= 0 || !texto) return;
  const e = salida(p);
  ctx.save();
  ctx.globalAlpha *= acotar(p * 1.6);
  ctx.fillStyle = color;
  ctx.textAlign = alinear;
  ctx.textBaseline = 'middle';
  if (e < 0.98) ctx.filter = `blur(${((1 - e) * 10).toFixed(1)}px)`;
  ctx.fillText(texto, x, y + (1 - e) * subida);
  ctx.restore();
}

// ---- Imágenes ---------------------------------------------------------------------------

// Dibuja el logo dentro de una caja de max × max, centrado en (cx, cy).
export function logo(ctx, imagen, cx, cy, max, alfa = 1) {
  if (!imagen || !imagen.width || !imagen.height) return false;
  const k = Math.min(max / imagen.width, max / imagen.height);
  const w = imagen.width * k;
  const h = imagen.height * k;
  ctx.save();
  ctx.globalAlpha *= acotar(alfa);
  ctx.drawImage(imagen, cx - w / 2, cy - h / 2, w, h);
  ctx.restore();
  return true;
}
