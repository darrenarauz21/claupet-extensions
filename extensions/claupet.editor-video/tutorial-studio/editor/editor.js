// editor.js — la página del editor del montaje (mundo "Horario de andén").
//
// La edición vive en el servidor (edicion.json). La página la carga, la cambia
// con las mismas operaciones que usa el agente (operaciones.mjs) y la guarda
// entera con la revisión que leyó; si el agente u otra ventana guardó antes, el
// servidor responde 409 y la página carga la versión nueva.
//
// Vista previa en vivo: no hay que armar nada para ver el montaje. Dos capas de
// video se turnan entre clips (así hay fundido); cada toma corre a la velocidad
// que manda el ajuste de pausas en cada tramo, y cada voz suena en su segundo.
// Un reloj maestro manda y corrige a los elementos cuando se desvían.
//
// Los clips de plantilla (motion/) no tienen toma: se dibujan en vivo en un
// lienzo encima del escenario, con el mismo motor que exporta (plantillas.js).

import {
  actualizarClip, actualizarPlantilla, actualizarVoz, agregarClip, agregarPlantilla, agregarVoz, duplicarClip, fijarReemplazos,
  moverClip, partirClip, partirVoz, quitarClip, quitarVoz,
} from './operaciones.mjs';
import * as motion from './plantillas.js';

const ESPERA_GUARDADO = 350;
const FPS = 30;
const MAX_HISTORIAL = 120;
const IMAN_PX = 8;
const ORIGEN = 10; // px antes del segundo 0, para que la cabeza de la aguja se vea entera
const COLORES = ['#2f9e44', '#f59f00', '#4dabf7', '#b197fc', '#ff8787', '#20c997', '#ffd43b', '#e599f7'];
const CAMPOS_CLIP = ['id', 'escena', 'plantilla', 'duracion', 'textos', 'entrada', 'salida', 'ajuste', 'transicion', 'pausa_final'];
const CAMPOS_VOZ = ['id', 'escena', 'entrada', 'salida', 'clip', 'en', 'subtitulos'];

const E = {
  vista: null, edicion: null, revision: 0,
  sel: null,                 // { tipo: 'clip' | 'voz', id }
  modo: 'montaje', pps: 60, iman: true,
  palabras: new Map(), ondas: new Map(), minis: new Map(),
  puntoVoz: null,            // { voz, t, palabra }
  guardando: false, pendiente: false, temporizador: null, error: '',
  historial: [], indice: -1,
  trabajo: null,
  asistente: { en_curso: false, pasos: [] },
  reproduciendo: false, t: 0, ultimo: 0,
  pestana: 'detalles',
  voz: null, vozCargando: false, vocesEleven: undefined, confirmar: null, creditos: null,
};

const $ = (id) => document.getElementById(id);

// ---- DOM ---------------------------------------------------------------------

function el(tag, props = {}, ...hijos) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k === 'style') for (const [p, val] of Object.entries(v)) n.style.setProperty(p, val);
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v === true) n.setAttribute(k, '');
    else n.setAttribute(k, v);
  }
  for (const h of hijos.flat()) if (h !== null && h !== undefined && h !== false) n.append(h);
  return n;
}

// Íconos dibujados (trazo 1.75, 24×24).
const TRAZOS = {
  deshacer: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  rehacer: ['m15 14 5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
  reproducir: [{ d: 'M7 4.8v14.4L19 12z', relleno: true }],
  pausa: [{ d: 'M7 5h3.5v14H7zM13.5 5H17v14h-3.5z', relleno: true }],
  inicio: ['M6 5v14', { d: 'M18 6 9 12l9 6z', relleno: true }],
  fin: ['M18 5v14', { d: 'M6 6l9 6-9 6z', relleno: true }],
  atras: ['M14.5 6 8.5 12l6 6'],
  adelante: ['M9.5 6l6 6-6 6'],
  tijera: ['M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M8.2 7.9 20 18', 'M8.2 16.1 20 6'],
  basura: ['M4 7h16', 'M10 11v6', 'M14 11v6', 'M6 7l1 13h10l1-13', 'M9 7V4h6v3'],
  iman: ['M5 4h4v7a3 3 0 0 0 6 0V4h4v7a7 7 0 0 1-14 0z', 'M5 8h4', 'M15 8h4'],
  menos: ['M5 12h14'],
  mas: ['M12 5v14', 'M5 12h14'],
  enlace: ['M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'],
  aviso: ['M12 4 2.5 20h19z', 'M12 10v4', 'M12 17v.5'],
  lapiz: ['M14 6l4 4-9 9H5v-4z', 'M12.5 7.5l4 4'],
  ojo: ['M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z', 'M12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z'],
  video: ['M3 6.5h12v11H3z', 'M15 10.5l6-3.5v10l-6-3.5'],
  voz: ['M12 3.5a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0v-5a3 3 0 0 1 3-3z', 'M6 11a6 6 0 0 0 12 0', 'M12 17v3.5'],
  exportar: ['M12 4v11', 'M7 10l5 5 5-5', 'M5 20h14'],
  chispa: ['M12 3v4', 'M12 17v4', 'M3 12h4', 'M17 12h4', 'M6.5 6.5l2.5 2.5', 'M15 15l2.5 2.5', 'M17.5 6.5 15 9', 'M9 15l-2.5 2.5'],
};
function icono(nombre) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  for (const t of TRAZOS[nombre] || []) {
    const p = document.createElementNS(ns, 'path');
    const d = typeof t === 'string' ? t : t.d;
    p.setAttribute('d', d);
    if (typeof t === 'object' && t.relleno) { p.setAttribute('fill', 'currentColor'); p.setAttribute('stroke', 'none'); }
    else { p.setAttribute('fill', 'none'); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', '1.75'); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round'); }
    svg.append(p);
  }
  return svg;
}
const ponerIcono = (boton, nombre, texto) => { boton.replaceChildren(icono(nombre)); if (texto) boton.append(texto); };

// ---- Utilidades ----------------------------------------------------------------

