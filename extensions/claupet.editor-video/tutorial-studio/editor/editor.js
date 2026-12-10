// editor.js — la página del editor del montaje.
//
// La edición vive en el servidor (edicion.json). La página la carga, aplica los
// cambios con las mismas operaciones que usa el agente (operaciones.mjs) y la
// guarda entera con la revisión que leyó. Si el agente u otra ventana guardó
// antes, el servidor responde 409 y la página recarga la versión nueva.

import { actualizarClip, agregarClip, duplicarClip, fijarReemplazos, moverClip, partirClip, quitarClip } from './operaciones.mjs';

const CAMPOS = ['id', 'escena', 'entrada', 'salida', 'voz', 'ajuste', 'transicion', 'pausa_inicio', 'pausa_final', 'subtitulos'];
const ESPERA_GUARDADO = 350;

const estado = {
  vista: null,       // lo último que mandó el servidor (con la línea de tiempo estimada)
  edicion: null,     // la edición local, la que se cambia y se guarda
  revision: 0,
  seleccion: null,   // id del clip elegido
  modo: 'borrador',  // qué muestra el visor: 'borrador' o 'toma'
  palabras: new Map(),
  puntoVoz: null,    // { t, palabra } elegido en la lista de palabras
  guardando: false,
  pendiente: false,  // hay cambios locales que todavía no salieron
  temporizador: null,
  trabajo: null,
  error: '',
};

const $ = (id) => document.getElementById(id);

function el(tag, props = {}, ...hijos) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(n.dataset, v);
    else if (k === 'style') {
      // Por CSSOM: la CSP de la página no deja usar el atributo style.
      for (const decl of v.split(';')) {
        const i = decl.indexOf(':');
        if (i > 0) n.style.setProperty(decl.slice(0, i).trim(), decl.slice(i + 1).trim());
      }
    }
    else if (v === true) n.setAttribute(k, '');
    else n.setAttribute(k, v);
  }
  for (const h of hijos.flat()) if (h !== null && h !== undefined && h !== false) n.append(h);
  return n;
}

const seg = (x) => (x == null ? '—' : `${Number(x).toFixed(1)} s`);
const num = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

function aviso(mensaje, tipo = '') {
  const n = el('div', { class: `avisito ${tipo}`, role: tipo === 'error' ? 'alert' : 'status', text: mensaje });
  $('avisos').append(n);
  setTimeout(() => n.remove(), tipo === 'error' ? 8000 : 4500);
}

// --- Servidor -------------------------------------------------------------------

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

const limpiarClip = (c) => Object.fromEntries(CAMPOS.filter((k) => c[k] !== undefined && c[k] !== null).map((k) => [k, structuredClone(c[k])]));

function aplicarVista(vista) {
  estado.vista = vista;
  estado.revision = vista.revision;
  estado.edicion = { version: 1, revision: vista.revision, reemplazos: structuredClone(vista.reemplazos || []), clips: vista.clips.map(limpiarClip) };
  if (!estado.edicion.clips.some((c) => c.id === estado.seleccion)) estado.seleccion = estado.edicion.clips[0]?.id || null;
  pintar();
}

async function cargar() {
  const { codigo, datos } = await pedir('/api/vista');
  if (codigo !== 200) { estado.error = datos.error || `Error ${codigo}`; pintarEstado(); return; }
  estado.error = '';
  estado.trabajo = datos.trabajo;
  aplicarVista(datos.vista);
}

function programarGuardado() {
  estado.pendiente = true;
  pintarEstado();
  clearTimeout(estado.temporizador);
  estado.temporizador = setTimeout(guardar, ESPERA_GUARDADO);
}

async function guardar() {
  if (estado.guardando) return; // al terminar, vuelve a mirar si quedó algo
  estado.guardando = true;
  estado.pendiente = false;
  pintarEstado();
  const { codigo, datos } = await pedir('/api/edicion', { method: 'POST', body: { revision: estado.revision, edicion: estado.edicion } });
  estado.guardando = false;
  if (codigo === 200) {
    estado.error = '';
    estado.revision = datos.revision;
    if (estado.pendiente) {
      // Hubo cambios mientras se guardaba: se conservan y se guardan otra vez.
      estado.vista = datos.vista;
      guardar();
      return;
    }
    aplicarVista(datos.vista);
  } else if (codigo === 409) {
    aviso('La edición cambió en otro lado (el agente u otra ventana). Se cargó la versión nueva: repite tu último cambio si hace falta.', 'error');
    await cargar();
  } else {
    aviso(datos.error || `No se pudo guardar (error ${codigo}).`, 'error');
    await cargar();
  }
}

