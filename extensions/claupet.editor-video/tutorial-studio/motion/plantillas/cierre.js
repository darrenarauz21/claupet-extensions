// cierre — cortes de color cada vez más rápidos sobre una forma que crece sin
// pausa, que aterrizan en el logo, el nombre y una llamada a la acción.
// Para cerrar un tutorial o un film.

import {
  ALTO, ANCHO, acotar, ajustarTexto, capsula, conico, fuente, glifo, logo, rectRedondo, relojDe,
  resorte, rgba, salida, sobre, suave, tramo, textoQueSube,
} from '../dibujo.js';

const BASE = 4.8;
const PRIMER_CORTE = 0.08;
const PRIMER_TRAMO = 0.42;
const ACELERA = 0.74;
const TRAMO_MINIMO = 0.05;
const FORMAS = ['circulo', 'cuadro', 'chispa', 'capsula'];

// Los cortes: cada tramo dura un 74 % del anterior.
const CORTES = (() => {
  const lista = [];
  let t = PRIMER_CORTE;
  let d = PRIMER_TRAMO;
  while (d >= TRAMO_MINIMO) { lista.push([t, t + d]); t += d; d *= ACELERA; }
  return lista;
})();
const ATERRIZA = CORTES[CORTES.length - 1][1];

function forma(ctx, tipo, tam, color) {
  ctx.fillStyle = color;
  if (tipo === 'circulo') { ctx.beginPath(); ctx.arc(0, 0, tam, 0, Math.PI * 2); ctx.fill(); }
  else if (tipo === 'cuadro') { rectRedondo(ctx, -tam, -tam, tam * 2, tam * 2, tam * 0.42); ctx.fill(); }
  else if (tipo === 'capsula') { capsula(ctx, 0, 0, tam * 2.6, tam * 1.1); ctx.fill(); }
  else glifo(ctx, 'chispa', 0, 0, tam * 2.4, color);
}

export default {
  id: 'cierre',
  nombre: { es: 'Cierre con cortes de marca', en: 'Brand-cut outro' },
  descripcion: {
    es: 'Cortes de color que se aceleran y aterrizan en el logo, el nombre y una llamada a la acción.',
    en: 'Accelerating color cuts that land on the logo, the name and a call to action.',
  },
  duracion: { base: BASE, minimo: 3 },
  campos: [
    { clave: 'titulo', etiqueta: { es: 'Nombre (por defecto, el de la marca)', en: 'Name (brand name by default)' }, max: 40 },
    { clave: 'llamada', etiqueta: { es: 'Llamada a la acción o dirección web', en: 'Call to action or web address' }, max: 60 },
  ],

  dibujar(ctx, t, e) {
    const { marca, textos, familia } = e;
    const r = relojDe(t, e.duracion, BASE);
    const cx = ANCHO / 2;
    const cy = ALTO / 2;
    const colores = marca.colores;
    const nombre = textos.titulo || marca.nombre;

    if (r < ATERRIZA) {
      // Corte actual: fondo y forma cambian; el tamaño sigue una sola curva.
      let i = CORTES.findIndex(([a, b]) => r >= a && r < b);
      if (i < 0) i = 0;
      const fondo = r < PRIMER_CORTE ? marca.oscuro : colores[i % colores.length];
      ctx.fillStyle = fondo;
      ctx.fillRect(0, 0, ANCHO, ALTO);
      if (r >= PRIMER_CORTE) {
        const tam = 90 + 210 * suave(tramo(r, PRIMER_CORTE, ATERRIZA));
        const contraste = i % 2 ? sobre(fondo, marca) : colores[(i + 2) % colores.length];
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(r * 0.7);
        forma(ctx, FORMAS[i % FORMAS.length], tam, contraste === fondo ? sobre(fondo, marca) : contraste);
        ctx.restore();
      }
      return;
    }

    // Aterrizaje: fondo claro, el logo (o el nombre) salta con resorte.
    ctx.fillStyle = marca.claro;
    ctx.fillRect(0, 0, ANCHO, ALTO);
    const s = r - ATERRIZA;
    const salto = resorte(s, { frecuencia: 1.7, amortiguacion: 5.5 });
    const conLogo = marca.logo && e.logo;
    const yMarca = cy - (nombre && conLogo ? 60 : 0) - (textos.llamada ? 40 : 0);

    // Anillo de luz que gira detrás de la marca: el final nunca queda quieto.
    ctx.save();
    ctx.globalAlpha = 0.55 * tramo(s, 0.2, 0.8);
    ctx.lineWidth = 5;
    ctx.strokeStyle = conico(ctx, cx, yMarca, s * 1.1, colores);
    ctx.beginPath();
    ctx.arc(cx, yMarca, 150 + 6 * Math.sin(s * 1.8), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    ctx.save();
    ctx.translate(cx, yMarca);
    ctx.scale(Math.max(0, salto), Math.max(0, salto));
    if (conLogo) logo(ctx, e.logo, 0, 0, 190);
    else {
      ctx.fillStyle = colores[0];
      ctx.beginPath();
      ctx.arc(0, 0, 96, 0, Math.PI * 2);
      ctx.fill();
      glifo(ctx, 'chispa', 0, 0, 104, sobre(colores[0], marca));
    }
    ctx.restore();

    let y = yMarca + 200;
    if (nombre) {
      ajustarTexto(ctx, nombre, { tam: 72, max: ANCHO - 400, peso: 680, familia });
      textoQueSube(ctx, nombre, cx, y, tramo(s, 0.3, 0.9), { color: marca.oscuro });
      y += 100;
    }
    if (textos.llamada) {
      const p = tramo(s, 0.6, 1.2);
      if (p > 0) {
        ctx.font = fuente(500, 34, familia);
        const w = ctx.measureText(textos.llamada).width + 80;
        ctx.save();
        ctx.globalAlpha = acotar(p * 1.5);
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = rgba(marca.oscuro, 0.22);
        capsula(ctx, cx, y + (1 - salida(p)) * 20, w, 72);
        ctx.stroke();
        ctx.restore();
        textoQueSube(ctx, textos.llamada, cx, y, p, { color: rgba(marca.oscuro, 0.85), subida: 20 });
      }
    }
  },
};
