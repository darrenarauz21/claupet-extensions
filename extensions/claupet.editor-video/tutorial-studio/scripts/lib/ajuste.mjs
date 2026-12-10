// ajuste.mjs — encaja la duración de una toma en la de su voz sin acelerar el
// cursor. Se tocan solo las PAUSAS: los tramos en que la imagen está quieta
// (showreel deja una nota en pantalla para que se alcance a leer).
//
//   - Si la toma es más larga que la voz, las pausas se acortan, todas al
//     mismo tope y nunca por debajo de PAUSA_MINIMA. Si ni así alcanza, se
//     acelera lo que queda: perder el desenlace es peor que un ritmo algo más vivo.
//   - Si la voz es más larga, las pausas se alargan en proporción a lo que ya
//     duraban, en vez de congelar el último cuadro mientras la voz sigue.
//
// El resultado es un mapa de tiempos por tramos que se aplica con setpts + fps
// dentro del mismo ffmpeg que ya recodifica la escena: no hay archivos intermedios.

import { spawnSync } from 'node:child_process';

export const PAUSA_MINIMA = 0.45;   // s: una nota más corta no se alcanza a leer
export const TOLERANCIA = 0.3;      // s de diferencia que no vale la pena ajustar
export const ACELERACION_VISIBLE = 1.25; // a partir de aquí el cursor se nota apurado

// Cómo se reconoce el movimiento. No sirve el promedio de cambio de la imagen
// (freezedetect): el cursor es tan chico que al deslizarse cambia ~0.05/255 en
// promedio, y con el umbral de freezedetect que encontraba las pausas (0.003,
// ~0.77/255) el cursor contaba como "quieto" y se aceleraba. Se mira el cambio
// MÁXIMO de un píxel entre cuadros, que no depende del tamaño de lo que se mueve:
//   quieto (ruido del códec)          máximo 0-8, a veces hasta 40
//   cursor, tecleo, clic, zoom        máximo ~255
//   parpadeo del cursor de texto      máximo ~250, pero en UN cuadro cada 0.5 s
// Un fundido (la tarjeta de título que aparece) cambia poco cada píxel pero en
// toda el área: ahí el máximo puede quedar bajo 64 y lo delata el PROMEDIO,
// que en un fundido va de 0.03 a 30 y en un cuadro quieto no pasa de 0.001.
// Un cambio cuenta como movimiento solo si hay otro a pocos cuadros: el
// parpadeo y el ruido de un cuadro suelto no cortan una pausa.
const CAMBIO_MAXIMO = 64;           // diferencia máxima de un píxel (0-255)
const CAMBIO_PROMEDIO = 0.01;       // diferencia promedio de la imagen (0-255)
const VECINDAD = 3;                 // cuadros: dos cambios así de cerca son movimiento
const QUIETO_MINIMO = 0.35;         // s sin movimiento para que cuente como pausa

