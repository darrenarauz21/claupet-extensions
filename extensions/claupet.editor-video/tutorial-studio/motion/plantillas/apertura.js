// apertura — una barra de pregunta nace de un punto de luz con el borde
// iluminado por los colores de la marca, escribe una frase y se abre en el
// título del video. Para abrir un tutorial o un film.

import {
  ALTO, ANCHO, acotar, ajustarTexto, campana, capsula, conico, fuente, halo, logo, relojDe, resorte,
  rgba, salida, tono, tramo, textoQueSube,
} from '../dibujo.js';

const BASE = 5;
const BARRA = { w: 1040, h: 124 };

export default {
  id: 'apertura',
  nombre: { es: 'Apertura con halo', en: 'Halo opener' },
  descripcion: {
    es: 'Una barra con borde de luz escribe una frase y se abre en el título. Fondo oscuro.',
    en: 'A light-rimmed bar types a phrase and opens into the title. Dark background.',
  },
  duracion: { base: BASE, minimo: 3 },
  campos: [
    { clave: 'titulo', etiqueta: { es: 'Título', en: 'Title' }, max: 60, obligatorio: true },
    { clave: 'subtitulo', etiqueta: { es: 'Subtítulo', en: 'Subtitle' }, max: 90 },
    { clave: 'frase', etiqueta: { es: 'Frase en la barra', en: 'Phrase in the bar' }, max: 48, porDefecto: { es: 'Pregunta lo que quieras', en: 'Ask anything' } },
  ],

  dibujar(ctx, t, e) {
    const { marca, textos, familia } = e;
    const r = relojDe(t, e.duracion, BASE);
    const cx = ANCHO / 2;
    const cy = ALTO / 2;
    const tintaClara = marca.claro;

    ctx.fillStyle = marca.oscuro;
    ctx.fillRect(0, 0, ANCHO, ALTO);

    // Resplandor ambiente que gira despacio detrás de todo: el cuadro nunca queda quieto.
    const ambiente = 0.18 + 0.5 * campana(r, 0, 1.6) + 0.22 * tramo(r, 2.6, 3.6);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.filter = 'blur(120px)';
    ctx.globalAlpha = ambiente;
    ctx.fillStyle = conico(ctx, cx, cy, r * 0.5, marca.colores);
    capsula(ctx, cx, cy, 1300, 360);
    ctx.fill();
    ctx.restore();

    // 1) La barra nace de un punto y se estira con resorte.
    const abre = resorte(r - 0.15, { frecuencia: 1.6, amortiguacion: 5.5 });
    const sale = salida(tramo(r, 2.75, 3.45));
    const w = acotar(BARRA.w * abre, BARRA.h * 0.3, BARRA.w * 1.08) * (1 + 0.5 * sale);
    const h = BARRA.h * (0.3 + 0.7 * acotar(abre * 1.4)) * (1 + 0.5 * sale);
    const alfaBarra = acotar(r / 0.2) * (1 - sale);

    if (alfaBarra > 0.001) {
      ctx.save();
      ctx.globalAlpha = alfaBarra;
      ctx.fillStyle = tono(marca.oscuro, tintaClara, 0.07);
      capsula(ctx, cx, cy, w, h);
      ctx.fill();
      ctx.restore();

      halo(ctx, {
        cx, cy, w, h, angulo: r * 1.7, colores: marca.colores,
        grosor: 3, brillo: 0.35 + 0.65 * campana(r, 0, 1.4), alfa: alfaBarra,
      });

      // 2) Dentro: un "+" y la frase que se escribe, con cursor.
      const dentro = tramo(r, 0.7, 1.0) * (1 - tramo(r, 2.5, 2.8));
      if (dentro > 0) {
        const frase = textos.frase || '';
        const letras = Math.floor(frase.length * tramo(r, 0.95, 2.2));
        const x0 = cx - w / 2 + 56;
        ctx.save();
        ctx.globalAlpha = alfaBarra * dentro;
        ctx.strokeStyle = rgba(tintaClara, 0.85);
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(x0 - 12, cy); ctx.lineTo(x0 + 12, cy);
        ctx.moveTo(x0, cy - 12); ctx.lineTo(x0, cy + 12);
        ctx.stroke();
        ctx.font = fuente(450, 40, familia);
        ctx.textBaseline = 'middle';
        ctx.fillStyle = rgba(tintaClara, 0.72);
        const visible = frase.slice(0, letras);
        ctx.fillText(visible, x0 + 44, cy + 1);
        if (Math.floor(r * 2.2) % 2 === 0 || letras < frase.length) {
          const xc = x0 + 48 + ctx.measureText(visible).width;
          ctx.fillStyle = rgba(tintaClara, 0.9);
          ctx.fillRect(xc, cy - 22, 3, 44);
        }
        ctx.restore();
      }
    }

    // 3) La luz se abre y queda el título.
    const pTitulo = tramo(r, 2.95, 3.75);
    if (pTitulo > 0) {
      const conLogo = marca.logo && e.logo;
      const yTitulo = cy + (textos.subtitulo ? -28 : 0) + (conLogo ? 40 : 0);
      if (conLogo) logo(ctx, e.logo, cx, yTitulo - 150, 120, salida(pTitulo));
      ajustarTexto(ctx, textos.titulo, { tam: 104, max: ANCHO - 260, peso: 650, familia });
      ctx.save();
      ctx.letterSpacing = `${((1 - salida(pTitulo)) * 14 - 1).toFixed(1)}px`;
      textoQueSube(ctx, textos.titulo, cx, yTitulo, pTitulo, { color: tintaClara });
      ctx.restore();
      if (textos.subtitulo) {
        ajustarTexto(ctx, textos.subtitulo, { tam: 42, max: ANCHO - 360, peso: 400, familia });
        textoQueSube(ctx, textos.subtitulo, cx, yTitulo + 92, tramo(r, 3.25, 4.0), { color: rgba(tintaClara, 0.72) });
      }
      // Un filo de luz bajo el título, que respira.
      const filo = salida(tramo(r, 3.3, 4.1));
      if (filo > 0) {
        const ancho = 520 * filo;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = 0.55 + 0.25 * Math.sin(r * 2.1);
        ctx.filter = 'blur(6px)';
        ctx.fillStyle = conico(ctx, cx, yTitulo + 160, r * 0.9, marca.colores);
        capsula(ctx, cx, yTitulo + (textos.subtitulo ? 160 : 96), ancho, 6);
        ctx.fill();
        ctx.restore();
      }
    }
  },
};