// Aplica un cambio local con las operaciones compartidas y lo guarda.
function cambiar(fn) {
  const copia = structuredClone(estado.edicion);
  try {
    const r = fn(copia);
    estado.edicion = copia;
    if (r && r.nota) aviso(r.nota);
  } catch (e) {
    aviso(e.message, 'error');
    pintar();
    return;
  }
  pintar();
  programarGuardado();
}

async function armar(borrador) {
  const { codigo, datos } = await pedir('/api/render', { method: 'POST', body: { borrador } });
  if (codigo === 202 || codigo === 409) {
    estado.trabajo = datos.trabajo;
    if (codigo === 409) aviso('Ya se está armando un video.');
    pintarTrabajo();
  } else aviso(datos.error || `No se pudo armar (error ${codigo}).`, 'error');
}

function escuchar() {
  const fuente = new EventSource('/api/eventos');
  fuente.addEventListener('cambio', async (ev) => {
    const d = JSON.parse(ev.data);
    if (d.tipo === 'trabajo') {
      const antes = estado.trabajo;
      estado.trabajo = d.trabajo;
      pintarTrabajo();
      if (antes && antes.en_curso && !d.trabajo.en_curso) {
        aviso(d.trabajo.ok ? 'Video armado.' : 'No se pudo armar el video: mira el registro.', d.trabajo.ok ? 'ok' : 'error');
        await refrescarSinPisar();
      }
      return;
    }
    if (d.tipo === 'edicion' || d.tipo === 'render') await refrescarSinPisar(d.tipo === 'edicion');
  });
}

// Trae la vista del servidor sin pisar cambios locales que no salieron.
async function refrescarSinPisar(avisarCambio = false) {
  if (estado.guardando || estado.pendiente) return;
  const { codigo, datos } = await pedir('/api/vista');
  if (codigo !== 200) return;
  estado.trabajo = datos.trabajo;
  if (estado.guardando || estado.pendiente) return;
  const vinoDeAfuera = datos.vista.revision !== estado.revision;
  if (avisarCambio && !vinoDeAfuera) return; // el aviso de un guardado propio
  aplicarVista(datos.vista);
  if (avisarCambio && vinoDeAfuera) aviso(`La edición cambió desde afuera (revisión ${datos.vista.revision}).`);
}

// --- Dibujo ---------------------------------------------------------------------

const clipElegido = () => estado.edicion?.clips.find((c) => c.id === estado.seleccion) || null;
const escenaDe = (id) => estado.vista?.escenas.find((e) => e.id === id) || null;