const redondear = (x) => Math.round(x * 1000) / 1000;
const acotar = (x, a, b) => Math.min(Math.max(x, a), b);
const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));
function reloj(t, centesimas = true) {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r < 10 ? '0' : ''}${centesimas ? r.toFixed(2) : Math.floor(r)}`;
}
const seg = (x) => (x == null ? '—' : `${Number(x).toFixed(2)} s`);

function aviso(mensaje, tipo = '', accion) {
  const n = el('div', { class: `avisito ${tipo}`, role: tipo === 'error' ? 'alert' : 'status' }, mensaje);
  if (accion) n.append(' ', accion);
  $('avisos').append(n);
  setTimeout(() => n.remove(), tipo === 'error' ? 9000 : 5000);
}

function colorEscena(id) {
  const i = E.vista ? E.vista.escenas.findIndex((e) => e.id === id) : 0;
  return COLORES[(i < 0 ? 0 : i) % COLORES.length];
}
// Los clips de plantilla llevan el color principal de la marca.
const colorClip = (c) => (c.plantilla ? (E.vista?.marca?.colores?.[0] || COLORES[0]) : colorEscena(c.escena));
const idsPlantillas = () => (E.vista?.plantillas || []).map((p) => p.id);
const plantillaDe = (id) => E.vista?.plantillas.find((p) => p.id === id) || null;
const escenaDe = (id) => E.vista?.escenas.find((e) => e.id === id) || null;
const clipVista = (id) => E.vista?.clips.find((c) => c.id === id) || null;
const vozVista = (id) => E.vista?.voces.find((v) => v.id === id) || null;
const clipLocal = (id) => E.edicion?.clips.find((c) => c.id === id) || null;
const vozLocal = (id) => E.edicion?.voces.find((v) => v.id === id) || null;
const iniciosVista = () => Object.fromEntries((E.vista?.clips || []).map((c) => [c.id, c.inicio_en_video]));
const escenasIds = () => E.vista.escenas.map((e) => e.id);

// ---- Servidor ------------------------------------------------------------------

async function pedir(ruta, opciones = {}) {
  const r = await fetch(ruta, {
    ...opciones,
    headers: opciones.body ? { 'Content-Type': 'application/json' } : undefined,
    body: opciones.body ? JSON.stringify(opciones.body) : undefined,
  });
  let datos = null;
  try { datos = await r.json(); } catch { /* sin cuerpo */ }
  return { codigo: r.status, datos: datos || {} };
}

const recortar = (o, campos) => Object.fromEntries(campos.filter((k) => o[k] !== undefined && o[k] !== null).map((k) => [k, structuredClone(o[k])]));
const instantanea = () => JSON.stringify({ reemplazos: E.edicion.reemplazos || [], clips: E.edicion.clips, voces: E.edicion.voces });

function aplicarVista(vista, { registrar = false } = {}) {
  E.vista = vista;
  E.revision = vista.revision;
  E.edicion = {
    version: 2, revision: vista.revision,
    reemplazos: structuredClone(vista.reemplazos || []),
    clips: vista.clips.map((c) => recortar(c, CAMPOS_CLIP)),
    voces: vista.voces.map((v) => recortar(v, CAMPOS_VOZ)),
  };
  if (E.sel && !(E.sel.tipo === 'clip' ? clipLocal(E.sel.id) : vozLocal(E.sel.id))) E.sel = null;
  if (registrar) registrarHistorial();
  E.t = Math.min(E.t, vista.total_s || 0);
  motion.sincronizarMarca(vista.marca, () => { pintarLinea(); motor.refrescar(); });
  pintar();
  motor.refrescar();
}

async function cargar() {
  const { codigo, datos } = await pedir('/api/vista');
  if (codigo !== 200) { E.error = datos.error || `Error ${codigo}`; pintarEstado(); return; }
  E.error = '';
  E.trabajo = datos.trabajo;
  aplicarVista(datos.vista, { registrar: true });
}

// Historial: una instantánea por cambio, propio o de afuera.
function registrarHistorial() {
  const s = instantanea();
  if (E.historial[E.indice] === s) return;
  E.historial = E.historial.slice(0, E.indice + 1);
  E.historial.push(s);
  if (E.historial.length > MAX_HISTORIAL) E.historial.shift();
  E.indice = E.historial.length - 1;
  pintarHistorial();
}

function irAlHistorial(paso) {
  const destino = E.indice + paso;
  if (destino < 0 || destino >= E.historial.length) return;
  E.indice = destino;
  const s = JSON.parse(E.historial[destino]);
  E.edicion = { ...E.edicion, reemplazos: s.reemplazos, clips: s.clips, voces: s.voces };
  pintarHistorial();
  pintar();
  programarGuardado();
}

function programarGuardado() {
  E.pendiente = true;
  pintarEstado();
  clearTimeout(E.temporizador);
  E.temporizador = setTimeout(guardar, ESPERA_GUARDADO);
}

async function guardar() {
  if (E.guardando) return;
  E.guardando = true;
  E.pendiente = false;
  pintarEstado();
  const { codigo, datos } = await pedir('/api/edicion', { method: 'POST', body: { revision: E.revision, edicion: E.edicion } });
  E.guardando = false;
  if (codigo === 200) {
    E.error = '';
    E.revision = datos.revision;
    if (E.pendiente) { E.vista = datos.vista; guardar(); return; }
    aplicarVista(datos.vista);
  } else if (codigo === 409) {
    aviso('La edición cambió en otro lado (el asistente, el agente u otra ventana). Se cargó la versión nueva.', 'error');
    await cargar();
  } else {
    aviso(datos.error || `No se pudo guardar (error ${codigo}).`, 'error');
    await cargar();
  }
}

// Aplica un cambio con las operaciones compartidas. Si no cambia nada, no guarda.
function cambiar(fn) {
  const copia = structuredClone(E.edicion);
  let r;
  try { r = fn(copia); } catch (e) { aviso(e.message, 'error'); return false; }
  if (JSON.stringify(copia) === JSON.stringify(E.edicion)) return false;
  E.edicion = copia;
  registrarHistorial();
  if (r && r.nota) aviso(r.nota);
  pintar();
  programarGuardado();
  return true;
}

async function refrescarSinPisar(avisarCambio) {
  if (E.guardando || E.pendiente) return;
  const { codigo, datos } = await pedir('/api/vista');
  if (codigo !== 200 || E.guardando || E.pendiente) return;
  E.trabajo = datos.trabajo;
  const deAfuera = datos.vista.revision !== E.revision;
  if (avisarCambio && !deAfuera) return;
  aplicarVista(datos.vista, { registrar: deAfuera });
  if (avisarCambio && deAfuera && !E.asistente.en_curso) aviso('El montaje cambió desde afuera (el asistente, el agente u otra ventana).');
}

function escuchar() {
  const fuente = new EventSource('/api/eventos');
  fuente.addEventListener('cambio', async (ev) => {
    const d = JSON.parse(ev.data);
    if (d.tipo === 'trabajo') {
      const antes = E.trabajo;
      E.trabajo = d.trabajo;
      pintarExportar();
      if (antes && antes.en_curso && !d.trabajo.en_curso) {
        if (d.trabajo.ok) aviso('Video exportado en salida/tutorial.mp4.', 'ok', el('a', { href: '/media/salida/tutorial', target: '_blank', rel: 'noopener', text: 'Verlo' }));
        else aviso('No se pudo exportar: ' + (d.trabajo.texto || '').split('\n').slice(-2).join(' '), 'error');
        await refrescarSinPisar(false);
      }
    } else if (d.tipo === 'asistente') {
      if (d.paso) E.asistente.pasos.push(d.paso);
      E.asistente.en_curso = d.en_curso;
      pintarAsistente();
    } else if (d.tipo === 'voz') {
      if (!E.voz) return;
      if (!E.voz.regeneracion) E.voz.regeneracion = { en_curso: false, pasos: [] };
      if (d.paso) E.voz.regeneracion.pasos.push(d.paso);
      E.voz.regeneracion.en_curso = d.en_curso;
      if (d.paso && d.paso.estado === 'lista') {
        // El audio cambió: se olvidan su forma de onda, sus palabras y el audio cargado.
        E.ondas.delete(d.paso.escena);
        E.palabras.delete(d.paso.escena);
        motor.olvidarAudio(d.paso.escena);
        await refrescarSinPisar(false);
      }
      if (!d.en_curso) { E.voz = null; await cargarVoz(); }
      pintarDetalles();
    } else if (d.tipo === 'edicion' || d.tipo === 'render') {
      await refrescarSinPisar(d.tipo === 'edicion');
    } else if (d.tipo === 'marca') {
      await refrescarSinPisar(false);
    }
  });
}

// ---- Disposición local (para dibujar al instante, antes de que vuelva el servidor) ----

function disposicion() {
  const v = E.vista;
  let t = 0;
  const clips = E.edicion.clips.map((c) => {
    const cv = clipVista(c.id);
    if (c.plantilla) {
      // Su largo es su duración, o el que le dio el servidor si una voz lo alarga.
      const propia = c.duracion ?? motion.duracionBase(c.plantilla);
      const dur = cv && cv.duracion === propia && cv.plantilla === c.plantilla ? cv.fin_en_video - cv.inicio_en_video : propia;
      const f = { c, inicio: t, fin: t + dur, dur, vista: cv };
      t += dur;
      return f;
    }
    const toma = escenaDe(c.escena)?.toma_s || 1;
    let dur = cv ? cv.fin_en_video - cv.inicio_en_video : ((c.salida ?? toma) - (c.entrada || 0));
    // Un recorte recién hecho se ve al instante; el ajuste fino llega con el servidor.
    if (cv && (cv.toma.entrada !== (c.entrada || 0) || (c.salida ?? cv.toma.salida) !== cv.toma.salida)) {
      dur = Math.max(0.2, dur + ((c.salida ?? toma) - (c.entrada || 0)) - cv.toma.duracion);
    }
    const f = { c, inicio: t, fin: t + dur, dur, vista: cv };
    t += dur;
    return f;
  });
  const inicios = Object.fromEntries(clips.map((f) => [f.c.id, f.inicio]));
  const voces = E.edicion.voces.map((x) => {
    const vv = vozVista(x.id);
    const total = escenaDe(x.escena)?.voz_s || 0;
    const dur = Math.max(0, (x.salida ?? total) - (x.entrada || 0));
    const inicio = (x.clip ? (inicios[x.clip] ?? 0) : 0) + (x.en ?? 0.4);
    return { v: x, inicio, fin: inicio + dur, dur, vista: vv, sinAudio: vv ? !vv.tiene_audio : !total };
  });
  const total = Math.max(t, ...voces.filter((x) => !x.sinAudio).map((x) => x.fin), v ? v.total_s : 0);
  return { clips, voces, total: Math.max(total, 0.1), inicios };
}

// ---- Motor de vista previa -------------------------------------------------------

const motor = (() => {
  const capas = [$('video-a'), $('video-b')];
  const lienzoPlantilla = $('lienzo-plantilla');
  const asignado = [null, null];
  const audios = new Map();

  // Segundo de la toma y velocidad para el segundo u del clip (siguiendo el ajuste).
  function tomaLocal(f, u) {
    const vi = f.toma.entrada;
    const dv = f.toma.duracion;
    const ajustado = f.ajustado_s ?? dv;
    if (u >= ajustado - 1e-3) return { T: vi + Math.max(0, dv - 0.04), rate: 1, quieto: true };
    if (!f.plan) return { T: vi + u, rate: 1, quieto: false };
    let acum = 0;
    for (const tr of f.plan) {
      const largo = (tr.b - tr.a) * tr.k;
      if (u < acum + largo) return { T: vi + tr.a + (u - acum) / tr.k, rate: 1 / tr.k, quieto: false };
      acum += largo;
    }
    return { T: vi + dv - 0.04, rate: 1, quieto: true };
  }

  function preparar(i, f) {
    const v = capas[i];
    if (asignado[i] === f.id + '|' + f.escena) return;
    asignado[i] = f.id + '|' + f.escena;
    const src = `/media/toma/${encodeURIComponent(f.escena)}`;
    if (v.dataset.src !== src) { v.dataset.src = src; v.src = src; }
  }

  function sincronizar(v, T, rate, quieto, vivo) {
    if (!vivo || quieto) {
      if (!v.paused) v.pause();
      if (Math.abs(v.currentTime - T) > 0.02 && v.readyState >= 1) v.currentTime = T;
      return;
    }
    const r = acotar(rate, 0.0625, 16);
    if (Math.abs(v.playbackRate - r) > 0.001) v.playbackRate = r;
    if (v.paused) {
      if (v.readyState >= 1) v.currentTime = T;
      v.play().catch(() => {});
    } else if (Math.abs(v.currentTime - T) > 0.15) {
      v.currentTime = T;
    }
  }

  function clipEn(clips, t) {
    for (let i = 0; i < clips.length; i++) if (t < clips[i].fin_en_video) return i;
    return clips.length - 1;
  }

  // Bajo una plantilla la ventana sostiene un cuadro de la escena vecina, como
  // en el video exportado: el primero de la que sigue o el último de la anterior.
  function vecinaConToma(clips, i) {
    const sig = clips[i + 1] && !clips[i + 1].plantilla ? clips[i + 1] : null;
    if (sig) return { id: sig.id, escena: sig.escena, cuadro: sig.toma.entrada };
    const ant = clips[i - 1] && !clips[i - 1].plantilla ? clips[i - 1] : null;
    if (ant) return { id: ant.id, escena: ant.escena, cuadro: ant.toma.entrada + Math.max(0, ant.toma.duracion - 0.04) };
    return null;
  }

  // La plantilla del momento, a pantalla completa encima del escenario.
  function mostrarPlantilla(clips, i, u, funde, fundido) {
    const f = clips[i];
    const largo = (x) => x.fin_en_video - x.inicio_en_video;
    let alfa = 0;
    if (f.plantilla) {
      if (motion.dibujar(lienzoPlantilla, f, largo(f), u)) alfa = funde ? acotar(u / fundido, 0, 1) : 1;
    } else if (funde && clips[i - 1].plantilla) {
      const p = clips[i - 1];
      if (motion.dibujar(lienzoPlantilla, p, largo(p), largo(p))) alfa = 1 - acotar(u / fundido, 0, 1);
    }
    lienzoPlantilla.hidden = alfa <= 0 || E.modo !== 'montaje';
    lienzoPlantilla.style.setProperty('opacity', String(alfa));
  }

  function mostrar(t) {
    const v = E.vista;
    if (!v || !v.clips.length) return;
    const vivo = E.reproduciendo && E.modo === 'montaje';
    const clips = v.clips;
    const i = clipEn(clips, t);
    const f = clips[i];
    const capa = i % 2;
    const otra = 1 - capa;
    const u = t - f.inicio_en_video;
    const fundido = v.escenario.fundido_s || 0.4;
    const funde = i > 0 && f.transicion === 'fundido' && u < fundido && v.escenario.activo;
    mostrarPlantilla(clips, i, u, funde, fundido);

    const g = f.plantilla ? vecinaConToma(clips, i) : f;
    if (g) {
      preparar(capa, g);
      if (f.plantilla) sincronizar(capas[capa], g.cuadro, 1, true, false);
      else {
        const { T, rate, quieto } = tomaLocal(f, u);
        sincronizar(capas[capa], T, rate, quieto, vivo);
      }
    }
    capas[capa].style.setProperty('z-index', '2');
    capas[otra].style.setProperty('z-index', '1');
    if (!f.plantilla && funde && !clips[i - 1].plantilla) {
      const p = clips[i - 1];
      preparar(otra, p);
      sincronizar(capas[otra], p.toma.entrada + Math.max(0, p.toma.duracion - 0.04), 1, true, false);
      capas[otra].style.setProperty('opacity', '1');
      capas[capa].style.setProperty('opacity', String(acotar(u / fundido, 0, 1)));
    } else {
      capas[capa].style.setProperty('opacity', g ? '1' : '0');
      const sig = clips[i + 1];
      if (sig && !sig.plantilla) {
        preparar(otra, sig);
        const ts = tomaLocal(sig, 0);
        sincronizar(capas[otra], ts.T, 1, true, false);
      }
      capas[otra].style.setProperty('opacity', '0');
    }

    // Voces: cada una suena en su tramo.
    const vigentes = new Set();
    for (const x of v.voces) {
      if (!x.tiene_audio) continue;
      vigentes.add(x.id);
      let a = audios.get(x.id);
      if (!a) {
        a = new Audio(`/media/voz/${encodeURIComponent(x.escena)}`);
        a.preload = 'auto';
        audios.set(x.id, a);
      }
      const activa = t >= x.inicio_en_video && t < x.fin_en_video;
      if (activa && vivo) {
        const deseado = x.tramo.entrada + (t - x.inicio_en_video);
        if (a.paused) { a.currentTime = deseado; a.play().catch(() => {}); }
        else if (Math.abs(a.currentTime - deseado) > 0.1) a.currentTime = deseado;
      } else if (!a.paused) a.pause();
    }
    for (const [id, a] of audios) if (!vigentes.has(id)) { a.pause(); audios.delete(id); }

    // Subtítulo del momento.
    const s = v.subtitulos.find((x) => t >= x.ini && t < x.fin);
    const caja = $('subtitulo');
    caja.hidden = !s || E.modo !== 'montaje';
    if (s) caja.textContent = s.texto;
  }

  function cuadro() {
    if (E.reproduciendo) {
      const ahora = performance.now();
      E.t += (ahora - E.ultimo) / 1000;
      E.ultimo = ahora;
      const total = E.vista ? E.vista.total_s : 0;
      if (E.t >= total) { E.t = total; detener(); }
      mostrar(E.t);
      moverAguja(true);
    }
    requestAnimationFrame(cuadro);
  }
  requestAnimationFrame(cuadro);

  function reproducir() {
    if (!E.vista) return;
    if (E.modo !== 'montaje') ponerModo('montaje');
    if (E.t >= E.vista.total_s - 0.01) E.t = 0;
    E.reproduciendo = true;
    E.ultimo = performance.now();
    mostrar(E.t);
    pintarTransporte();
  }
  function detener() {
    E.reproduciendo = false;
    for (const c of capas) c.pause();
    for (const a of audios.values()) a.pause();
    pintarTransporte();
  }
  return {
    reproducir, detener,
    alternar() { if (E.reproduciendo) detener(); else reproducir(); },
    pausar() { if (E.reproduciendo) detener(); },
    ir(t) { E.t = acotar(t, 0, E.vista ? E.vista.total_s : 0); mostrar(E.t); moverAguja(false); },
    refrescar() { asignado[0] = asignado[1] = null; mostrar(E.t); moverAguja(false); },
    olvidarAudio(escena) {
      for (const x of E.vista ? E.vista.voces : []) if (x.escena === escena && audios.has(x.id)) { audios.get(x.id).pause(); audios.delete(x.id); }
    },
    tomaLocal,
  };
})();

// ---- Pintar ------------------------------------------------------------------------

function pintar() {
  if (!E.vista) return;
  $('titulo-proyecto').textContent = E.vista.titulo || E.vista.proyecto;
  $('ventana-url').textContent = E.vista.escenario.barra || '';
  $('escenario').classList.toggle('crudo', !E.vista.escenario.activo);
  // Volver a dibujar no tiene que sacar a la persona del campo en que estaba.
  const activo = document.activeElement;
  const zona = activo && activo.closest ? activo.closest('#panel-detalles') : null;
  const campos = (z) => [...z.querySelectorAll('input, select, textarea, button')];
  const indice = zona ? campos(zona).indexOf(activo) : -1;
  const mismo = E.panelMostrado === claveSeleccion();
  pintarEstado();
  pintarHistorial();
  pintarEscenas();
  pintarDetalles();
  pintarLinea();
  pintarTransporte();
  pintarExportar();
  if (zona && indice >= 0 && mismo) campos(zona)[indice]?.focus();
}

function pintarEstado() {
  const n = $('estado-guardado');
  n.classList.toggle('error', !!E.error);
  if (E.error) n.textContent = E.error;
  else if (E.guardando) n.textContent = 'Guardando…';
  else if (E.pendiente) n.textContent = 'Cambios sin guardar…';
  else n.textContent = 'Guardado';
}

function pintarHistorial() {
  $('deshacer').disabled = E.indice <= 0;
  $('rehacer').disabled = E.indice >= E.historial.length - 1;
}

function pintarExportar() {
  const t = E.trabajo;
  const enCurso = !!(t && t.en_curso);
  const b = $('exportar');
  b.disabled = enCurso;
  ponerIcono(b, 'exportar', enCurso ? 'Exportando…' : 'Exportar video');
}

function pintarIconoReproducir() {
  const andando = E.modo === 'toma' ? !$('video-toma').paused : E.reproduciendo;
  ponerIcono($('reproducir'), andando ? 'pausa' : 'reproducir');
  $('reproducir').setAttribute('aria-label', andando ? 'Pausar' : 'Reproducir');
  $('reproducir').title = andando ? 'Pausar (Espacio)' : 'Reproducir (Espacio)';
}

function pintarTransporte() {
  pintarIconoReproducir();
  if (E.modo === 'toma') actualizarToma();
  else {
    $('tiempo-actual').textContent = reloj(E.t);
    $('tiempo-total').textContent = reloj(E.vista ? E.vista.total_s : 0);
  }
  $('modo-montaje').setAttribute('aria-selected', String(E.modo === 'montaje'));
  $('modo-toma').setAttribute('aria-selected', String(E.modo === 'toma'));
}

function pintarEscenas() {
  for (const id of ['lista-escenas', 'lista-escenas-panel']) pintarListaEscenas($(id));
  for (const id of ['lista-plantillas', 'lista-plantillas-panel']) pintarListaPlantillas($(id));
}

// Plantillas de motion: se arrastran a la pista de video o se agregan al final.
function pintarListaPlantillas(lista) {
  lista.replaceChildren();
  const color = E.vista.marca?.colores?.[0] || COLORES[0];
  for (const p of E.vista.plantillas || []) {
    lista.append(el('li', {
      class: 'escena plantilla', draggable: 'true', title: p.descripcion,
      ondragstart: (ev) => { ev.dataTransfer.setData('text/plantilla', p.id); ev.dataTransfer.effectAllowed = 'copy'; },
    },
    el('span', { class: 'punto', style: { background: color } }),
    el('span', { class: 'datos' },
      el('span', { class: 'id', text: p.nombre }),
      el('span', { class: 'medidas', text: `${p.duracion.toFixed(1)} s · ${p.campos.map((c) => c.etiqueta.toLowerCase()).slice(0, 2).join(', ')}` })),
    el('span', { class: 'acciones' },
      el('button', {
        class: 'icono-boton', type: 'button', title: 'Agregar al final del video', 'aria-label': `Agregar la plantilla ${p.nombre} al video`,
        onclick: () => agregarPlantillaEn(p.id, E.edicion.clips.length),
      }, icono('mas')))));
  }
}

// Agrega una plantilla con textos de ejemplo que la persona cambia después.
function agregarPlantillaEn(id, indice) {
  const p = plantillaDe(id);
  if (!p) return;
  const textos = {};
  for (const c of p.campos) if (c.obligatorio) textos[c.clave] = c.clave === 'titulo' ? (E.vista.titulo || 'Título').slice(0, c.max) : c.etiqueta.slice(0, c.max);
  cambiar((ed) => { E.sel = { tipo: 'clip', id: agregarPlantilla(ed, idsPlantillas(), id, { indice, textos }) }; });
  ponerPestana('detalles');
}

function horaDeEscena(id) {
  const c = E.vista.clips.find((x) => x.escena === id);
  const v = E.vista.voces.find((x) => x.escena === id && x.tiene_audio);
  const t = c ? c.inicio_en_video : (v ? v.inicio_en_video : null);
  return t == null ? '—' : reloj(t);
}

function pintarListaEscenas(lista) {
  lista.replaceChildren();
  const usadas = new Set([...E.edicion.clips.map((c) => c.escena), ...E.edicion.voces.map((v) => v.escena)]);
  for (const e of E.vista.escenas) {
    const sinUsar = !usadas.has(e.id);
    lista.append(el('li', {
      class: `escena${sinUsar ? ' anulada' : ''}`, draggable: 'true', title: e.narracion,
      ondragstart: (ev) => { ev.dataTransfer.setData('text/escena', e.id); ev.dataTransfer.effectAllowed = 'copy'; },
    },
    el('span', { class: 'punto', style: { background: colorEscena(e.id) } }),
    el('span', { class: 'datos' },
      el('span', { class: 'salida' }, el('span', { class: 'hora', title: 'Sale en el video', text: horaDeEscena(e.id) }), el('span', { class: 'id', text: e.id })),
      el('span', { class: 'medidas', text: `Toma ${e.toma_s == null ? '—' : e.toma_s.toFixed(2) + ' s'}` }),
      el('span', { class: 'medidas', text: `Voz ${e.voz_s == null ? 'sin generar' : e.voz_s.toFixed(2) + ' s'}` }),
      sinUsar ? el('span', { class: 'sin-usar', text: 'Sin usar' }) : null),
    el('span', { class: 'acciones' },
      el('button', {
        class: 'icono-boton', type: 'button', title: 'Agregar al final del video, con su voz', 'aria-label': `Agregar ${e.id} al video`, disabled: e.toma_s == null,
        onclick: () => cambiar((ed) => { E.sel = { tipo: 'clip', id: agregarClip(ed, escenasIds(), e.id, { conVoz: e.voz_s != null && e.narracion.trim() !== '' }) }; }),
      }, icono('video')),
      el('button', {
        class: 'icono-boton', type: 'button', title: 'Poner su voz en la aguja, libre', 'aria-label': `Poner la voz de ${e.id} en la aguja`, disabled: e.voz_s == null,
        onclick: () => cambiar((ed) => { E.sel = { tipo: 'voz', id: agregarVoz(ed, escenasIds(), e.id, { en: redondear(E.t) }) }; }),
      }, icono('voz')))));
  }
}

// ---- Panel de detalles ------------------------------------------------------------

const fila = (etiqueta, ...cosas) => el('div', { class: 'fila' }, el('span', { class: 'etiqueta', text: etiqueta }), el('div', { class: 'junto' }, ...cosas));
const seccion = (titulo, ...cosas) => el('div', { class: 'seccion' }, titulo ? el('h2', { class: 'rotulo', text: titulo }) : null, ...cosas);
function campoNumero(valor, alCambiar, props = {}) {
  return el('input', {
    type: 'number', step: '0.05', min: '0', value: valor == null ? '' : String(valor), ...props,
    onchange: (e) => alCambiar(num(e.target.value)),
  });
}
function interruptor(valor, alCambiar, etiqueta) {
  return el('input', { type: 'checkbox', class: 'interruptor', role: 'switch', checked: valor, 'aria-label': etiqueta, onchange: (e) => alCambiar(e.target.checked) });
}
function segmentado(opciones, actual, alCambiar, deshabilitado) {
  return el('div', { class: 'segmentado', role: 'group' }, opciones.map(([valor, texto]) => el('button', {
    type: 'button', 'aria-pressed': String(actual === valor), disabled: deshabilitado, text: texto,
    onclick: () => alCambiar(valor),
  })));
}
const avisoFila = (texto) => el('div', { class: 'aviso-linea' }, icono('aviso'), el('span', { text: texto }));

const claveSeleccion = () => (E.sel ? `${E.sel.tipo}:${E.sel.id}` : 'proyecto');

function pintarDetalles() {
  E.panelMostrado = claveSeleccion();
  const caja = $('panel-detalles');
  caja.replaceChildren();
  let partes;
  if (E.sel?.tipo === 'clip' && clipLocal(E.sel.id)) partes = detallesClip(clipLocal(E.sel.id));
  else if (E.sel?.tipo === 'voz' && vozLocal(E.sel.id)) partes = detallesVoz(vozLocal(E.sel.id));
  else partes = detallesProyecto();
  caja.append(...partes.filter(Boolean));
}

function detallesProyecto() {
  const v = E.vista;
  const r = v.render.final;
  const lista = E.edicion.reemplazos || [];
  const guardarLista = (nueva) => cambiar((ed) => fijarReemplazos(ed, nueva.filter(([de]) => de.trim())));
  const nuevoDe = el('input', { placeholder: 'bakend', 'aria-label': 'Cómo se dice' });
  const nuevoA = el('input', { placeholder: 'backend', 'aria-label': 'Cómo se escribe' });
  return [
    seccion(null,
      el('div', { class: 'titulo-item' }, el('div', {}, el('h3', { text: v.titulo || 'Montaje' }), el('div', { class: 'sub num', text: `${reloj(v.total_s)} · ${E.edicion.clips.length} clips · ${E.edicion.voces.length} voces` })))),
    v.avisos.length ? seccion('Avisos', ...v.avisos.map(avisoFila)) : null,
    seccionComoSuena(null),
    seccionMarca(),
    seccion('Video exportado',
      r.existe
        ? el('p', { class: 'vacio' }, r.al_dia ? 'Al día con el montaje. ' : 'Hay cambios después de esta exportación: vuelva a exportar para incluirlos. ',
          el('a', { href: '/media/salida/tutorial', target: '_blank', rel: 'noopener', text: 'Ver salida/tutorial.mp4' }))
        : el('p', { class: 'vacio', text: 'Todavía no se exportó. Lo que ve en la vista previa es lo que va a salir.' })),
    seccion('Reemplazos en los subtítulos',
      el('p', { class: 'ayuda', text: 'Cómo se dice en la voz y cómo se escribe en pantalla.' }),
      ...lista.map(([de, a], i) => el('div', { class: 'reemplazo' },
        el('input', { value: de, 'aria-label': 'Cómo se dice', onchange: (e) => guardarLista(lista.map((p, j) => (j === i ? [e.target.value, p[1]] : p))) }),
        el('input', { value: a, 'aria-label': 'Cómo se escribe', onchange: (e) => guardarLista(lista.map((p, j) => (j === i ? [p[0], e.target.value] : p))) }),
        el('button', { class: 'icono-boton chico', type: 'button', title: 'Quitar', 'aria-label': 'Quitar reemplazo', onclick: () => guardarLista(lista.filter((_, j) => j !== i)) }, icono('basura')))),
      el('div', { class: 'reemplazo' }, nuevoDe, nuevoA,
        el('button', { class: 'icono-boton chico', type: 'button', title: 'Agregar', 'aria-label': 'Agregar reemplazo', onclick: () => { if (nuevoDe.value.trim()) guardarLista([...lista, [nuevoDe.value.trim(), nuevoA.value]]); } }, icono('mas')))),
    seccion('Atajos', el('p', { class: 'ayuda', text: 'Espacio reproduce · S parte en la aguja · Supr quita · Ctrl+Z deshace · Ctrl+Shift+Z rehace · ← → un cuadro (Shift: un segundo) · + − zoom' })),
  ];
}

function detallesClip(c) {
  if (c.plantilla) return detallesPlantilla(c);
  const cv = clipVista(c.id);
  const esc = escenaDe(c.escena);
  const indice = E.edicion.clips.indexOf(c);
  const vinculadas = E.edicion.voces.filter((x) => x.clip === c.id);
  const cambio = (k) => (valor) => cambiar((ed) => actualizarClip(ed, c.id, { [k]: valor }));
  return [
    seccion(null,
      el('div', { class: 'titulo-item' },
        el('span', { class: 'chip', style: { background: colorEscena(c.escena) } }),
        el('div', {}, el('h3', { text: c.id }), el('div', { class: 'sub num', text: `Clip de video · escena ${c.escena}${cv ? ` · ${reloj(cv.inicio_en_video)} a ${reloj(cv.fin_en_video)}` : ''}` }))),
      cv && cv.congelado_s >= 1 ? avisoFila(`El último cuadro se congela ${cv.congelado_s.toFixed(1)} s: la voz dura más que la toma.`) : null,
      cv && cv.aceleracion ? avisoFila(`Para encajar en la voz la toma va ×${cv.aceleracion.toFixed(2)}.`) : null),
    seccion('Toma',
      fila('Desde', campoNumero(c.entrada || 0, (v) => cambio('entrada')(v ?? 0)), el('span', { class: 'sufijo', text: 's de la toma' })),
      fila('Hasta', campoNumero(c.salida ?? null, cambio('salida'), { placeholder: esc?.toma_s?.toFixed(2) || '' }), el('span', { class: 'sufijo', text: 'vacío = final' })),
      el('p', { class: 'ayuda', text: 'También puede arrastrar los bordes del clip, o marcar en «Toma del clip» mientras mira el video.' })),
    seccion('Montaje',
      fila('Entra con', segmentado([['fundido', 'Fundido'], ['corte', 'Corte']], c.transicion || 'fundido', cambio('transicion'), indice === 0)),
      fila('Ajustar a la voz', interruptor(c.ajuste !== false, cambio('ajuste'), 'Ajustar la toma a su voz')),
      fila('Pausa final', campoNumero(c.pausa_final ?? 0.8, (v) => cambio('pausa_final')(v ?? 0.8), { max: '10' }), el('span', { class: 'sufijo', text: 's' })),
      el('p', { class: 'ayuda', text: 'Ajustar acorta o alarga las pausas de la toma para que dure lo que sus voces vinculadas, más la pausa final.' })),
    seccion('Voces vinculadas',
      vinculadas.length
        ? el('div', { class: 'ligas' }, vinculadas.map((x) => el('button', { class: 'liga', type: 'button', onclick: () => elegir({ tipo: 'voz', id: x.id }) },
          icono('voz'), el('span', { text: x.id }), el('span', { class: 'num', text: `+${(x.en ?? 0.4).toFixed(2)} s` }))))
        : el('p', { class: 'vacio', text: 'Ninguna: la toma dura lo que dura.' }),
      esc?.voz_s != null && !vinculadas.length
        ? el('div', { class: 'botones' }, el('button', { class: 'boton', type: 'button', onclick: () => cambiar((ed) => { agregarVoz(ed, escenasIds(), c.escena, { clip: c.id }); }) }, icono('voz'), 'Ponerle su voz'))
        : null),
    seccion('Acciones',
      el('div', { class: 'botones' },
        el('button', { class: 'boton', type: 'button', onclick: partirEnAguja }, icono('tijera'), 'Partir en la aguja'),
        el('button', { class: 'boton', type: 'button', onclick: () => cambiar((ed) => { E.sel = { tipo: 'clip', id: duplicarClip(ed, c.id) }; }) }, 'Duplicar'),
        el('button', { class: 'boton', type: 'button', disabled: E.edicion.clips.length === 1, onclick: () => cambiar((ed) => { quitarClip(ed, c.id); E.sel = null; }) }, icono('basura'), 'Quitar'),
        vinculadas.length ? el('button', { class: 'boton', type: 'button', disabled: E.edicion.clips.length === 1, onclick: () => cambiar((ed) => { quitarClip(ed, c.id, { dejarVoces: true, inicios: iniciosVista() }); E.sel = null; }) }, 'Quitar y dejar sus voces') : null)),
  ];
}

function detallesPlantilla(c) {
  const cv = clipVista(c.id);
  const p = plantillaDe(c.plantilla);
  const indice = E.edicion.clips.indexOf(c);
  const vinculadas = E.edicion.voces.filter((x) => x.clip === c.id);
  const cambio = (cambios) => cambiar((ed) => actualizarPlantilla(ed, c.id, cambios, { plantillas: idsPlantillas(), campos: motion.camposDe(cambios.plantilla ?? c.plantilla) }));
  const duracion = c.duracion ?? motion.duracionBase(c.plantilla);
  const alargada = cv && cv.fin_en_video - cv.inicio_en_video > duracion + 0.01;
  return [
    seccion(null,
      el('div', { class: 'titulo-item' },
        el('span', { class: 'chip', style: { background: colorClip(c) } }),
        el('div', {}, el('h3', { text: c.id }), el('div', { class: 'sub num', text: `Plantilla · ${p ? p.nombre : c.plantilla}${cv ? ` · ${reloj(cv.inicio_en_video)} a ${reloj(cv.fin_en_video)}` : ''}` }))),
      p ? el('p', { class: 'ayuda', text: p.descripcion }) : null,
      alargada ? avisoFila(`Su voz vinculada la alarga a ${(cv.fin_en_video - cv.inicio_en_video).toFixed(1)} s; el final sigue en movimiento.`) : null),
    seccion('Plantilla',
      fila('Tipo', el('select', {
        'aria-label': 'Plantilla',
        onchange: (e) => cambio({ plantilla: e.target.value, duracion: null }),
      }, (E.vista.plantillas || []).map((x) => el('option', { value: x.id, selected: x.id === c.plantilla, text: x.nombre })))),
      fila('Duración', campoNumero(duracion, (v) => cambio({ duracion: v == null ? null : acotar(v, motion.duracionMinima(c.plantilla), motion.DURACION_MAXIMA) }),
        { min: String(motion.duracionMinima(c.plantilla)), max: String(motion.DURACION_MAXIMA), step: '0.1' }), el('span', { class: 'sufijo', text: 's' })),
      el('p', { class: 'ayuda', text: 'También puede arrastrar su borde derecho en la línea de tiempo.' })),
    p ? seccion('Textos', ...p.campos.map((campo) => fila(campo.etiqueta + (campo.obligatorio ? ' *' : ''),
      el('input', {
        value: c.textos?.[campo.clave] ?? '', maxlength: String(campo.max), placeholder: campo.por_defecto || '',
        'aria-label': campo.etiqueta, class: 'campo-texto',
        onchange: (e) => cambio({ textos: { [campo.clave]: e.target.value.replace(/[\u0000-\u001f\u007f]/g, ' ') } }),
      })))) : null,
    seccion('Montaje',
      fila('Entra con', segmentado([['fundido', 'Fundido'], ['corte', 'Corte']], c.transicion || 'fundido', (v) => cambiar((ed) => actualizarClip(ed, c.id, { transicion: v })), indice === 0)),
      vinculadas.length
        ? el('div', { class: 'ligas' }, vinculadas.map((x) => el('button', { class: 'liga', type: 'button', onclick: () => elegir({ tipo: 'voz', id: x.id }) },
          icono('voz'), el('span', { text: x.id }), el('span', { class: 'num', text: `+${(x.en ?? 0.4).toFixed(2)} s` }))))
        : el('p', { class: 'ayuda', text: 'Puede poner una voz encima: arrastre una escena a la pista de voz.' })),
    seccion('Acciones',
      el('div', { class: 'botones' },
        el('button', { class: 'boton', type: 'button', onclick: () => cambiar((ed) => { E.sel = { tipo: 'clip', id: duplicarClip(ed, c.id) }; }) }, 'Duplicar'),
        el('button', { class: 'boton', type: 'button', disabled: E.edicion.clips.length === 1, onclick: () => cambiar((ed) => { quitarClip(ed, c.id); E.sel = null; }) }, icono('basura'), 'Quitar'))),
  ];
}

// La marca del proyecto (marca.json): con ella se dibujan las plantillas.
function seccionMarca() {
  const m = E.vista.marca;
  if (!m) return null;
  const guardarMarca = async (cambios) => {
    const { codigo, datos } = await pedir('/api/marca', { method: 'POST', body: { cambios } });
    if (codigo !== 200) { aviso(datos.error || `No se pudo guardar la marca (error ${codigo}).`, 'error'); pintarDetalles(); return; }
    aplicarVista(datos.vista);
  };
  const colores = [...m.colores];
  return seccion('Marca de las plantillas',
    m.errores.length ? m.errores.map(avisoFila) : null,
    fila('Nombre', el('input', { class: 'campo-texto', value: m.nombre || '', maxlength: '40', 'aria-label': 'Nombre de la marca', onchange: (e) => guardarMarca({ nombre: e.target.value.trim() || null }) })),
    fila('Colores',
      ...colores.map((c, i) => el('input', {
        type: 'color', value: c.toLowerCase(), class: 'muestra', 'aria-label': `Color ${i + 1}`, title: i === 0 ? 'Principal' : `Color ${i + 1}`,
        onchange: (e) => guardarMarca({ colores: colores.map((x, j) => (j === i ? e.target.value.toUpperCase() : x)) }),
      })),
      colores.length < 8 ? el('button', { class: 'icono-boton chico', type: 'button', title: 'Agregar un color', 'aria-label': 'Agregar un color', onclick: () => guardarMarca({ colores: [...colores, colores[colores.length - 1]] }) }, icono('mas')) : null,
      colores.length > 2 ? el('button', { class: 'icono-boton chico', type: 'button', title: 'Quitar el último color', 'aria-label': 'Quitar el último color', onclick: () => guardarMarca({ colores: colores.slice(0, -1) }) }, icono('menos')) : null),
    fila('Fondos',
      el('input', { type: 'color', value: m.oscuro.toLowerCase(), class: 'muestra', 'aria-label': 'Fondo oscuro', title: 'Fondo oscuro', onchange: (e) => guardarMarca({ oscuro: e.target.value.toUpperCase() }) }),
      el('input', { type: 'color', value: m.claro.toLowerCase(), class: 'muestra', 'aria-label': 'Fondo claro', title: 'Fondo claro', onchange: (e) => guardarMarca({ claro: e.target.value.toUpperCase() }) })),
    fila('Logo', el('input', { class: 'campo-texto', value: m.logo || '', placeholder: 'marca/logo.svg', 'aria-label': 'Logo, ruta dentro del proyecto', onchange: (e) => guardarMarca({ logo: e.target.value.trim() || null }) })),
    fila('Fuente', el('input', { class: 'campo-texto', value: m.fuente || '', placeholder: 'marca/fuente.woff2', 'aria-label': 'Fuente, ruta dentro del proyecto', onchange: (e) => guardarMarca({ fuente: e.target.value.trim() || null }) })),
    el('p', { class: 'ayuda', text: 'El logo (SVG, PNG, JPG o WebP) y la fuente (TTF, OTF, WOFF o WOFF2) van dentro de la carpeta del proyecto. Use una fuente con licencia para video.' }));
}

function detallesVoz(x) {
  const vv = vozVista(x.id);
  const esc = escenaDe(x.escena);
  const cambio = (cambios, extra) => cambiar((ed) => actualizarVoz(ed, x.id, cambios, extra));
  const subs = (E.vista.subtitulos || []).filter((s) => s.voz === x.id);
  const aMano = x.subtitulos;
  const total = esc?.voz_s || 0;
  const guardarSubs = (lista) => cambio({ subtitulos: lista });
  const otroClip = () => {
    // Al vincular, al clip donde suena ahora; si no cae en ninguno, al primero.
    const t = vv ? vv.inicio_en_video : 0;
    const f = E.vista.clips.find((c) => t >= c.inicio_en_video && t < c.fin_en_video) || E.vista.clips[0];
    return f.id;
  };
  return [
    seccion(null,
      el('div', { class: 'cabecera-item' },
        el('div', { class: 'titulo-item' },
          el('span', { class: 'chip', style: { background: colorEscena(x.escena) } }),
          el('div', {}, el('h3', { text: x.id }), el('div', { class: 'sub', text: `Voz de la escena ${x.escena}` }))),
        vv ? el('span', { class: 'cuando', text: `${reloj(vv.inicio_en_video)} → ${reloj(vv.fin_en_video)}` }) : null),
      vv && !vv.tiene_audio ? avisoFila('Esta escena todavía no tiene voz: genérela en «Cómo suena».') : null),
    seccion('Texto', transcripcion(x)),
    seccion('Tramo del audio',
      el('div', { class: 'tramo' },
        campoNumero(x.entrada || 0, (v) => cambio({ entrada: v ?? 0 }), { 'aria-label': 'Desde, en segundos del audio' }),
        el('span', { class: 'a', text: 'a' }),
        campoNumero(x.salida ?? null, (v) => cambio({ salida: v }), { placeholder: total ? total.toFixed(2) : '', 'aria-label': 'Hasta, en segundos del audio; vacío es hasta el final' }),
        el('span', { class: 'unidad', text: 's' }))),
    seccion('Dónde suena',
      fila('Posición', segmentado([['vinculada', 'Con un clip'], ['libre', 'Libre']], x.clip ? 'vinculada' : 'libre',
        (v) => cambio({ clip: v === 'libre' ? null : otroClip() }, { inicios: iniciosVista() }))),
      x.clip ? fila('Clip', el('select', { 'aria-label': 'Clip al que va unida', onchange: (e) => cambio({ clip: e.target.value }, { inicios: iniciosVista() }) },
        E.edicion.clips.map((c) => el('option', { value: c.id, selected: x.clip === c.id, text: c.id })))) : null,
      fila('Empieza', campoNumero(x.en ?? 0.4, (v) => cambio({ en: v ?? 0 }), { 'aria-label': 'Empieza en' }), el('span', { class: 'sufijo', text: x.clip ? 's desde el clip' : 's del video' })),
      el('p', { class: 'ayuda', text: x.clip ? 'Se mueve con su clip, y el clip ajusta sus pausas para durar lo que ella.' : 'Se queda en su segundo aunque los clips cambien.' })),
    seccionComoSuena(x.escena),
    seccion('Subtítulos',
      fila('A mano', interruptor(!!aMano, (si) => guardarSubs(si ? (subs.length ? subs.map((s) => ({ ini: redondear(s.ini - (vv?.inicio_en_video || 0)), fin: redondear(s.fin - (vv?.inicio_en_video || 0)), texto: s.texto })) : [{ ini: 0, fin: 2, texto: '' }]) : null), 'Escribir los subtítulos a mano'), el('span', { class: 'sufijo', text: aMano ? 's desde el inicio de la voz' : 'salen de la voz' })),
      aMano
        ? el('div', { class: 'lista-sub' },
          ...aMano.map((s, i) => {
            const uno = (campo, valor) => guardarSubs(aMano.map((y, j) => (j === i ? { ...y, [campo]: valor } : y)));
            return el('div', { class: 'sub-fila' },
              campoNumero(s.ini, (v) => uno('ini', v ?? 0), { 'aria-label': 'Desde' }),
              campoNumero(s.fin, (v) => uno('fin', v ?? s.ini + 1), { 'aria-label': 'Hasta' }),
              el('textarea', { rows: '1', 'aria-label': 'Texto', onchange: (e) => uno('texto', e.target.value) }, s.texto),
              el('button', { class: 'icono-boton chico', type: 'button', title: 'Quitar', 'aria-label': 'Quitar subtítulo', onclick: () => guardarSubs(aMano.filter((_, j) => j !== i)) }, icono('basura')));
          }),
          el('div', { class: 'botones' }, el('button', { class: 'boton', type: 'button', onclick: () => { const u = aMano[aMano.length - 1]; guardarSubs([...aMano, { ini: u ? u.fin : 0, fin: (u ? u.fin : 0) + 2, texto: '' }]); } }, icono('mas'), 'Agregar')))
        : el('div', { class: 'lista-sub' }, subs.length ? subs.map((s) => el('div', { class: 'sub-leida' }, el('span', { class: 'num', text: reloj(s.ini) }), s.texto)) : el('p', { class: 'vacio', text: 'Sin subtítulos.' }))),
    seccion(null,
      el('div', { class: 'botones' },
        el('button', { class: 'boton', type: 'button', onclick: partirEnAguja }, icono('tijera'), 'Partir en la aguja'),
        el('button', { class: 'boton', type: 'button', onclick: () => cambiar((ed) => { quitarVoz(ed, x.id); E.sel = null; }) }, icono('basura'), 'Quitar voz'))),
  ];
}

// El texto de la voz como un guion corrido: lo que suena en blanco, lo recortado
// tachado, con una marca donde empieza y donde termina el tramo. Tocar una
// palabra pone el cursor de corte antes de ella.
function transcripcion(x) {
  const caja = el('div', {});
  const lista = E.palabras.get(x.escena);
  if (lista === undefined) { cargarPalabras(x.escena); caja.append(el('p', { class: 'ayuda', text: 'Cargando el texto…' })); return caja; }
  if (!lista || !lista.length) { caja.append(el('p', { class: 'vacio', text: 'Esta voz no tiene tiempos por palabra.' })); return caja; }
  const desde = x.entrada || 0;
  const hasta = x.salida ?? Infinity;
  const pv = E.puntoVoz && E.puntoVoz.voz === x.id ? E.puntoVoz : null;
  const texto = el('p', { class: 'transcripcion' });
  let antes = false;
  lista.forEach((p, i) => {
    const t = i === 0 ? p.ini : redondear((lista[i - 1].fin + p.ini) / 2);
    const medio = (p.ini + p.fin) / 2;
    const dentro = medio >= desde && medio < hasta;
    if (dentro !== antes) texto.append(el('span', { class: 'tope', 'aria-hidden': 'true' }));
    const elegida = pv && pv.t === t;
    if (elegida) texto.append(el('span', { class: 'cursor-voz', 'aria-hidden': 'true' }));
    texto.append(el('button', {
      class: `palabra${dentro ? '' : ' fuera'}${elegida ? ' elegida' : ''}`, type: 'button',
      title: `${p.ini.toFixed(2)} s`, 'aria-label': `${p.texto}, ${p.ini.toFixed(2)} segundos${dentro ? '' : ', fuera del tramo'}`, text: p.texto,
      onclick: () => { E.puntoVoz = elegida ? null : { voz: x.id, t, palabra: p.texto }; pintarDetalles(); },
    }), ' ');
    antes = dentro;
  });
  if (antes) texto.append(el('span', { class: 'tope', 'aria-hidden': 'true' }));
  caja.append(texto);
  if (pv) {
    caja.append(el('div', { class: 'acciones-voz' },
      el('span', { class: 'donde', text: `Corte antes de «${pv.palabra}» · ${pv.t.toFixed(2)} s del audio` }),
      el('button', { class: 'boton', type: 'button', onclick: () => { E.puntoVoz = null; cambiar((ed) => actualizarVoz(ed, x.id, { entrada: pv.t, en: redondear(Math.max(0, (x.en ?? 0.4) + pv.t - desde)) })); } }, 'Empieza aquí'),
      el('button', { class: 'boton', type: 'button', onclick: () => { E.puntoVoz = null; cambiar((ed) => actualizarVoz(ed, x.id, { salida: pv.t })); } }, 'Termina aquí'),
      el('button', { class: 'boton', type: 'button', onclick: () => { E.puntoVoz = null; cambiar((ed) => { const r = partirVoz(ed, x.id, pv.t); E.sel = { tipo: 'voz', id: r.id }; return r; }); } }, icono('tijera'), 'Partir'),
      el('button', { class: 'icono-boton', type: 'button', title: 'Quitar el cursor', 'aria-label': 'Quitar el cursor de corte', onclick: () => { E.puntoVoz = null; pintarDetalles(); } }, icono('menos'))));
  } else {
    caja.append(el('p', { class: 'ayuda', text: 'Toque una palabra para cortar justo antes de ella.' }));
  }
  return caja;
}

// ---- Cómo suena: voz, velocidad y tono (Claupet o ElevenLabs) ------------------------------

async function cargarVoz() {
  if (E.vozCargando) return;
  E.vozCargando = true;
  const { codigo, datos } = await pedir('/api/voz');
  E.vozCargando = false;
  if (codigo === 200) { E.voz = datos; pintarDetalles(); }
}

async function cargarVocesEleven() {
  if (E.vocesEleven !== undefined) return;
  E.vocesEleven = null;
  const { codigo, datos } = await pedir('/api/voz/voces');
  E.vocesEleven = codigo === 200 ? datos : { voces: [], aviso: `Error ${codigo}` };
  pintarDetalles();
}

async function guardarVoz(escena, cambios) {
  const { codigo, datos } = await pedir('/api/voz/ajustes', { method: 'POST', body: { escena, ...cambios } });
  if (codigo !== 200) { aviso(datos.error || `No se pudo guardar (error ${codigo}).`, 'error'); return; }
  E.voz = { ...E.voz, proyecto: datos.proyecto, escenas: datos.escenas };
  pintarDetalles();
}

async function regenerar(escenas) {
  E.confirmar = null;
  const { codigo, datos } = await pedir('/api/voz/regenerar', { method: 'POST', body: { escenas } });
  if (codigo !== 202) { aviso(datos.error || `No se pudo regenerar (error ${codigo}).`, 'error'); pintarDetalles(); return; }
  E.voz.regeneracion = { en_curso: true, pasos: [] };
  pintarDetalles();
}

function deslizador(etiqueta, valor, [min, max, paso], formato, extremos, alCambiar, deshabilitado) {
  const id = 'd-' + etiqueta.toLowerCase().replace(/\W+/g, '');
  const salida = el('span', { class: 'valor', text: formato(valor) });
  return el('div', { class: 'deslizador' },
    el('label', { for: id, text: etiqueta }),
    el('input', {
      id, type: 'range', min: String(min), max: String(max), step: String(paso), value: String(valor), disabled: deshabilitado,
      oninput: (e) => { salida.textContent = formato(Number(e.target.value)); },
      onchange: (e) => alCambiar(Number(e.target.value)),
    }),
    salida,
    extremos ? el('div', { class: 'extremos' }, el('span', { text: extremos[0] }), el('span', { text: extremos[1] })) : null);
}

// La sección "Cómo suena" de una escena (escenaId) o del proyecto (null).
function seccionComoSuena(escenaId) {
  const d = E.voz;
  if (!d) { cargarVoz(); return seccion('Cómo suena', el('p', { class: 'ayuda', text: 'Cargando…' })); }
  if (d.hayClave || d.hayClaupet) cargarVocesEleven();
  const a = escenaId ? d.escenas[escenaId] : d.proyecto;
  if (!a) return null;
  const heredada = escenaId && !a.propios;
  const guardar = (cambios) => guardarVoz(escenaId, cambios);
  const lista = E.vocesEleven?.voces || [];
  // Claupet por defecto; ElevenLabs si se elige una de sus voces.
  const motor = !a.voz ? d.motor : (d.vocesClaupet || []).includes(a.voz) ? 'claupet' : 'elevenlabs';
  const claupet = motor === 'claupet';
  const puede = claupet ? d.hayClaupet : d.hayClave;
  const opciones = [el('option', { value: '', selected: !a.voz, text: d.motor === 'claupet' ? 'Por defecto (Claupet)' : 'La del plugin' })];
  for (const v of lista) opciones.push(el('option', { value: v.id, selected: a.voz === v.id, text: `${v.nombre}${v.idiomas.length ? ' · ' + v.idiomas.slice(0, 3).join(', ') : ''}` }));
  if (a.voz && !lista.some((v) => v.id === a.voz)) opciones.push(el('option', { value: a.voz, selected: true, text: a.voz }));
  const caracteres = escenaId ? (d.escenas[escenaId]?.caracteres || 0) : Object.values(d.escenas).reduce((s, x) => s + x.caracteres, 0);
  const objetivo = escenaId ? [escenaId] : Object.entries(d.escenas).filter(([, x]) => x.caracteres > 0).map(([id]) => id);
  const reg = d.regeneracion || { en_curso: false, pasos: [] };
  const confirmando = E.confirmar && E.confirmar.join() === objetivo.join();
  return seccion(escenaId ? 'Cómo suena' : 'Voz del proyecto',
    escenaId ? fila('Ajustes', segmentado([['proyecto', 'Los del proyecto'], ['propios', 'Propios']], heredada ? 'proyecto' : 'propios',
      (v) => guardar(v === 'proyecto' ? { quitar: true } : { velocidad: a.velocidad, estabilidad: a.estabilidad, estilo: a.estilo }))) : null,
    fila('Voz', el('select', { class: 'selector-voz', 'aria-label': 'Voz', disabled: heredada || !d.hayClave && !d.hayClaupet && !a.voz, onchange: (e) => guardar({ voz: e.target.value || null }) }, opciones)),
    deslizador('Velocidad', a.velocidad, [0.7, 1.2, 0.05], (v) => `${v.toFixed(2)}×`, ['más lenta', 'más rápida'], (v) => guardar({ velocidad: v }), heredada),
    claupet ? null : deslizador('Expresión', a.estilo, [0, 1, 0.05], (v) => v.toFixed(2), ['neutra', 'intensa'], (v) => guardar({ estilo: v }), heredada),
    claupet ? null : deslizador('Estabilidad', a.estabilidad, [0, 1, 0.05], (v) => v.toFixed(2), ['con matices', 'pareja'], (v) => guardar({ estabilidad: v }), heredada),
    heredada ? el('p', { class: 'ayuda', text: 'Usa la voz del proyecto (sin nada elegido, en Detalles). Elija «Propios» para cambiarla solo aquí.' }) : null,
    !puede && claupet ? avisoFila('La voz de Claupet solo está disponible al abrir el editor desde Claupet. Los ajustes se guardan igual.') : null,
    !puede && !claupet ? avisoFila('Para regenerar desde el editor falta la clave de ElevenLabs: defina la variable de entorno ELEVENLABS_API_KEY y vuelva a abrir el editor. Los ajustes se guardan igual y /tutorial los usa.') : null,
    puede && !reg.en_curso && caracteres > 0
      ? (confirmando
        ? el('div', { class: 'confirmar' },
          el('p', { text: claupet ? 'Se genera en este equipo con la voz de Claupet, sin costo; tarda unos segundos por escena. Los cortes de esas voces se reubican solos.' : `Gasta unos ${caracteres} créditos de ElevenLabs (uno por carácter)${E.creditos && E.creditos.quedan != null ? `; le quedan ${E.creditos.quedan}` : ''}. Los cortes de esas voces se reubican solos.` }),
          el('div', { class: 'botones' },
            el('button', { class: 'boton boton-claro', type: 'button', onclick: () => regenerar(objetivo) }, 'Generar'),
            el('button', { class: 'boton boton-texto', type: 'button', onclick: () => { E.confirmar = null; pintarDetalles(); } }, 'Cancelar')))
        : el('div', { class: 'botones' }, el('button', {
          class: 'boton', type: 'button',
          onclick: async () => { E.confirmar = objetivo; pintarDetalles(); if (claupet) return; const r = await pedir('/api/voz/creditos'); if (r.codigo === 200 && r.datos.quedan != null) { E.creditos = r.datos; pintarDetalles(); } },
        }, icono('voz'), escenaId ? 'Generar la voz de nuevo' : `Generar todas las voces de nuevo`)))
      : null,
    reg.pasos.length || reg.en_curso
      ? el('div', { class: 'progreso-voz', 'aria-live': 'polite' }, reg.pasos.filter((p) => !escenaId || p.escena === escenaId).map((p) => el('span', { class: `estado-${p.estado}`, text: `${p.escena ? p.escena + ': ' : ''}${p.texto}` })))
      : null);
}

async function cargarPalabras(escena) {
  if (E.palabras.has(escena)) return;
  E.palabras.set(escena, undefined);
  const { codigo, datos } = await pedir(`/api/palabras?escena=${encodeURIComponent(escena)}`);
  E.palabras.set(escena, codigo === 200 ? datos.palabras || [] : []);
  pintarDetalles();
}

// ---- Línea de tiempo ------------------------------------------------------------------

function pintarLinea() {
  const d = disposicion();
  const pps = E.pps;
  const lienzo = $('lienzo');
  const ancho = Math.max(d.total * pps + 240, $('desplazable').clientWidth);
  lienzo.style.setProperty('width', `${ancho + ORIGEN}px`);

  // Regla
  const regla = $('regla');
  regla.replaceChildren();
  const pasos = [0.5, 1, 2, 5, 10, 15, 30, 60];
  const paso = pasos.find((p) => p * pps >= 72) || 60;
  const menor = paso / 5;
  const porMayor = Math.round(paso / menor);
  for (let k = 0; k * menor * pps <= ancho; k++) {
    const t = Math.round(k * menor * 1000) / 1000;
    const mayor = k % porMayor === 0;
    regla.append(el('span', { class: `marca-regla${mayor ? '' : ' menor'}`, style: { left: `${t * pps}px` }, text: mayor ? reloj(t, paso < 1) : '' }));
  }

  // Video
  const pv = $('pista-video');
  pv.replaceChildren();
  d.clips.forEach((f, i) => {
    const c = f.c;
    const color = colorClip(c);
    const elegido = E.sel?.tipo === 'clip' && E.sel.id === c.id;
    const b = el('div', {
      class: `bloque bloque-clip${c.plantilla ? ' bloque-plantilla' : ''}${elegido ? ' elegido' : ''}`, tabindex: '0', role: 'button', 'aria-pressed': String(elegido),
      'aria-label': `${c.plantilla ? 'Plantilla' : 'Clip'} ${c.id}, ${f.dur.toFixed(1)} segundos`,
      style: { left: `${f.inicio * pps}px`, width: `${Math.max(4, f.dur * pps - 1)}px`, background: `color-mix(in srgb, ${color} 30%, #101a30)`, 'border-color': `color-mix(in srgb, ${color} 75%, transparent)` },
    });
    b.dataset.id = c.id;
    const tira = c.plantilla ? el('canvas', { class: 'tira' }) : el('div', { class: 'tira' });
    if (c.plantilla) requestAnimationFrame(() => motion.miniaturas(tira, c, f.dur, 60));
    else pintarTira(tira, c, f);
    b.append(tira,
      el('span', { class: 'rotulo-bloque', title: `${c.id}: sale en ${reloj(f.inicio)}, dura ${f.dur.toFixed(2)} s` }, el('span', { text: c.id }), el('span', { class: 'num', text: reloj(f.inicio) }),
        f.vista && f.vista.congelado_s >= 1 ? el('span', { class: 'congela num', text: `congela ${f.vista.congelado_s.toFixed(1)} s` }) : null),
      c.plantilla ? null : el('span', { class: 'asa izq', 'data-asa': 'izq' }), el('span', { class: 'asa der', 'data-asa': 'der' }));
    arrastrable(b, { tipo: 'clip', id: c.id, f, d });
    pv.append(b);
    if (i > 0) {
      const tr = c.transicion || 'fundido';
      pv.append(el('button', {
        class: `estacion ${tr}`, type: 'button', style: { left: `${f.inicio * pps}px` },
        title: `${c.id} entra con ${tr}: clic para cambiar`, 'aria-label': `${c.id} entra con ${tr}; cambiar`,
        onclick: () => cambiar((ed) => actualizarClip(ed, c.id, { transicion: tr === 'fundido' ? 'corte' : 'fundido' })),
      }));
    }
  });

  // Voz: las que se pisan van en dos filas.
  const pz = $('pista-voz');
  pz.replaceChildren();
  const filas = [];
  [...d.voces].sort((a, b) => a.inicio - b.inicio).forEach((x) => {
    let r = filas.findIndex((finFila) => x.inicio >= finFila - 0.01);
    if (r < 0) { r = filas.length; filas.push(0); }
    filas[r] = x.fin;
    x.fila = r;
  });
  const dosFilas = filas.length > 1;
  for (const x of d.voces) {
    const v = x.v;
    const color = colorEscena(v.escena);
    const elegido = E.sel?.tipo === 'voz' && E.sel.id === v.id;
    const estilo = { left: `${x.inicio * pps}px`, width: `${Math.max(4, x.dur * pps - 1)}px`, background: `color-mix(in srgb, ${color} 22%, #101a30)`, 'border-color': `color-mix(in srgb, ${color} 70%, transparent)` };
    if (dosFilas) { estilo.top = x.fila === 0 ? '3px' : '29px'; estilo.bottom = x.fila === 0 ? '29px' : '3px'; }
    const b = el('div', {
      class: `bloque bloque-voz${v.clip ? '' : ' libre'}${x.sinAudio ? ' sin-audio' : ''}${elegido ? ' elegido' : ''}`, tabindex: '0', role: 'button',
      'aria-pressed': String(elegido), 'aria-label': `Voz ${v.id}${v.clip ? `, vinculada a ${v.clip}` : ', libre'}`, style: estilo,
    });
    b.dataset.id = v.id;
    const lienzoOnda = el('canvas', { class: 'onda' });
    b.append(lienzoOnda,
      el('span', { class: 'rotulo-bloque' }, v.clip ? icono('enlace') : null, el('span', { text: v.id }), x.sinAudio ? el('span', { class: 'num', text: 'sin audio' }) : null),
      el('span', { class: 'asa izq', 'data-asa': 'izq' }), el('span', { class: 'asa der', 'data-asa': 'der' }));
    arrastrable(b, { tipo: 'voz', id: v.id, x, d });
    pz.append(b);
    requestAnimationFrame(() => pintarOnda(lienzoOnda, v, color));
  }

  // Subtítulos
  const ps = $('pista-subtitulos');
  ps.replaceChildren();
  const filasSub = [];
  const conFila = [...E.vista.subtitulos].sort((a, b) => a.ini - b.ini).map((s) => {
    let r = filasSub.findIndex((fin) => s.ini >= fin - 0.01);
    if (r < 0) { r = filasSub.length; filasSub.push(0); }
    filasSub[r] = s.fin;
    return { s, r };
  });
  const dobleSub = filasSub.length > 1;
  for (const { s, r } of conFila) {
    const estilo = { left: `${s.ini * pps}px`, width: `${Math.max(4, (s.fin - s.ini) * pps - 1)}px` };
    if (dobleSub) { estilo.top = r === 0 ? '3px' : '19px'; estilo.bottom = r === 0 ? '19px' : '3px'; }
    ps.append(el('div', {
      class: `bloque bloque-sub${s.a_mano ? ' a-mano' : ''}${dobleSub ? ' fila-doble' : ''}`, title: s.texto,
      style: estilo,
      onclick: () => elegir({ tipo: 'voz', id: s.voz }),
    }, el('span', { class: 'rotulo-bloque', text: s.texto })));
  }

  // Avisos
  $('avisos-linea').textContent = E.vista.avisos.length ? E.vista.avisos.join(' · ') : '';
  moverAguja(false);
}

