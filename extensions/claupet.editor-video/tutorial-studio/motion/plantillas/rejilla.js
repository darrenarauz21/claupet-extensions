// rejilla — una rejilla escalonada de fichas de colores aparece en onda desde
// el centro, late una segunda vez y se recoge en una tarjeta con el mensaje.
// Para presentar un tema, una función o una lista de capacidades.

import {
  ALTO, ANCHO, NOMBRES_GLIFOS, acotar, ajustarTexto, azar, campana, glifo, logo, rectRedondo, relojDe,
  resorte, rgba, salida, sobre, tono, tramo, textoQueSube,
} from '../dibujo.js';

const BASE = 5;
const RADIO = 66;
const PASO_X = 168;
const PASO_Y = 150;
const TARJETA = { w: 1120, h: 440, r: 72 };

export default {
  id: 'rejilla',
  nombre: { es: 'Rejilla en onda', en: 'Ripple grid' },
  descripcion: {
    es: 'Fichas de colores aparecen en onda y se recogen en una tarjeta con el mensaje. Fondo claro.',
    en: 'Colored tiles ripple in and gather into a card with the message. Light background.',
  },
  duracion: { base: BASE, minimo: 3 },
  campos: [
    { clave: 'titulo', etiqueta: { es: 'Título', en: 'Title' }, max: 48, obligatorio: true },
    { clave: 'subtitulo', etiqueta: { es: 'Subtítulo', en: 'Subtitle' }, max: 80 },
  ],

  dibujar(ctx, t, e) {
    const { marca, textos, familia } = e;
    const r = relojDe(t, e.duracion, BASE);
    const cx = ANCHO / 2;
    const cy = ALTO / 2;
    const n = marca.colores.length;

    ctx.fillStyle = marca.claro;
    ctx.fillRect(0, 0, ANCHO, ALTO);

    // La rejilla deriva y se acerca despacio todo el tiempo.
    const deriva = r * 18;
    const zoom = 1 + 0.025 * r;
    const recoge = tramo(r, 2.4, 3.4);
    const al = azar(e.semilla);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(zoom, zoom);
    const filas = Math.ceil(ALTO / PASO_Y / 2) + 2;
    const columnas = Math.ceil(ANCHO / PASO_X / 2) + 2;
    for (let j = -filas; j <= filas; j++) {
      for (let i = -columnas; i <= columnas; i++) {
        const x = i * PASO_X + (j % 2 ? PASO_X / 2 : 0) - deriva;
        const y = j * PASO_Y;
        const k = ((i % n) + n + Math.abs(j)) % n;
        const pastel = 0.12 + 0.45 * al();
        const nombreGlifo = NOMBRES_GLIFOS[Math.floor(al() * NOMBRES_GLIFOS.length)];
        const centro = i === 0 && j === 0;
        if (centro) continue;
        const d = Math.hypot(x, y);
        const aparece = resorte(r - 0.1 - d / 1500, { frecuencia: 1.9, amortiguacion: 7 });
        const late = 0.16 * campana(r, 1.55 + d / 1900, 2.15 + d / 1900);
        // Se recogen desde los bordes hacia el centro.
        const seVa = salida(tramo(r, 2.3 + (1 - acotar(d / 1300)) * 0.5, 2.75 + (1 - acotar(d / 1300)) * 0.5));
        const s = Math.max(0, aparece + late) * (1 - seVa);
        if (s <= 0.002) continue;
        const color = tono(marca.colores[k], marca.claro, pastel);
        ctx.save();
        ctx.translate(x * (1 - 0.25 * recoge), y * (1 - 0.25 * recoge));
        ctx.scale(s, s);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(0, 0, RADIO, 0, Math.PI * 2);
        ctx.fill();
        glifo(ctx, nombreGlifo, 0, 0, 50, rgba(sobre(color, marca), 0.85), { grosor: 2.4 });
        ctx.restore();
      }
    }
    ctx.restore();

    // La ficha del centro crece y se vuelve la tarjeta.
    const crece = resorte(r - 2.55, { frecuencia: 1.5, amortiguacion: 6 });
    const nace = resorte(r - 0.05, { frecuencia: 1.9, amortiguacion: 7 });
    const w = RADIO * 2 + (TARJETA.w - RADIO * 2) * crece;
    const h = RADIO * 2 + (TARJETA.h - RADIO * 2) * crece;
    const radio = RADIO + (TARJETA.r - RADIO) * acotar(crece);
    const base = marca.colores[0];
    const escala = r < 2.55 ? Math.max(0, nace + 0.16 * campana(r, 1.55, 2.15)) : 1;
    if (escala > 0.002) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(escala, escala);
      ctx.shadowColor = rgba(marca.oscuro, 0.22 * acotar(crece));
      ctx.shadowBlur = 80;
      ctx.shadowOffsetY = 24;
      // Un brillo que cruza la tarjeta despacio.
      const brillo = ctx.createLinearGradient(-w / 2, -h / 2, w / 2, h / 2);
      const fase = (r * 0.18) % 1;
      brillo.addColorStop(0, base);
      brillo.addColorStop(acotar(fase), tono(base, marca.claro, 0.18));
      brillo.addColorStop(1, tono(base, marca.colores[1 % n], 0.35));
      ctx.fillStyle = brillo;
      rectRedondo(ctx, -w / 2, -h / 2, w, h, radio);
      ctx.fill();
      ctx.restore();
      if (crece < 0.35) glifo(ctx, 'chispa', cx, cy, 56 * escala, rgba(sobre(base, marca), 0.9 * (1 - acotar(crece / 0.35))));
    }

    // El texto de la tarjeta.
    const pTexto = tramo(r, 3.05, 3.75);
    if (pTexto > 0) {
      const tinta = sobre(base, marca);
      const conLogo = marca.logo && e.logo;
      let y = cy + (textos.subtitulo ? -34 : 0) + (conLogo ? 44 : 0);
      if (conLogo) logo(ctx, e.logo, cx, y - 118, 84, salida(pTexto));
      ajustarTexto(ctx, textos.titulo, { tam: 84, max: TARJETA.w - 140, peso: 650, familia });
      textoQueSube(ctx, textos.titulo, cx, y, pTexto, { color: tinta });
      if (textos.subtitulo) {
        y += 82;
        ajustarTexto(ctx, textos.subtitulo, { tam: 36, max: TARJETA.w - 160, peso: 400, familia });
        textoQueSube(ctx, textos.subtitulo, cx, y, tramo(r, 3.3, 4.0), { color: rgba(tinta, 0.78) });
      }
    }
  },
};
