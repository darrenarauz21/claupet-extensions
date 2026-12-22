// marca.js — la identidad visual que usan las plantillas: nombre, colores,
// fondo oscuro y claro, logo y fuente. Cada proyecto la define en marca.json
// (formato en skills/tutorial/referencia-edicion.md); lo que falte sale de
// MARCA_POR_DEFECTO, una paleta neutra que no imita a ninguna marca.
//
// Sin dependencias: lo usan la página del editor, el Chromium que exporta y Node.

export const MARCA_POR_DEFECTO = Object.freeze({
  nombre: '',
  colores: Object.freeze(['#6C5CE7', '#00B8D9', '#FF7A59', '#FFC145', '#2ED47A']),
  oscuro: '#0B0B12',
  claro: '#F5F6FA',
});

export const MIN_COLORES = 2;
export const MAX_COLORES = 8;
export const MAX_NOMBRE = 40;
const COLOR = /^#[0-9a-f]{6}$/i;

// Errores de una marca tal como viene de marca.json (sin rutas de archivos:
// esas las valida Node, que sabe dónde está el proyecto).
export function erroresMarca(m) {
  const errores = [];
  if (m === undefined || m === null) return errores;
  if (typeof m !== 'object' || Array.isArray(m)) return ['la marca debe ser un objeto'];
  if (m.nombre !== undefined && (typeof m.nombre !== 'string' || m.nombre.length > MAX_NOMBRE)) {
    errores.push(`"nombre" debe ser texto de hasta ${MAX_NOMBRE} caracteres`);
  }
  if (m.colores !== undefined) {
    if (!Array.isArray(m.colores) || m.colores.length < MIN_COLORES || m.colores.length > MAX_COLORES || !m.colores.every((c) => COLOR.test(c))) {
      errores.push(`"colores" debe ser una lista de ${MIN_COLORES} a ${MAX_COLORES} colores en formato #RRGGBB`);
    }
  }
  for (const k of ['oscuro', 'claro']) {
    if (m[k] !== undefined && (typeof m[k] !== 'string' || !COLOR.test(m[k]))) errores.push(`"${k}" debe ser un color #RRGGBB`);
  }
  for (const k of ['logo', 'fuente']) {
    if (m[k] !== undefined && m[k] !== null && typeof m[k] !== 'string') errores.push(`"${k}" debe ser la ruta de un archivo del proyecto`);
  }
  return errores;
}

// Marca completa para dibujar. `tieneLogo` y `tieneFuente` dicen si los
// archivos existen; las plantillas no ven rutas.
export function normalizarMarca(m, { tieneLogo = false, tieneFuente = false } = {}) {
  const base = m && typeof m === 'object' && !erroresMarca(m).length ? m : {};
  return {
    nombre: (base.nombre ?? MARCA_POR_DEFECTO.nombre).trim(),
    colores: (base.colores ?? MARCA_POR_DEFECTO.colores).map((c) => c.toUpperCase()),
    oscuro: (base.oscuro ?? MARCA_POR_DEFECTO.oscuro).toUpperCase(),
    claro: (base.claro ?? MARCA_POR_DEFECTO.claro).toUpperCase(),
    logo: !!tieneLogo,
    fuente: !!tieneFuente,
  };
}