async function pintarTira(tira, c, f) {
  let m = E.minis.get(c.escena);
  if (m === undefined) {
    E.minis.set(c.escena, null);
    const { codigo, datos } = await pedir(`/api/miniaturas?escena=${encodeURIComponent(c.escena)}`);
    m = codigo === 200 && datos.url ? datos : false;
    E.minis.set(c.escena, m);
    if (m) pintarLinea();
    return;
  }
  if (!m) return;
  const alto = 60;
  const anchoCuadro = alto * (m.w / m.h);
  tira.style.setProperty('background-image', `url("${m.url}")`);
  tira.style.setProperty('background-size', `${anchoCuadro * m.n}px ${alto}px`);
  tira.style.setProperty('background-position', `${-((c.entrada || 0) / m.cada) * anchoCuadro}px 0`);
  tira.style.setProperty('background-repeat', 'no-repeat');
  void f;
}

async function pintarOnda(canvas, v, color) {
  let o = E.ondas.get(v.escena);
  if (o === undefined) {
    E.ondas.set(v.escena, null);
    const { codigo, datos } = await pedir(`/api/onda?escena=${encodeURIComponent(v.escena)}`);
    E.ondas.set(v.escena, codigo === 200 && datos.onda ? datos.onda : false);
    pintarLinea();
    return;
  }
  if (!o || !canvas.isConnected) return;
  const r = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(r.width * dpr));
  canvas.height = Math.max(1, Math.round(r.height * dpr));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = `color-mix(in srgb, ${color} 80%, white)`;
  const desde = (v.entrada || 0) * o.porSegundo;
  const hasta = (v.salida ?? o.duracion) * o.porSegundo;
  const n = Math.max(1, Math.floor(r.width / 3));
  // La franja de arriba queda para el rótulo.
  const libre = Math.round(18 * dpr);
  const medio = libre + (canvas.height - libre) / 2;
  for (let i = 0; i < n; i++) {
    const k = Math.floor(desde + ((hasta - desde) * i) / n);
    const p = o.picos[Math.min(o.picos.length - 1, Math.max(0, k))] || 0;
    const h = Math.max(1, p * ((canvas.height - libre) * 0.46));
    ctx.fillRect(i * 3 * dpr, medio - h, 2 * dpr, h * 2);
  }
}

