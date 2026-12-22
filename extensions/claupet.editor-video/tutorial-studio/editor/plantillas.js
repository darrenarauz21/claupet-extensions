// plantillas.js — los clips de plantilla de motion en la página del editor.
//
// Dibuja con el mismo motor que exporta el video (motion/motor.js): la vista
// previa, las miniaturas de la línea de tiempo y lo que sale en el MP4 son el
// mismo código. Carga el logo y la fuente de la marca una vez por versión de
// marca.json (su huella) y prepara cada clip una vez por combinación de
// plantilla, textos y duración.

import { cargarRecursos, dibujarCuadro, prepararClip } from './motion/motor.js';
import { DURACION_MAXIMA, describirPlantillas, plantillaPorId } from './motion/catalogo.js';

const MAX_PREPARADOS = 40;
const RESOLUCION_VISTA = 960; // px de ancho máximos de la vista previa: sobra y no pesa

const estado = {
  huella: null,
  marca: null,
  recursos: { logo: null, familia: undefined },
  cargando: null,
  preparados: new Map(),
};

export const catalogo = (idioma = 'es') => describirPlantillas(idioma);
export const nombrePlantilla = (id, idioma = 'es') => {
  const p = plantillaPorId(id);
  return p ? (p.nombre[idioma] || p.nombre.es) : id;
};
export const camposDe = (id) => (plantillaPorId(id) ? plantillaPorId(id).campos.map((c) => c.clave) : []);
export const duracionBase = (id) => plantillaPorId(id)?.duracion.base ?? 4;
export const duracionMinima = (id) => plantillaPorId(id)?.duracion.minimo ?? 2;
export { DURACION_MAXIMA };

// Pone al día la marca con la de la vista. Si cambió, vuelve a cargar el logo y
// la fuente y llama a `listo` para repintar.
export function sincronizarMarca(marcaVista, listo) {
  if (!marcaVista || marcaVista.huella === estado.huella) return;
  estado.huella = marcaVista.huella;
  estado.marca = {
    nombre: marcaVista.nombre, colores: marcaVista.colores, oscuro: marcaVista.oscuro, claro: marcaVista.claro,
    logo: !!marcaVista.logo && !marcaVista.errores?.length, fuente: !!marcaVista.fuente && !marcaVista.errores?.length,
  };
  estado.preparados.clear();
  const huella = estado.huella;
  const q = `?h=${encodeURIComponent(huella)}`;
  estado.cargando = cargarRecursos({
    urlLogo: estado.marca.logo ? '/media/marca/logo' + q : null,
    urlFuente: estado.marca.fuente ? '/media/marca/fuente' + q : null,
  }).then((r) => {
    if (estado.huella !== huella) return;
    estado.recursos = r;
    estado.preparados.clear();
    estado.cargando = null;
    if (listo) listo();
  });
}

function preparado(clip, duracion) {
  if (!estado.marca) return null;
  const clave = JSON.stringify([clip.id, clip.plantilla, clip.textos || {}, Math.round(duracion * 1000)]);
  let p = estado.preparados.get(clave);
  if (!p) {
    try { p = prepararClip({ id: clip.id, plantilla: clip.plantilla, duracion, textos: clip.textos }, estado.marca, estado.recursos); }
    catch { return null; }
    if (estado.preparados.size >= MAX_PREPARADOS) estado.preparados.delete(estado.preparados.keys().next().value);
    estado.preparados.set(clave, p);
  }
  return p;
}

// Ajusta la resolución interna del lienzo a su tamaño en pantalla (con tope).
function medirLienzo(lienzo) {
  const r = lienzo.getBoundingClientRect();
  const ancho = Math.max(160, Math.min(RESOLUCION_VISTA, Math.round(r.width * (window.devicePixelRatio || 1))));
  const alto = Math.round(ancho * 9 / 16);
  if (lienzo.width !== ancho || lienzo.height !== alto) { lienzo.width = ancho; lienzo.height = alto; }
}

// Dibuja el segundo `t` de un clip de plantilla que dura `duracion`.
// Devuelve false si todavía no se puede (la marca no cargó).
export function dibujar(lienzo, clip, duracion, t, { medir = true } = {}) {
  const p = preparado(clip, duracion);
  if (!p) return false;
  if (medir) medirLienzo(lienzo);
  dibujarCuadro(lienzo.getContext('2d'), lienzo.width, lienzo.height, p, Math.min(Math.max(0, t), duracion));
  return true;
}

// Miniaturas de un clip de plantilla para la línea de tiempo: `n` cuadros
// repartidos en su duración, uno al lado del otro.
export function miniaturas(lienzo, clip, duracion, alto) {
  const p = preparado(clip, duracion);
  if (!p) return false;
  const anchoCuadro = Math.round(alto * 16 / 9);
  const ancho = Math.max(anchoCuadro, Math.round(lienzo.getBoundingClientRect().width || anchoCuadro));
  const n = Math.max(1, Math.min(12, Math.ceil(ancho / anchoCuadro)));
  lienzo.width = n * anchoCuadro;
  lienzo.height = alto;
  const ctx = lienzo.getContext('2d');
  const aux = document.createElement('canvas');
  aux.width = anchoCuadro;
  aux.height = alto;
  const actx = aux.getContext('2d');
  for (let i = 0; i < n; i++) {
    // Cada cuadro muestra el final de su tramo: el estado ya armado se lee mejor.
    dibujarCuadro(actx, anchoCuadro, alto, p, Math.min(duracion, ((i + 0.85) / n) * duracion));
    ctx.drawImage(aux, i * anchoCuadro, 0);
  }
  return true;
}
