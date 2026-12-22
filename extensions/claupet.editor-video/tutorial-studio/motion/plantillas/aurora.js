// aurora — una aurora procedural con los colores de la marca se mueve sobre
// un cielo oscuro, y una burbuja de vidrio con una onda de voz trae el
// mensaje. Para una pregunta, una cita o un beneficio.

import {
  ALTO, ANCHO, acotar, ajustarTexto, azar, capsula, relojDe, resorte, rgba, tono, tramo,
  textoQueSube,
} from '../dibujo.js';

const BASE = 6;
const BAJA = { w: 480, h: 270 }; // la aurora se dibuja chica y se agranda: el desenfoque sale gratis

function cielo(aux, r, marca) {
  const ctx = aux;
  const { w, h } = BAJA;
  ctx.globalCompositeOperation = 'source-over';
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, tono(marca.oscuro, '#000000', 0.35));
  g.addColorStop(1, tono(marca.oscuro, marca.colores[0], 0.12));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  ctx.globalCompositeOperation = 'lighter';
  ctx.lineCap = 'round';
  const capas = Math.min(4, marca.colores.length);
  for (let k = 0; k < capas; k++) {
    const color = marca.colores[k];
    const base = h * (0.3 + 0.1 * k);
    const fase = k * 1.7;
    ctx.beginPath();
    for (let x = -20; x <= w + 20; x += 6) {
      const y = base
        + 18 * Math.sin(x * 0.012 + r * (0.35 + 0.08 * k) + fase)
        + 9 * Math.sin(x * 0.031 - r * (0.6 + 0.1 * k) + fase * 2)
        + 4 * Math.sin(x * 0.07 + r * 1.3);
      if (x === -20) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    // La cortina: el mismo trazo hacia arriba, cada vez más tenue.
    for (let s = 0; s < 7; s++) {
      ctx.save();
      ctx.translate(0, -s * 7);
      ctx.filter = `blur(${4 + s * 1.5}px)`;
      ctx.strokeStyle = rgba(color, (0.34 - s * 0.045) * (0.75 + 0.25 * Math.sin(r * 0.9 + k + s * 0.4)));
      ctx.lineWidth = 10 + s * 2;
      ctx.stroke();
      ctx.restore();
    }
  }
  ctx.filter = 'none';
  ctx.globalCompositeOperation = 'source-over';
}

export default {
  id: 'aurora',
  nombre: { es: 'Aurora con burbuja', en: 'Aurora bubble' },
  descripcion: {
    es: 'Una aurora con los colores de la marca y una burbuja con onda de voz que trae el mensaje. Fondo oscuro.',
    en: 'A brand-colored aurora and a bubble with a voice wave carrying the message. Dark background.',
  },
  duracion: { base: BASE, minimo: 3 },
  campos: [
    { clave: 'titulo', etiqueta: { es: 'Mensaje de la burbuja', en: 'Bubble message' }, max: 44, obligatorio: true },
    { clave: 'subtitulo', etiqueta: { es: 'Texto de abajo', en: 'Text below' }, max: 90 },
  ],

  dibujar(ctx, t, e) {
    const { marca, textos, familia } = e;
    const r = relojDe(t, e.duracion, BASE);
    const cx = ANCHO / 2;

    const aux = e.auxiliar('aurora', BAJA.w, BAJA.h);
    cielo(aux, r, marca);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.globalAlpha = acotar(r / 0.6);
    ctx.fillStyle = marca.oscuro;
    ctx.fillRect(0, 0, ANCHO, ALTO);
    ctx.drawImage(aux.canvas, 0, 0, ANCHO, ALTO);
    ctx.restore();

    // Estrellas que titilan.
    const al = azar(e.semilla);
    ctx.save();
    for (let i = 0; i < 90; i++) {
      const x = al() * ANCHO;
      const y = al() * ALTO * 0.75;
      const tam = 0.8 + al() * 1.8;
      const brillo = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(r * (0.8 + al() * 1.6) + al() * 6.28));
      ctx.fillStyle = rgba(marca.claro, brillo * acotar(r / 1.2));
      ctx.beginPath();
      ctx.arc(x, y, tam, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // La burbuja: entra con resorte.
    const entra = resorte(r - 0.6, { frecuencia: 1.8, amortiguacion: 6.5 });
    if (entra <= 0.001) return;
    ajustarTexto(ctx, textos.titulo, { tam: 54, max: 980, peso: 550, familia });
    const anchoTexto = ctx.measureText(textos.titulo).width;
    const fuenteTitulo = ctx.font;
    const w = 240 + anchoTexto;
    const h = 124;
    const cy = ALTO * 0.6;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(entra, entra);
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 60;
    ctx.shadowOffsetY = 20;
    ctx.fillStyle = rgba(marca.claro, 0.12);
    capsula(ctx, 0, 0, w, h);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = 2;
    ctx.strokeStyle = rgba(marca.claro, 0.28);
    ctx.stroke();

    // La onda de voz: barras que se mueven como si hablara.
    const x0 = -w / 2 + 62;
    for (let i = 0; i < 7; i++) {
      const vivo = 0.35 + 0.65 * Math.abs(Math.sin(r * 5.3 + i * 0.9) * Math.sin(r * 2.1 + i * 1.7));
      const alto = 14 + 46 * vivo * acotar((r - 0.9) / 0.4);
      ctx.fillStyle = marca.colores[i % marca.colores.length];
      capsula(ctx, x0 + i * 13, 0, 7, Math.max(7, alto));
      ctx.fill();
    }
    ctx.font = fuenteTitulo;
    ctx.fillStyle = marca.claro;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const letras = Math.ceil(textos.titulo.length * tramo(r, 1.0, 1.9));
    ctx.fillText(textos.titulo.slice(0, letras), x0 + 112, 2);
    ctx.restore();

    if (textos.subtitulo) {
      ajustarTexto(ctx, textos.subtitulo, { tam: 36, max: ANCHO - 400, peso: 400, familia });
      textoQueSube(ctx, textos.subtitulo, cx, cy + 130, tramo(r, 2.0, 2.8), { color: rgba(marca.claro, 0.74) });
    }
  },
};