function moverAguja(seguir) {
  const x = ORIGEN + E.t * E.pps;
  $('aguja').style.setProperty('left', `${x}px`);
  if (E.modo !== 'toma') $('tiempo-actual').textContent = reloj(E.t);
  if (seguir) {
    const cont = $('desplazable');
    if (x > cont.scrollLeft + cont.clientWidth - 60 || x < cont.scrollLeft) cont.scrollLeft = Math.max(0, x - 120);
  }
}

function elegir(sel) {
  E.sel = sel;
  E.puntoVoz = null;
  if (E.pestana !== 'detalles') ponerPestana('detalles');
  pintar();
  if (E.modo === 'toma') pintarToma();
}

// Puntos a los que se pega lo que se arrastra.
function puntosIman(d, excepto) {
  const p = [E.t, 0];
  for (const f of d.clips) p.push(f.inicio, f.fin);
  for (const x of d.voces) if (x.v.id !== excepto) p.push(x.inicio, x.fin);
  return p;
}
function pegar(t, puntos) {
  if (!E.iman) return { t, guia: null };
  let mejor = null;
  for (const p of puntos) if (Math.abs(p - t) * E.pps <= IMAN_PX && (mejor === null || Math.abs(p - t) < Math.abs(mejor - t))) mejor = p;
  return mejor === null ? { t, guia: null } : { t: mejor, guia: mejor };
}
function mostrarGuia(t) {
  let g = document.querySelector('.guia-iman');
  if (t === null) { if (g) g.remove(); return; }
  if (!g) { g = el('div', { class: 'guia-iman' }); $('lienzo').append(g); }
  g.style.setProperty('left', `${ORIGEN + t * E.pps}px`);
}

