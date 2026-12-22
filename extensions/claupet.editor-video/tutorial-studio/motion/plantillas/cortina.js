// cortina — bandas con los colores de la marca barren la pantalla en
// diagonal y, al retirarse, dejan la portada de un capítulo. Para separar
// partes de un tutorial.

import {
  ALTO, ANCHO, acotar, ajustarTexto, fuente, rectRedondo, relojDe, rgba, salida, salidaExpo,
  sobre, suave, tramo, textoQueSube,
} from '../dibujo.js';

const BASE = 3.4;
const INCLINACION = -0.16; // rad

export default {
  id: 'cortina',
  nombre: { es: 'Cortina de capítulo', en: 'Chapter wipe' },
  descripcion: {
    es: 'Bandas de colores barren la pantalla y dejan la portada de un capítulo. Fondo claro.',
    en: 'Colored bands sweep the screen and reveal a chapter card. Light background.',
  },
  duracion: { base: BASE, minimo: 2 },
  campos: [
    { clave: 'titulo', etiqueta: { es: 'Título del capítulo', en: 'Chapter title' }, max: 56, obligatorio: true },
    { clave: 'etiqueta', etiqueta: { es: 'Etiqueta', en: 'Label' }, max: 24, porDefecto: { es: 'Capítulo', en: 'Chapter' } },
  ],

  dibujar(ctx, t, e) {
    const { marca, textos, familia } = e;
    const r = relojDe(t, e.duracion, BASE);
    const cx = ANCHO / 2;
    const cy = ALTO / 2;
    const colores = marca.colores;
    const n = Math.max(4, colores.length);

    ctx.fillStyle = marca.claro;
    ctx.fillRect(0, 0, ANCHO, ALTO);

    // La portada (debajo de las bandas).
    const pEtiqueta = tramo(r, 0.95, 1.5);
    const pTitulo = tramo(r, 1.1, 1.8);
    if (pEtiqueta > 0) {
      const etiqueta = (textos.etiqueta || '').toUpperCase();
      if (etiqueta) {
        ctx.font = fuente(650, 26, familia);
        ctx.letterSpacing = '4px';
        const w = ctx.measureText(etiqueta).width + 56;
        const e1 = salida(pEtiqueta);
        ctx.save();
        ctx.globalAlpha = acotar(pEtiqueta * 1.5);
        ctx.fillStyle = colores[0];
        rectRedondo(ctx, cx - (w * e1) / 2, cy - 130, w * e1, 52, 26);
        ctx.fill();
        ctx.fillStyle = sobre(colores[0], marca);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        if (e1 > 0.9) ctx.fillText(etiqueta, cx, cy - 103);
        ctx.restore();
        ctx.letterSpacing = '0px';
      }
      ajustarTexto(ctx, textos.titulo, { tam: 96, max: ANCHO - 300, peso: 680, familia });
      textoQueSube(ctx, textos.titulo, cx, cy + 10, pTitulo, { color: marca.oscuro, subida: 40 });

      // Una línea de progreso de la marca, que avanza mientras dure el clip.
      const pLinea = tramo(r, 1.5, Math.max(1.6, relojDe(e.duracion, e.duracion, BASE)));
      const ancho = 420;
      ctx.save();
      ctx.globalAlpha = tramo(r, 1.4, 1.8);
      ctx.fillStyle = rgba(marca.oscuro, 0.08);
      rectRedondo(ctx, cx - ancho / 2, cy + 110, ancho, 6, 3);
      ctx.fill();
      const g = ctx.createLinearGradient(cx - ancho / 2, 0, cx + ancho / 2, 0);
      colores.forEach((c, i) => g.addColorStop(i / Math.max(1, colores.length - 1), c));
      ctx.fillStyle = g;
      rectRedondo(ctx, cx - ancho / 2, cy + 110, ancho * suave(pLinea), 6, 3);
      ctx.fill();
      ctx.restore();
    }

    // Las bandas: entran de izquierda a derecha, escalonadas, y se van igual.
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(INCLINACION);
    const alto = Math.hypot(ANCHO, ALTO) + 200;
    const ancho = (ANCHO + 600) / n;
    const x0 = -(ANCHO + 600) / 2;
    for (let i = 0; i < n; i++) {
      const color = colores[i % colores.length];
      const entra = salidaExpo(tramo(r, 0.04 * i, 0.04 * i + 0.55));
      const sale = salidaExpo(tramo(r, 0.62 + 0.045 * i, 0.62 + 0.045 * i + 0.6));
      if (entra <= 0 || sale >= 1) continue;
      const izq = x0 + i * ancho;
      // Cada banda crece hacia abajo y se recoge hacia arriba.
      const yIni = -alto / 2 + alto * sale;
      const yFin = -alto / 2 + alto * entra;
      if (yFin - yIni < 1) continue;
      ctx.fillStyle = color;
      rectRedondo(ctx, izq - 1, yIni, ancho + 2, yFin - yIni, ancho / 2);
      ctx.fill();
    }
    ctx.restore();
  },
};