function colorEscena(id) {
  let h = 0;
  for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 38% 30%)`;
}

// Duraciones estimadas por clip (las del servidor); un clip nuevo usa su toma.
function lineaLocal() {
  const porId = new Map((estado.vista?.clips || []).map((c) => [c.id, c]));
  let t = 0;
  return estado.edicion.clips.map((c) => {
    const v = porId.get(c.id);
    const dur = v ? v.fin_en_video - v.inicio_en_video : (escenaDe(c.escena)?.toma_s || 1);
    const fila = { clip: c, inicio: t, fin: t + dur, dur, congelado: v ? v.congelado_s : 0, estimado: !v };
    t += dur;
    return fila;
  });
}

function pintar() {
  if (!estado.vista) return;
  // Dibujar de nuevo no tiene que sacar a la persona del campo en que estaba.
  const activo = document.activeElement;
  const zona = activo && activo.closest ? activo.closest('#inspector, #reemplazos, #controles-toma') : null;
  const campos = (z) => [...z.querySelectorAll('input, select, textarea, button')];
  const indice = zona ? campos(zona).indexOf(activo) : -1;
  $('titulo-proyecto').textContent = estado.vista.titulo || estado.vista.proyecto;
  pintarEstado();
  pintarVisor();
  pintarInspector();
  pintarLinea();
  pintarEscenas();
  pintarReemplazos();
  pintarTrabajo();
  if (zona && indice >= 0) campos(zona)[indice]?.focus();
}

function pintarEstado() {
  const n = $('estado-guardado');
  n.classList.toggle('error', !!estado.error);
  if (estado.error) n.textContent = estado.error;
  else if (estado.guardando) n.textContent = 'Guardando…';
  else if (estado.pendiente) n.textContent = 'Cambios sin guardar…';
  else n.textContent = `Guardado · revisión ${estado.revision}`;
}

function pintarTrabajo() {
  const t = estado.trabajo;
  const enCurso = !!(t && t.en_curso);
  $('armar-borrador').disabled = enCurso;
  $('armar-final').disabled = enCurso;
  $('armar-borrador').textContent = enCurso && t.borrador ? 'Armando borrador…' : 'Armar borrador';
  $('armar-final').textContent = enCurso && !t.borrador ? 'Armando video final…' : 'Armar video final';
  const reg = $('registro');
  if (t && (t.texto || enCurso)) {
    reg.textContent = enCurso ? 'Armando…' : t.texto;
    reg.classList.toggle('error', !enCurso && t.ok === false);
  }
}

function fuenteVideo() {
  const v = estado.vista;
  if (estado.modo === 'toma') {
    const c = clipElegido();
    return c ? `/media/toma/${encodeURIComponent(c.escena)}` : '';
  }
  const b = v.render.borrador;
  return b.existe ? `/media/salida/borrador?v=${encodeURIComponent(b.modificado)}` : '';
}

function pintarVisor() {
  const v = estado.vista;
  const video = $('video');
  $('modo-borrador').setAttribute('aria-selected', String(estado.modo === 'borrador'));
  $('modo-toma').setAttribute('aria-selected', String(estado.modo === 'toma'));

  const src = fuenteVideo();
  if (video.dataset.src !== src) {
    video.dataset.src = src;
    if (src) video.src = src; else video.removeAttribute('src');
    video.load();
  }
  const vacia = $('pantalla-vacia');
  vacia.hidden = !!src;
  vacia.textContent = estado.modo === 'toma' ? 'Elige un clip en la línea de tiempo.' : 'Todavía no hay borrador. Pulsa «Armar borrador» para ver el montaje.';

  const avisoVisor = $('visor-aviso');
  const b = v.render.borrador;
  if (estado.modo === 'borrador' && b.existe && !b.al_dia) {
    avisoVisor.hidden = false;
    avisoVisor.textContent = `Este borrador es de la revisión ${b.revision ?? '?'} y la edición va en la ${v.revision}. Ármalo otra vez para ver los cambios.`;
  } else avisoVisor.hidden = true;

  const ct = $('controles-toma');
  ct.replaceChildren();
  ct.hidden = estado.modo !== 'toma' || !clipElegido();
  if (!ct.hidden) {
    const c = clipElegido();
    const tiempo = el('span', { class: 'tiempo', id: 'tiempo-toma', text: `${video.currentTime.toFixed(2)} s de la toma` });
    ct.append(
      tiempo,
      el('button', { class: 'boton chico', type: 'button', text: 'Entrada aquí', onclick: () => cambiar((ed) => actualizarClip(ed, c.id, { entrada: redondear(video.currentTime) })) }),
      el('button', { class: 'boton chico', type: 'button', text: 'Salida aquí', onclick: () => cambiar((ed) => actualizarClip(ed, c.id, { salida: redondear(video.currentTime) })) }),
      el('button', {
        class: 'boton chico', type: 'button', text: 'Partir aquí',
        title: 'Parte el clip en este segundo de la toma; la voz se parte en el punto de voz elegido',
        onclick: () => cambiar((ed) => partirClip(ed, c.id, redondear(video.currentTime), estado.puntoVoz ? estado.puntoVoz.t : null)),
      }),
      el('span', { class: 'muted', text: `Clip: ${seg(c.entrada || 0)} a ${c.salida == null ? 'el final' : seg(c.salida)}` }),
    );
  }
}

const redondear = (x) => Math.round(x * 100) / 100;

function campoNumero(valor, alCambiar, props = {}) {
  return el('input', {
    type: 'number', step: '0.1', min: '0', value: valor == null ? '' : String(valor), ...props,
    onchange: (e) => alCambiar(num(e.target.value)),
  });
}

function fila(etiqueta, ...cosas) {
  return el('div', { class: 'fila' }, el('label', { text: etiqueta }), ...cosas);
}

function pintarInspector() {
  const caja = $('inspector');
  caja.replaceChildren();
  const c = clipElegido();
  if (!c) { caja.append(el('p', { class: 'vacio', text: 'Elige un clip en la línea de tiempo.' })); return; }
  const indice = estado.edicion.clips.indexOf(c);
  const escena = escenaDe(c.escena);
  const tramo = c.voz && typeof c.voz === 'object' ? c.voz : {};
  const conVoz = c.voz !== false;

  // Clip
  caja.append(el('div', { class: 'seccion' },
    el('div', { class: 'clip-nombre', text: c.id }),
    el('div', { class: 'clip-escena', text: `Escena ${c.escena}` }),
    el('div', { class: 'botones' },
      el('button', { class: 'boton chico', type: 'button', text: 'Mover antes', disabled: indice === 0, onclick: () => cambiar((ed) => moverClip(ed, c.id, indice - 1)) }),
      el('button', { class: 'boton chico', type: 'button', text: 'Mover después', disabled: indice === estado.edicion.clips.length - 1, onclick: () => cambiar((ed) => moverClip(ed, c.id, indice + 1)) }),
      el('button', { class: 'boton chico', type: 'button', text: 'Duplicar', onclick: () => cambiar((ed) => { estado.seleccion = duplicarClip(ed, c.id); }) }),
      el('button', { class: 'boton chico peligro', type: 'button', text: 'Quitar', disabled: estado.edicion.clips.length === 1, onclick: () => cambiar((ed) => quitarClip(ed, c.id)) }),
    ),
  ));

  // Toma
  caja.append(el('div', { class: 'seccion' },
    el('h2', { text: 'Toma' }),
    fila('Entrada', campoNumero(c.entrada || 0, (v) => cambiar((ed) => actualizarClip(ed, c.id, { entrada: v ?? 0 })))),
    fila('Salida', campoNumero(c.salida, (v) => cambiar((ed) => actualizarClip(ed, c.id, { salida: v }))), el('span', { class: 'sufijo', text: `vacío = final (${seg(escena?.toma_s)})` })),
    el('p', { class: 'ayuda', text: 'En «Toma del clip» puedes marcar la entrada y la salida mientras miras el video.' }),
  ));

  // Voz
  const vozCaja = el('div', { class: 'seccion' }, el('h2', { text: 'Voz' }));
  vozCaja.append(fila('Con voz', el('input', {
    type: 'checkbox', checked: conVoz, disabled: escena?.voz_s == null,
    onchange: (e) => cambiar((ed) => actualizarClip(ed, c.id, { voz: e.target.checked })),
  }), escena?.voz_s == null ? el('span', { class: 'sufijo', text: 'la escena no tiene voz generada' }) : null));
  if (conVoz && escena?.voz_s != null) {
    vozCaja.append(
      fila('Desde', campoNumero(tramo.entrada || 0, (v) => cambiar((ed) => actualizarClip(ed, c.id, { voz_entrada: v ?? 0 })))),
      fila('Hasta', campoNumero(tramo.salida ?? null, (v) => cambiar((ed) => actualizarClip(ed, c.id, { voz_salida: v }))), el('span', { class: 'sufijo', text: `vacío = final (${seg(escena.voz_s)})` })),
    );
    vozCaja.append(listaPalabras(c, tramo));
  }
  caja.append(vozCaja);

  // Montaje
  caja.append(el('div', { class: 'seccion' },
    el('h2', { text: 'Montaje' }),
    fila('Entra con', el('select', {
      disabled: indice === 0,
      onchange: (e) => cambiar((ed) => actualizarClip(ed, c.id, { transicion: e.target.value })),
    }, ...['fundido', 'corte'].map((t) => el('option', { value: t, selected: (c.transicion || 'fundido') === t, text: t }))),
    indice === 0 ? el('span', { class: 'sufijo', text: 'es el primero' }) : null),
    fila('Ajustar', el('input', {
      type: 'checkbox', checked: c.ajuste !== false,
      onchange: (e) => cambiar((ed) => actualizarClip(ed, c.id, { ajuste: e.target.checked })),
    }), el('span', { class: 'sufijo', text: 'encaja la toma en la voz tocando sus pausas' })),
    fila('Pausa antes', campoNumero(c.pausa_inicio ?? 0.4, (v) => cambiar((ed) => actualizarClip(ed, c.id, { pausa_inicio: v ?? 0.4 })), { max: '10' })),
    fila('Pausa después', campoNumero(c.pausa_final ?? 0.8, (v) => cambiar((ed) => actualizarClip(ed, c.id, { pausa_final: v ?? 0.8 })), { max: '10' })),
  ));

  // Subtítulos
  const subs = c.subtitulos;
  const subCaja = el('div', { class: 'seccion' }, el('h2', { text: 'Subtítulos' }),
    fila('A mano', el('input', {
      type: 'checkbox', checked: !!subs,
      onchange: (e) => cambiar((ed) => actualizarClip(ed, c.id, { subtitulos: e.target.checked ? [{ ini: c.pausa_inicio ?? 0.4, fin: (c.pausa_inicio ?? 0.4) + 2, texto: '' }] : null })),
    }), el('span', { class: 'sufijo', text: subs ? 's desde el inicio del clip' : 'salen de la voz' })));
  if (subs) {
    const guardarSubs = (lista) => cambiar((ed) => actualizarClip(ed, c.id, { subtitulos: lista }));
    subs.forEach((s, i) => {
      const cambiarUno = (campo, valor) => guardarSubs(subs.map((x, j) => (j === i ? { ...x, [campo]: valor } : x)));
      subCaja.append(el('div', { class: 'subtitulo' },
        campoNumero(s.ini, (v) => cambiarUno('ini', v ?? 0), { 'aria-label': 'Desde' }),
        campoNumero(s.fin, (v) => cambiarUno('fin', v ?? s.ini + 1), { 'aria-label': 'Hasta' }),
        el('textarea', { rows: '1', 'aria-label': 'Texto', onchange: (e) => cambiarUno('texto', e.target.value) }, s.texto),
        el('button', { class: 'boton chico peligro', type: 'button', text: 'Quitar', onclick: () => guardarSubs(subs.filter((_, j) => j !== i)) }),
      ));
    });
    const ultimo = subs[subs.length - 1];
    subCaja.append(el('button', {
      class: 'boton chico', type: 'button', text: 'Agregar subtítulo',
      onclick: () => guardarSubs([...subs, { ini: ultimo ? ultimo.fin : 0, fin: (ultimo ? ultimo.fin : 0) + 2, texto: '' }]),
    }));
  }
  caja.append(subCaja);
}

function listaPalabras(c, tramo) {
  const caja = el('div', {});
  const lista = estado.palabras.get(c.escena);
  if (!lista) {
    caja.append(el('p', { class: 'ayuda', text: 'Cargando palabras…' }));
    cargarPalabras(c.escena);
    return caja;
  }
  if (!lista.length) { caja.append(el('p', { class: 'ayuda', text: 'Esta voz no tiene tiempos por palabra.' })); return caja; }
  const desde = tramo.entrada || 0;
  const hasta = tramo.salida ?? Infinity;
  caja.append(el('p', { class: 'ayuda', text: 'Elige una palabra: el punto de voz queda justo antes de ella.' }));
  caja.append(el('div', { class: 'palabras' }, lista.map((p, i) => {
    const t = i === 0 ? p.ini : redondear((lista[i - 1].fin + p.ini) / 2);
    const medio = (p.ini + p.fin) / 2;
    const elegida = estado.puntoVoz && estado.puntoVoz.escena === c.escena && estado.puntoVoz.t === t;
    return el('button', {
      class: `palabra${medio < desde || medio >= hasta ? ' fuera' : ''}${elegida ? ' elegida' : ''}`,
      type: 'button', title: `${p.ini.toFixed(2)} s`, text: p.texto,
      onclick: () => { estado.puntoVoz = { escena: c.escena, t, palabra: p.texto }; pintarInspector(); pintarVisor(); },
    });
  })));
  const pv = estado.puntoVoz && estado.puntoVoz.escena === c.escena ? estado.puntoVoz : null;
  caja.append(el('div', { class: 'punto-voz', text: pv ? `Punto de voz: ${pv.t.toFixed(2)} s, antes de «${pv.palabra}»` : 'Sin punto de voz elegido.' }));
  caja.append(el('div', { class: 'botones' },
    el('button', { class: 'boton chico', type: 'button', text: 'La voz empieza aquí', disabled: !pv, onclick: () => cambiar((ed) => actualizarClip(ed, c.id, { voz_entrada: pv.t })) }),
    el('button', { class: 'boton chico', type: 'button', text: 'La voz termina aquí', disabled: !pv, onclick: () => cambiar((ed) => actualizarClip(ed, c.id, { voz_salida: pv.t })) }),
  ));
  return caja;
}

async function cargarPalabras(escena) {
  if (estado.palabras.has(escena)) return;
  estado.palabras.set(escena, null);
  const { codigo, datos } = await pedir(`/api/palabras?escena=${encodeURIComponent(escena)}`);
  estado.palabras.set(escena, codigo === 200 ? datos.palabras || [] : []);
  pintarInspector();
}

function pintarLinea() {
  const filas = lineaLocal();
  const total = filas.length ? filas[filas.length - 1].fin : 0;
  $('total').textContent = `${total.toFixed(1)} s${filas.some((f) => f.estimado) || estado.pendiente ? ' (estimado)' : ''}`;
  const pct = (t) => (total ? (t / total) * 100 : 0);

  // Regla
  const regla = $('regla');
  regla.replaceChildren();
  const paso = total > 120 ? 10 : total > 40 ? 5 : total > 15 ? 2 : 1;
  for (let t = 0; t <= total; t += paso) regla.append(el('span', { class: 'marca-regla', style: `left:${pct(t)}%`, text: `${t}s` }));
  regla.onclick = (e) => {
    if (estado.modo !== 'borrador') return;
    const r = regla.getBoundingClientRect();
    $('video').currentTime = ((e.clientX - r.left) / r.width) * total;
  };

  // Transiciones entre clips
  const trans = $('transiciones');
  trans.replaceChildren();
  filas.slice(1).forEach((f) => {
    const t = f.clip.transicion || 'fundido';
    trans.append(el('button', {
      class: 'transicion', type: 'button', style: `left:${pct(f.inicio)}%`, text: t,
      title: `${f.clip.id} entra con ${t}: clic para cambiar`,
      onclick: () => cambiar((ed) => actualizarClip(ed, f.clip.id, { transicion: t === 'fundido' ? 'corte' : 'fundido' })),
    }));
  });

  // Clips
  const pista = $('pista');
  pista.replaceChildren();
  filas.forEach((f, i) => {
    const c = f.clip;
    const b = el('button', {
      class: `bloque${c.id === estado.seleccion ? ' elegido' : ''}`, type: 'button', draggable: 'true',
      style: `left:calc(${pct(f.inicio)}% + 1px);width:calc(${pct(f.dur)}% - 2px);background:${colorEscena(c.escena)}`,
      'aria-pressed': String(c.id === estado.seleccion),
      title: `${c.id} · ${seg(f.dur)} · arrastra para cambiar el orden`,
      onclick: () => { estado.seleccion = c.id; pintar(); },
      ondragstart: (e) => { e.dataTransfer.setData('text/plain', c.id); e.currentTarget.classList.add('arrastrado'); },
      ondragend: (e) => e.currentTarget.classList.remove('arrastrado'),
    },
    el('span', { class: 'nombre', text: c.id }),
    el('span', { class: 'detalle' }, `${seg(f.dur)}${c.voz === false ? ' · sin voz' : ''}`,
      f.congelado >= 1 ? el('span', { class: 'alerta', text: ` · congela ${seg(f.congelado)}` }) : null));
    b.dataset.indice = String(i);
    pista.append(b);
  });
  pista.ondragover = (e) => e.preventDefault();
  pista.ondrop = (e) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain');
    if (!id) return;
    const r = pista.getBoundingClientRect();
    const t = ((e.clientX - r.left) / r.width) * total;
    let destino = filas.findIndex((f) => t < (f.inicio + f.fin) / 2);
    if (destino < 0) destino = filas.length;
    const origen = filas.findIndex((f) => f.clip.id === id);
    if (destino > origen) destino -= 1;
    if (destino !== origen) cambiar((ed) => moverClip(ed, id, destino));
  };
  moverCabezal();
}

function moverCabezal() {
  const cab = $('cabezal');
  const video = $('video');
  const filas = estado.edicion ? lineaLocal() : [];
  const total = filas.length ? filas[filas.length - 1].fin : 0;
  if (estado.modo !== 'borrador' || !total || !video.src) { cab.hidden = true; return; }
  const pista = $('pista').getBoundingClientRect();
  const linea = cab.parentElement.getBoundingClientRect();
  cab.hidden = false;
  cab.style.left = `${pista.left - linea.left + (Math.min(video.currentTime, total) / total) * pista.width}px`;
}

function pintarEscenas() {
  const caja = $('escenas');
  caja.replaceChildren();
  const sinUsar = new Set(estado.vista.escenas_sin_usar || []);
  const usadas = new Set(estado.edicion.clips.map((c) => c.escena));
  for (const e of estado.vista.escenas) {
    const ids = estado.vista.escenas.map((x) => x.id);
    caja.append(el('div', { class: 'escena' },
      el('span', { class: 'id', text: e.id }),
      el('span', { class: 'info', title: e.narracion, text: `${seg(e.toma_s)} de toma · ${e.voz_s == null ? 'sin voz' : seg(e.voz_s) + ' de voz'}${!usadas.has(e.id) || sinUsar.has(e.id) ? ' · sin usar' : ''}` }),
      el('button', {
        class: 'boton chico', type: 'button', text: 'Agregar', title: 'Agrega la escena completa al final del montaje',
        onclick: () => cambiar((ed) => { estado.seleccion = agregarClip(ed, ids, e.id); }),
      }),
    ));
  }
}

function pintarReemplazos() {
  const caja = $('reemplazos');
  caja.replaceChildren();
  const lista = estado.edicion.reemplazos || [];
  const guardarLista = (nueva) => cambiar((ed) => fijarReemplazos(ed, nueva.filter(([de]) => de.trim())));
  lista.forEach(([de, a], i) => {
    caja.append(el('div', { class: 'reemplazo' },
      el('input', { value: de, 'aria-label': 'Cómo se dice', onchange: (e) => guardarLista(lista.map((p, j) => (j === i ? [e.target.value, p[1]] : p))) }),
      el('input', { value: a, 'aria-label': 'Cómo se escribe', onchange: (e) => guardarLista(lista.map((p, j) => (j === i ? [p[0], e.target.value] : p))) }),
      el('button', { class: 'boton chico peligro', type: 'button', text: 'Quitar', onclick: () => guardarLista(lista.filter((_, j) => j !== i)) }),
    ));
  });
  const nuevoDe = el('input', { placeholder: 'bakend', 'aria-label': 'Cómo se dice' });
  const nuevoA = el('input', { placeholder: 'backend', 'aria-label': 'Cómo se escribe' });
  caja.append(el('div', { class: 'reemplazo' }, nuevoDe, nuevoA,
    el('button', { class: 'boton chico', type: 'button', text: 'Agregar', onclick: () => { if (nuevoDe.value.trim()) guardarLista([...lista, [nuevoDe.value.trim(), nuevoA.value]]); } })));
}

// --- Arranque -------------------------------------------------------------------

$('armar-borrador').addEventListener('click', () => armar(true));
$('armar-final').addEventListener('click', () => armar(false));
$('modo-borrador').addEventListener('click', () => { estado.modo = 'borrador'; pintar(); });
$('modo-toma').addEventListener('click', () => { estado.modo = 'toma'; pintar(); });
$('video').addEventListener('timeupdate', () => {
  moverCabezal();
  const t = $('tiempo-toma');
  if (t) t.textContent = `${$('video').currentTime.toFixed(2)} s de la toma`;
});
window.addEventListener('resize', moverCabezal);
window.addEventListener('beforeunload', (e) => { if (estado.pendiente || estado.guardando) e.preventDefault(); });

cargar().then(escuchar);