// Arrastrar: mover (clips: reordenar; voces: correr) o recortar desde las asas.
function arrastrable(b, info) {
  b.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const asa = ev.target.dataset && ev.target.dataset.asa;
    const x0 = ev.clientX;
    const left0 = parseFloat(b.style.left);
    const ancho0 = parseFloat(b.style.width);
    let movido = false;
    b.setPointerCapture(ev.pointerId);
    const puntos = puntosIman(info.d, info.tipo === 'voz' ? info.id : null);
    let resultado = null;

    const mover = (e) => {
      const dx = e.clientX - x0;
      if (!movido && Math.abs(dx) < 3) return;
      movido = true;
      b.classList.add('arrastrando');
      const ds = dx / E.pps;
      if (info.tipo === 'clip' && !asa) {
        b.style.setProperty('transform', `translateX(${dx}px)`);
        const centro = (left0 + ancho0 / 2 + dx) / E.pps;
        let destino = info.d.clips.findIndex((f) => centro < (f.inicio + f.fin) / 2);
        if (destino < 0) destino = info.d.clips.length;
        const origen = info.d.clips.findIndex((f) => f.c.id === info.id);
        if (destino > origen) destino -= 1;
        resultado = { tipo: 'mover', destino, origen };
      } else if (info.tipo === 'clip' && info.f.c.plantilla) {
        // El borde derecho de una plantilla cambia su duración.
        const c = info.f.c;
        const actual = c.duracion ?? motion.duracionBase(c.plantilla);
        const nueva = redondear(acotar(actual + ds, motion.duracionMinima(c.plantilla), motion.DURACION_MAXIMA));
        b.style.setProperty('width', `${ancho0 + (nueva - actual) * E.pps}px`);
        resultado = { tipo: 'duracion', duracion: nueva };
      } else if (info.tipo === 'clip') {
        const c = info.f.c;
        const toma = escenaDe(c.escena)?.toma_s || 0;
        const salida = c.salida ?? toma;
        if (asa === 'izq') {
          const entrada = acotar((c.entrada || 0) + ds, 0, salida - 0.2);
          b.style.setProperty('left', `${left0 + (entrada - (c.entrada || 0)) * E.pps}px`);
          b.style.setProperty('width', `${ancho0 - (entrada - (c.entrada || 0)) * E.pps}px`);
          resultado = { tipo: 'recorte', cambios: { entrada: redondear(entrada) } };
        } else {
          const nueva = acotar(salida + ds, (c.entrada || 0) + 0.2, toma);
          b.style.setProperty('width', `${ancho0 + (nueva - salida) * E.pps}px`);
          resultado = { tipo: 'recorte', cambios: { salida: nueva >= toma - 0.01 ? null : redondear(nueva) } };
        }
      } else {
        const x = info.x;
        const v = x.v;
        const total = escenaDe(v.escena)?.voz_s || 0;
        if (!asa) {
          const { t, guia } = pegar(x.inicio + ds, puntos);
          const fin = pegar(x.fin + ds, puntos);
          const inicio = guia !== null ? t : (fin.guia !== null ? fin.t - x.dur : x.inicio + ds);
          mostrarGuia(guia ?? fin.guia);
          const nuevo = Math.max(0, inicio);
          b.style.setProperty('left', `${nuevo * E.pps}px`);
          const base = v.clip ? info.d.inicios[v.clip] ?? 0 : 0;
          resultado = { tipo: 'voz', cambios: { en: redondear(Math.max(0, nuevo - base)) } };
        } else if (asa === 'izq') {
          const entrada = acotar((v.entrada || 0) + ds, 0, (v.salida ?? total) - 0.2);
          const delta = entrada - (v.entrada || 0);
          b.style.setProperty('left', `${left0 + delta * E.pps}px`);
          b.style.setProperty('width', `${ancho0 - delta * E.pps}px`);
          resultado = { tipo: 'voz', cambios: { entrada: redondear(entrada), en: redondear(Math.max(0, (v.en ?? 0.4) + delta)) } };
        } else {
          const salida = acotar((v.salida ?? total) + ds, (v.entrada || 0) + 0.2, total);
          b.style.setProperty('width', `${ancho0 + (salida - (v.salida ?? total)) * E.pps}px`);
          resultado = { tipo: 'voz', cambios: { salida: salida >= total - 0.01 ? null : redondear(salida) } };
        }
      }
    };
    const soltar = () => {
      b.removeEventListener('pointermove', mover);
      b.removeEventListener('pointerup', soltar);
      b.removeEventListener('pointercancel', soltar);
      mostrarGuia(null);
      if (!movido) { elegir({ tipo: info.tipo, id: info.id }); return; }
      b.classList.remove('arrastrando');
      b.style.removeProperty('transform');
      E.sel = { tipo: info.tipo, id: info.id };
      let hecho = false;
      if (resultado?.tipo === 'mover' && resultado.destino !== resultado.origen) hecho = cambiar((ed) => moverClip(ed, info.id, resultado.destino));
      else if (resultado?.tipo === 'recorte') hecho = cambiar((ed) => actualizarClip(ed, info.id, resultado.cambios));
      else if (resultado?.tipo === 'duracion') hecho = cambiar((ed) => actualizarPlantilla(ed, info.id, { duracion: resultado.duracion }));
      else if (resultado?.tipo === 'voz') hecho = cambiar((ed) => actualizarVoz(ed, info.id, resultado.cambios));
      if (!hecho) pintar();
    };
    b.addEventListener('pointermove', mover);
    b.addEventListener('pointerup', soltar);
    b.addEventListener('pointercancel', soltar);
  });
  b.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); elegir({ tipo: info.tipo, id: info.id }); }
  });
}

