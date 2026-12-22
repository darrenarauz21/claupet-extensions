// motor.js — dibuja un cuadro de una plantilla en un canvas de cualquier
// tamaño. Lo usan la vista previa del editor y render.js (la página que el
// Chromium de exportación abre): así lo que se ve al editar es lo que sale.

import { ALTO, ANCHO, semillaDe } from './dibujo.js';
import { plantillaPorId, textosCompletos } from './catalogo.js';

export const FAMILIA_MARCA = 'MarcaProyecto';
const FAMILIAS = '"Inter", "Segoe UI", "SF Pro Display", Roboto, "Helvetica Neue", Arial, sans-serif';

// Carga el logo y la fuente de la marca desde las direcciones dadas (null si
// no hay). Devuelve { logo, familia }. Un archivo que no carga no detiene el
// dibujo: se usa la fuente del sistema o se omite el logo.
export async function cargarRecursos({ urlLogo = null, urlFuente = null } = {}) {
  let logo = null;
  let familia = FAMILIAS;
  if (urlLogo) {
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = urlLogo;
      await img.decode();
      logo = img;
    } catch { logo = null; }
  }
  if (urlFuente && typeof FontFace === 'function') {
    try {
      const f = new FontFace(FAMILIA_MARCA, `url("${urlFuente}")`);
      await f.load();
      document.fonts.add(f);
      familia = `"${FAMILIA_MARCA}", ${FAMILIAS}`;
    } catch { familia = FAMILIAS; }
  }
  return { logo, familia };
}

// Lienzos auxiliares (por ejemplo, la aurora en baja resolución), uno por
// clave y tamaño, reutilizados entre cuadros.
function fabricaAuxiliares() {
  const cache = new Map();
  return (clave, w, h) => {
    const k = `${clave}|${w}x${h}`;
    if (!cache.has(k)) {
      const lienzo = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
      cache.set(k, lienzo.getContext('2d'));
    }
    return cache.get(k);
  };
}

// Prepara lo que una plantilla necesita para dibujar un clip.
// clip: { id, plantilla, duracion, textos }, marca: normalizarMarca(...),
// recursos: cargarRecursos(...).
export function prepararClip(clip, marca, recursos, idioma = 'es') {
  const plantilla = plantillaPorId(clip.plantilla);
  if (!plantilla) throw new Error(`la plantilla "${clip.plantilla}" no existe`);
  return {
    plantilla,
    entorno: {
      duracion: clip.duracion,
      textos: textosCompletos(clip.plantilla, clip.textos, idioma),
      marca,
      logo: recursos.logo,
      familia: recursos.familia,
      semilla: semillaDe(`${clip.plantilla}|${clip.id || ''}`),
      auxiliar: fabricaAuxiliares(),
    },
  };
}

// Dibuja el segundo `t` del clip preparado en `ctx` (lienzo de ancho × alto).
export function dibujarCuadro(ctx, ancho, alto, preparado, t) {
  ctx.save();
  ctx.setTransform(ancho / ANCHO, 0, 0, alto / ALTO, 0, 0);
  ctx.clearRect(0, 0, ANCHO, ALTO);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.filter = 'none';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
  preparado.plantilla.dibujar(ctx, Math.max(0, t), preparado.entorno);
  ctx.restore();
}