// Devuelve [[inicio, fin]] de los tramos sin movimiento, ordenados.
export function detectarPausas(ffmpeg, archivo, duracion) {
  const r = spawnSync(ffmpeg, [
    '-hide_banner', '-nostats', '-i', archivo, '-map', '0:v:0',
    '-vf', 'format=gray,tblend=all_mode=difference,signalstats,'
      + 'metadata=print:key=lavfi.signalstats.YMAX,metadata=print:key=lavfi.signalstats.YAVG',
    '-f', 'null', '-',
  ], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error('no se pudo medir el movimiento de ' + archivo + ':\n' + String(r.stderr || r.error || '').trim().slice(-800));

  // Cada cuadro de tblend es la diferencia con el ANTERIOR y lleva el tiempo del
  // posterior. Cada metadata=print escribe su línea de cuadro y su valor.
  const porTiempo = new Map();
  let t = null;
  for (const linea of String(r.stderr || '').split(/\r?\n/)) {
    const mt = /pts_time:\s*([\d.]+)/.exec(linea);
    if (mt) { t = mt[1]; if (!porTiempo.has(t)) porTiempo.set(t, {}); continue; }
    const mv = /signalstats\.(YMAX|YAVG)=([\d.e+-]+)/.exec(linea);
    if (mv && t !== null) porTiempo.get(t)[mv[1]] = Number(mv[2]);
  }
  const tiempos = [];
  const cambios = [];
  for (const [clave, v] of porTiempo) {
    tiempos.push(Number(clave));
    cambios.push((v.YMAX ?? 0) >= CAMBIO_MAXIMO || (v.YAVG ?? 0) >= CAMBIO_PROMEDIO);
  }
  const n = cambios.length;
  if (n < 2) return [];
  const cuadro = (tiempos[n - 1] - tiempos[0]) / (n - 1) || 1 / 30;

  // Movimiento: un cambio con otro a VECINDAD cuadros o menos, más los cuadros entre ellos.
  const mueve = new Array(n).fill(false);
  let ultimo = -Infinity;
  for (let k = 0; k < n; k++) {
    if (!cambios[k]) continue;
    if (k - ultimo <= VECINDAD) for (let j = Math.max(0, ultimo); j <= k; j++) mueve[j] = true;
    ultimo = k;
  }

  // Una racha de diferencias quietas k=p..q significa que la imagen no cambia
  // desde el cuadro p-1 hasta el q: quieta de tiempos[p] - cuadro a tiempos[q] + cuadro.
  const pausas = [];
  let p = null;
  for (let k = 0; k <= n; k++) {
    if (k < n && !mueve[k]) { if (p === null) p = k; continue; }
    if (p !== null) {
      const a = Math.max(0, tiempos[p] - cuadro);
      const b = k === n ? duracion : Math.min(duracion, tiempos[k - 1] + cuadro);
      if (b - a >= QUIETO_MINIMO) pausas.push([a, b]);
      p = null;
    }
  }
  return pausas;
}

const suma = (xs) => xs.reduce((s, x) => s + x, 0);

// tramos: lista contigua [{ a, b, k }] que cubre [0, duracion]; k es cuánto
// dura en la salida cada segundo de la entrada.
export function planAjuste(duracion, pausas, objetivo) {
  const igual = { tramos: [], salida: duracion, modo: 'igual', velocidad: 1, pausas: 0 };
  if (Math.abs(objetivo - duracion) <= TOLERANCIA) return igual;

  const quietas = pausas
    .map(([a, b]) => [Math.max(0, a), Math.min(duracion, b)])
    .filter(([a, b]) => b - a > 0.05)
    .sort((x, y) => x[0] - y[0]);
  const largos = quietas.map(([a, b]) => b - a);
  const quieto = suma(largos);
  const movimiento = duracion - quieto;

  let nuevoLargo;
  let velocidad = 1;
  let modo;
  if (objetivo < duracion) {
    // El tope más alto que deja la toma en la duración pedida (búsqueda binaria).
    const medir = (tope) => movimiento + suma(largos.map((f) => Math.min(f, tope)));
    let tope = PAUSA_MINIMA;
    if (medir(PAUSA_MINIMA) < objetivo) {
      let lo = PAUSA_MINIMA;
      let hi = Math.max(PAUSA_MINIMA, ...largos);
      for (let i = 0; i < 40; i++) {
        const medio = (lo + hi) / 2;
        if (medir(medio) > objetivo) hi = medio; else lo = medio;
      }
      tope = lo;
    }
    nuevoLargo = (f) => Math.min(f, tope);
    const resultante = medir(tope);
    if (resultante > objetivo + 0.01) velocidad = resultante / objetivo;
    modo = 'recorte';
  } else {
    // Sin pausas no hay dónde estirar: quien llama congela el último cuadro.
    if (quieto === 0) return { ...igual, modo: 'sin-pausas' };
    const factor = (objetivo - movimiento) / quieto;
    nuevoLargo = (f) => f * factor;
    modo = 'estirado';
  }

  const tramos = [];
  let cursor = 0;
  for (const [a, b] of quietas) {
    if (a > cursor) tramos.push({ a: cursor, b: a, k: 1 / velocidad });
    tramos.push({ a, b, k: nuevoLargo(b - a) / (b - a) / velocidad });
    cursor = b;
  }
  if (cursor < duracion) tramos.push({ a: cursor, b: duracion, k: 1 / velocidad });

  const salida = suma(tramos.map((t) => (t.b - t.a) * t.k));
  return { tramos, salida, modo, velocidad, pausas: quietas.length };
}

// Filtro de ffmpeg que aplica el plan: setpts reubica cada cuadro en el tiempo
// de salida y fps reparte de nuevo los cuadros (duplica en las pausas que se
// alargan y descarta en las que se acortan). Se escribe como una suma de
// clip(), sin if() anidados, para que no importe cuántos tramos haya.
// Devuelve null si no hay nada que ajustar.
export function filtroAjuste(plan, fps) {
  if (!plan.tramos.length) return null;
  const n = (x) => x.toFixed(6);
  const expr = plan.tramos.map((t) => `${n(t.k)}*clip(T-${n(t.a)},0,${n(t.b - t.a)})`).join('+');
  return `setpts='(${expr})/TB',fps=${fps}`;
}

// Una línea para el resumen: qué se hizo con la toma.
export function describirAjuste(plan, original) {
  const delta = plan.salida - original;
  if (plan.modo === 'igual') return 'sin cambios';
  if (plan.modo === 'sin-pausas') return 'sin pausas que estirar';
  const signo = delta >= 0 ? '+' : '−';
  let txt = `${signo}${Math.abs(delta).toFixed(1)} s en ${plan.pausas} pausas`;
  if (plan.velocidad > 1.001) txt += ` y ×${plan.velocidad.toFixed(2)}`;
  return txt;
}