// Soltar una escena sobre una pista (o una plantilla sobre la de video).
function destinoEscena(pista, tipo) {
  const acepta = (e) => {
    const tipos = [...e.dataTransfer.types];
    return tipos.includes('text/escena') || (tipo === 'video' && tipos.includes('text/plantilla'));
  };
  pista.addEventListener('dragover', (e) => { if (acepta(e)) { e.preventDefault(); pista.classList.add('destino'); } });
  pista.addEventListener('dragleave', () => pista.classList.remove('destino'));
  pista.addEventListener('drop', (e) => {
    pista.classList.remove('destino');
    const escena = e.dataTransfer.getData('text/escena');
    const plantilla = tipo === 'video' ? e.dataTransfer.getData('text/plantilla') : '';
    if (!escena && !plantilla) return;
    e.preventDefault();
    const r = $('lienzo').getBoundingClientRect();
    const t = Math.max(0, (e.clientX - r.left - ORIGEN) / E.pps);
    const d = disposicion();
    if (tipo === 'video') {
      let indice = d.clips.findIndex((f) => t < (f.inicio + f.fin) / 2);
      if (indice < 0) indice = d.clips.length;
      if (plantilla) { agregarPlantillaEn(plantilla, indice); return; }
      const esc = escenaDe(escena);
      cambiar((ed) => { E.sel = { tipo: 'clip', id: agregarClip(ed, escenasIds(), escena, { indice, conVoz: !!(esc && esc.voz_s != null && esc.narracion.trim()) }) }; });
    } else {
      const { t: pegado } = pegar(t, puntosIman(d, null));
      cambiar((ed) => { E.sel = { tipo: 'voz', id: agregarVoz(ed, escenasIds(), escena, { en: redondear(pegado) }) }; });
    }
  });
}

