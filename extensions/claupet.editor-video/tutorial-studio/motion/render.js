// render.js — la página que abre el Chromium de exportación
// (scripts/lib/motion.mjs). Expone window.motion para dibujar cuadros de una
// plantilla y devolverlos como imágenes; no hace nada por su cuenta.

import { FAMILIA_MARCA, cargarRecursos, dibujarCuadro, prepararClip } from './motor.js';

const lienzo = document.getElementById('lienzo');
const ctx = lienzo.getContext('2d');
let preparado = null;

window.motion = {
  async preparar({ clip, marca, ancho, alto, urlLogo, urlFuente, idioma }) {
    lienzo.width = ancho;
    lienzo.height = alto;
    const recursos = await cargarRecursos({ urlLogo, urlFuente });
    preparado = prepararClip(clip, marca, recursos, idioma);
    return { logo: !!recursos.logo, fuente: recursos.familia.includes(FAMILIA_MARCA) };
  },

  // Cuadros [desde, desde + cantidad) a `fps`, en base64.
  cuadros({ desde, cantidad, fps, formato = 'image/png', calidad = 0.92 }) {
    if (!preparado) throw new Error('motion.preparar no se llamó');
    const salida = [];
    for (let i = 0; i < cantidad; i++) {
      dibujarCuadro(ctx, lienzo.width, lienzo.height, preparado, (desde + i) / fps);
      salida.push(lienzo.toDataURL(formato, calidad).split(',')[1]);
    }
    return salida;
  },

  // Un cuadro en el segundo `t`, en base64.
  cuadro({ t, formato = 'image/png', calidad = 0.92 }) {
    if (!preparado) throw new Error('motion.preparar no se llamó');
    dibujarCuadro(ctx, lienzo.width, lienzo.height, preparado, t);
    return lienzo.toDataURL(formato, calidad).split(',')[1];
  },
};