// ---- Acciones ---------------------------------------------------------------------------

function partirEnAguja() {
  const v = E.vista;
  const t = E.t;
  if (E.sel?.tipo === 'voz') {
    const x = vozVista(E.sel.id);
    if (!x || t <= x.inicio_en_video + 0.05 || t >= x.fin_en_video - 0.05) { aviso('Ponga la aguja sobre la voz elegida para partirla.', 'error'); return; }
    const en = redondear(x.tramo.entrada + (t - x.inicio_en_video));
    cambiar((ed) => { const r = partirVoz(ed, x.id, en); E.sel = { tipo: 'voz', id: r.id }; return r; });
    return;
  }
  const f = E.sel?.tipo === 'clip' ? clipVista(E.sel.id) : v.clips.find((c) => t >= c.inicio_en_video && t < c.fin_en_video);
  if (!f || t <= f.inicio_en_video + 0.05 || t >= f.fin_en_video - 0.05) { aviso('Ponga la aguja dentro del clip para partirlo.', 'error'); return; }
  if (f.plantilla) { aviso('Una plantilla no se parte: cambie su duración o agregue otra.', 'error'); return; }
  const u = t - f.inicio_en_video;
  const { T, quieto } = motor.tomaLocal(f, u);
  if (quieto) { aviso('Ese punto es el cuadro congelado del final: parta antes.', 'error'); return; }
  // Las voces vinculadas que suenan sobre el corte se parten con el clip.
  const voces = v.voces
    .filter((x) => x.clip === f.id && x.tiene_audio && x.en < u - 0.05 && x.en + x.tramo.duracion > u + 0.05)
    .map((x) => ({ id: x.id, en: redondear(x.tramo.entrada + u - x.en) }));
  cambiar((ed) => { const r = partirClip(ed, f.id, redondear(T), { local: u, voces }); E.sel = { tipo: 'clip', id: r.id }; return r; });
}

function quitarElegido() {
  if (!E.sel) return;
  if (E.sel.tipo === 'voz') cambiar((ed) => { quitarVoz(ed, E.sel.id); E.sel = null; });
  else cambiar((ed) => { quitarClip(ed, E.sel.id); E.sel = null; });
}

async function exportar() {
  const { codigo, datos } = await pedir('/api/render', { method: 'POST', body: { borrador: false } });
  if (codigo === 202 || codigo === 409) { E.trabajo = datos.trabajo; pintarExportar(); if (codigo === 409) aviso('Ya se está exportando un video.'); }
  else aviso(datos.error || `No se pudo exportar (error ${codigo}).`, 'error');
}

// ---- Toma del clip ----------------------------------------------------------------------

// En "Toma del clip" los mismos controles manejan la toma cruda.
const toma = () => $('video-toma');
const transporte = {
  alternar() {
    if (E.modo !== 'toma') { motor.alternar(); return; }
    const v = toma();
    if (v.paused) v.play().catch(() => {}); else v.pause();
  },
  paso(d) {
    if (E.modo !== 'toma') { motor.ir(E.t + d); return; }
    const v = toma();
    v.pause();
    v.currentTime = acotar(v.currentTime + d, 0, v.duration || 0);
  },
  extremo(fin) {
    if (E.modo !== 'toma') { motor.ir(fin ? (E.vista ? E.vista.total_s : 0) : 0); return; }
    const c = E.sel?.tipo === 'clip' ? clipLocal(E.sel.id) : null;
    const v = toma();
    v.pause();
    v.currentTime = fin ? Math.max(0, (c && c.salida != null ? c.salida : (v.duration || 0)) - 0.04) : (c ? c.entrada || 0 : 0);
  },
};

function actualizarToma() {
  const v = toma();
  $('tiempo-actual').textContent = reloj(v.currentTime || 0);
  $('tiempo-total').textContent = reloj(v.duration || 0);
  const b = $('barra-toma');
  if (b && document.activeElement !== b) b.value = String(v.currentTime || 0);
}

function ponerModo(modo) {
  E.modo = modo;
  if (modo === 'toma') motor.detener();
  else toma().pause();
  $('video-toma').hidden = modo !== 'toma';
  pintarTransporte();
  pintarToma();
  motor.refrescar();
}

function pintarToma() {
  const ct = $('controles-toma');
  ct.replaceChildren();
  const v = toma();
  if (E.modo !== 'toma') { ct.hidden = true; v.pause(); $('visor-nota').textContent = ''; return; }
  const c = E.sel?.tipo === 'clip' ? clipLocal(E.sel.id) : null;
  ct.hidden = !c || !!c.plantilla;
  if (!c) { $('visor-nota').textContent = 'Elija un clip en la línea de tiempo para ver su toma.'; return; }
  if (c.plantilla) { $('visor-nota').textContent = 'Este clip es una plantilla: no tiene toma. Se ve en «Montaje».'; return; }
  $('visor-nota').textContent = `Toma de ${c.escena}: el clip va de ${seg(c.entrada || 0)} ${c.salida == null ? 'al final' : 'a ' + seg(c.salida)}.`;
  const src = `/media/toma/${encodeURIComponent(c.escena)}`;
  if (v.dataset.src !== src) { v.dataset.src = src; v.src = src; v.addEventListener('loadedmetadata', () => { v.currentTime = c.entrada || 0; pintarToma(); }, { once: true }); }
  const ahora = () => redondear(v.currentTime);
  const largo = escenaDe(c.escena)?.toma_s || v.duration || 1;
  const desde = ((c.entrada || 0) / largo) * 100;
  const hasta = ((c.salida ?? largo) / largo) * 100;
  ct.append(
    el('div', { class: 'recorrido' },
      el('div', { class: 'recorrido-riel' }),
      el('div', { class: 'recorrido-clip', title: 'Lo que entra en el clip', style: { left: `${desde}%`, width: `${Math.max(0.5, hasta - desde)}%` } }),
      el('input', { id: 'barra-toma', type: 'range', min: '0', max: String(largo), step: '0.01', value: String(v.currentTime || 0), 'aria-label': 'Posición en la toma', oninput: (e) => { v.pause(); v.currentTime = Number(e.target.value); } })),
    el('div', { class: 'botones' },
    el('button', { class: 'boton', type: 'button', onclick: () => cambiar((ed) => actualizarClip(ed, c.id, { entrada: ahora() })) }, 'Entrada aquí'),
    el('button', { class: 'boton', type: 'button', onclick: () => cambiar((ed) => actualizarClip(ed, c.id, { salida: ahora() })) }, 'Salida aquí'),
    el('button', { class: 'boton', type: 'button', onclick: () => cambiar((ed) => { const r = partirClip(ed, c.id, ahora()); E.sel = { tipo: 'clip', id: r.id }; return r; }) }, icono('tijera'), 'Partir aquí')));
  actualizarToma();
}

// ---- Asistente ----------------------------------------------------------------------------

const ACCIONES_IA = {
  timeline_read: 'Leyó el montaje', voice_words: 'Leyó las palabras de una voz', clip_update: 'Cambió un clip', clip_split: 'Partió un clip',
  clip_move: 'Movió un clip', clip_add: 'Agregó un clip', clip_remove: 'Quitó un clip', voice_add: 'Agregó una voz', voice_update: 'Cambió una voz',
  voice_split: 'Partió una voz', voice_remove: 'Quitó una voz', replacements_set: 'Cambió los reemplazos', voice_settings: 'Revisó cómo suena la voz', render: 'Armó el video', frame_capture: 'Miró un cuadro',
  template_list: 'Revisó las plantillas', template_add: 'Agregó una plantilla', template_update: 'Cambió una plantilla', brand_settings: 'Revisó la marca',
};

// La respuesta llega en Markdown: se muestra como texto llano.
const sinMarcas = (t) => String(t || '').replace(/`([^`]+)`/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1');

function ponerPestana(p) {
  E.pestana = p;
  for (const x of ['detalles', 'escenas', 'asistente']) {
    $(`pestana-${x}`).setAttribute('aria-selected', String(p === x));
    $(`panel-${x}`).hidden = p !== x;
  }
  if (p === 'asistente') { pintarAsistente(); $('pedido').focus(); }
}

function pintarAsistente() {
  const caja = $('conversacion');
  caja.replaceChildren();
  const pasos = E.asistente.pasos;
  if (!pasos.length) caja.append(el('p', { class: 'vacio', text: 'Pídale lo que no quiera hacer a mano. Verá cada cambio en vivo en la línea de tiempo, y lo puede deshacer.' }));
  for (const p of pasos) {
    if (p.tipo === 'pedido') caja.append(el('div', { class: 'mensaje pedido', text: p.texto }));
    else if (p.tipo === 'herramienta') caja.append(el('div', { class: 'paso' }, icono(p.herramienta === 'frame_capture' || p.herramienta === 'timeline_read' || p.herramienta === 'voice_words' ? 'ojo' : 'lapiz'), el('span', { text: ACCIONES_IA[p.herramienta] || p.herramienta }), p.detalle ? el('span', { class: 'detalle', text: p.detalle }) : null));
    else if (p.tipo === 'fin') caja.append(el('div', { class: `mensaje respuesta${p.ok ? '' : ' error'}`, text: sinMarcas(p.texto) }));
  }
  if (E.asistente.en_curso) caja.append(el('div', { class: 'trabajando' }, el('span', { class: 'pulso' }), `Trabajando · ${pasos.filter((p) => p.tipo === 'herramienta').length} pasos`));
  caja.scrollTop = caja.scrollHeight;
  $('enviar-pedido').disabled = E.asistente.en_curso;
  $('detener-asistente').hidden = !E.asistente.en_curso;
}

async function enviarPedido(e) {
  e.preventDefault();
  const pedido = $('pedido').value.trim();
  if (!pedido || E.asistente.en_curso) return;
  if (E.pendiente || E.guardando) { clearTimeout(E.temporizador); await guardar(); }
  const sel = E.sel ? `${E.sel.tipo === 'clip' ? 'clip' : 'voz'} elegido: ${E.sel.id}; ` : '';
  const contexto = `${sel}aguja en el segundo ${E.t.toFixed(2)} del video; revisión ${E.revision}`;
  E.asistente.pasos = [];
  E.asistente.en_curso = true;
  pintarAsistente();
  const { codigo, datos } = await pedir('/api/asistente', { method: 'POST', body: { pedido, contexto } });
  if (codigo !== 202) {
    E.asistente.en_curso = false;
    E.asistente.pasos.push({ tipo: 'fin', ok: false, texto: datos.error || `No se pudo enviar (error ${codigo}).` });
    pintarAsistente();
    return;
  }
  $('pedido').value = '';
}

// ---- Arranque -----------------------------------------------------------------------------

function iniciar() {
  ponerIcono($('deshacer'), 'deshacer');
  ponerIcono($('rehacer'), 'rehacer');
  ponerIcono($('ir-inicio'), 'inicio');
  ponerIcono($('cuadro-atras'), 'atras');
  ponerIcono($('cuadro-adelante'), 'adelante');
  ponerIcono($('ir-fin'), 'fin');
  ponerIcono($('partir'), 'tijera', 'Partir');
  ponerIcono($('quitar'), 'basura', 'Quitar');
  ponerIcono($('iman'), 'iman', 'Imán');
  ponerIcono($('alejar'), 'menos');
  ponerIcono($('acercar'), 'mas');
  ponerIcono($('pestana-asistente'), 'chispa', 'Asistente');

  $('deshacer').addEventListener('click', () => irAlHistorial(-1));
  $('rehacer').addEventListener('click', () => irAlHistorial(1));
  $('exportar').addEventListener('click', exportar);
  $('reproducir').addEventListener('click', () => transporte.alternar());
  $('ir-inicio').addEventListener('click', () => transporte.extremo(false));
  $('ir-fin').addEventListener('click', () => transporte.extremo(true));
  $('cuadro-atras').addEventListener('click', () => transporte.paso(-1 / FPS));
  $('cuadro-adelante').addEventListener('click', () => transporte.paso(1 / FPS));
  for (const ev of ['play', 'pause', 'timeupdate', 'seeked', 'loadedmetadata']) toma().addEventListener(ev, () => { if (E.modo === 'toma') { actualizarToma(); pintarIconoReproducir(); } });
  $('modo-montaje').addEventListener('click', () => ponerModo('montaje'));
  $('modo-toma').addEventListener('click', () => ponerModo('toma'));
  $('partir').addEventListener('click', partirEnAguja);
  $('quitar').addEventListener('click', quitarElegido);
  $('iman').addEventListener('click', () => { E.iman = !E.iman; $('iman').setAttribute('aria-pressed', String(E.iman)); });
  const zoom = $('zoom');
  const ponerZoom = (pps) => { E.pps = acotar(pps, 12, 240); zoom.value = String(E.pps); pintarLinea(); };
  zoom.addEventListener('input', () => ponerZoom(Number(zoom.value)));
  $('alejar').addEventListener('click', () => ponerZoom(E.pps / 1.25));
  $('acercar').addEventListener('click', () => ponerZoom(E.pps * 1.25));
  $('desplazable').addEventListener('wheel', (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); ponerZoom(E.pps * (e.deltaY < 0 ? 1.15 : 1 / 1.15)); } }, { passive: false });
  $('pestana-detalles').addEventListener('click', () => ponerPestana('detalles'));
  $('pestana-asistente').addEventListener('click', () => ponerPestana('asistente'));
  $('pestana-escenas').addEventListener('click', () => ponerPestana('escenas'));
  // Con la ventana ancha las escenas tienen su columna: la pestaña no hace falta.
  matchMedia('(min-width: 1001px)').addEventListener('change', (m) => { if (m.matches && E.pestana === 'escenas') ponerPestana('detalles'); });
  $('form-asistente').addEventListener('submit', enviarPedido);
  $('pedido').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) $('form-asistente').requestSubmit(); });
  $('detener-asistente').addEventListener('click', () => pedir('/api/asistente/parar', { method: 'POST', body: {} }));
  $('nueva-conversacion').addEventListener('click', async () => {
    const { codigo, datos } = await pedir('/api/asistente/nueva', { method: 'POST', body: {} });
    if (codigo === 200) { E.asistente.pasos = []; pintarAsistente(); } else aviso(datos.error || 'No se pudo.', 'error');
  });
  destinoEscena($('pista-video'), 'video');
  destinoEscena($('pista-voz'), 'voz');

  // Mover la aguja: clic en la regla o arrastrar su cabeza.
  const buscar = (e) => { const r = $('lienzo').getBoundingClientRect(); motor.ir((e.clientX - r.left - ORIGEN) / E.pps); };
  $('regla').addEventListener('pointerdown', (e) => { buscar(e); $('regla').setPointerCapture(e.pointerId); });
  $('regla').addEventListener('pointermove', (e) => { if (e.buttons === 1) buscar(e); });
  const cabeza = document.querySelector('.aguja-cabeza');
  cabeza.addEventListener('pointerdown', (e) => { cabeza.setPointerCapture(e.pointerId); });
  cabeza.addEventListener('pointermove', (e) => { if (e.buttons === 1) buscar(e); });
  for (const p of ['pista-video', 'pista-voz', 'pista-subtitulos']) {
    $(p).addEventListener('pointerdown', (e) => { if (e.target === $(p)) { buscar(e); E.sel = null; pintar(); } });
  }

  document.addEventListener('keydown', (e) => {
    const escribiendo = e.target.closest && e.target.closest('input, textarea, select');
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && (e.key === 'z' || e.key === 'Z')) { if (escribiendo) return; e.preventDefault(); irAlHistorial(e.shiftKey ? 1 : -1); return; }
    if (ctrl && (e.key === 'y' || e.key === 'Y')) { if (escribiendo) return; e.preventDefault(); irAlHistorial(1); return; }
    if (escribiendo || ctrl || e.altKey) return;
    if (e.key === ' ' && !(e.target.closest && e.target.closest('button'))) { e.preventDefault(); transporte.alternar(); }
    else if (e.key === 's' || e.key === 'S') { e.preventDefault(); partirEnAguja(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { if (E.sel) { e.preventDefault(); quitarElegido(); } }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); transporte.paso(-(e.shiftKey ? 1 : 1 / FPS)); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); transporte.paso(e.shiftKey ? 1 : 1 / FPS); }
    else if (e.key === 'Home') { e.preventDefault(); motor.ir(0); }
    else if (e.key === 'End') { e.preventDefault(); motor.ir(E.vista ? E.vista.total_s : 0); }
    else if (e.key === '+' || e.key === '=') ponerZoom(E.pps * 1.25);
    else if (e.key === '-') ponerZoom(E.pps / 1.25);
    else if (e.key === 'Escape') { E.sel = null; pintar(); }
  });
  window.addEventListener('resize', () => pintarLinea());
  window.addEventListener('beforeunload', (e) => { if (E.pendiente || E.guardando) e.preventDefault(); });

  ponerPestana('detalles');
  cargar().then(() => {
    escuchar();
    pedir('/api/asistente').then(({ codigo, datos }) => {
      if (codigo === 200) { E.asistente.en_curso = datos.en_curso; E.asistente.pasos = datos.pasos || []; pintarAsistente(); }
    });
  });
}

iniciar();
