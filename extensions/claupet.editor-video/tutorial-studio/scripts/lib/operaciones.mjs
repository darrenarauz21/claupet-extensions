// operaciones.mjs — los cambios que se le hacen a una edición: los mismos para
// el agente (mcp/editor.mjs) y para la persona (la página del editor, que carga
// este archivo tal cual). Por eso no importa nada: solo trabaja sobre el objeto.
//
// Sirven para la forma compacta (la del archivo) y para la normalizada (la de
// lib/edicion.mjs). Cambian `ed` en el lugar y lanzan Error con un mensaje
// para la persona si el cambio no tiene sentido. La validación completa la
// hace guardarEdicion al guardar.

const ID_VALIDO = /^[a-z0-9][a-z0-9_-]*$/i;

export function buscarClip(ed, id) {
  const i = ed.clips.findIndex((c) => c.id === id);
  if (i < 0) throw new Error(`No hay un clip "${id}". Los clips son: ${ed.clips.map((c) => c.id).join(', ')}`);
  return i;
}

export function idLibre(ed, base) {
  if (!ed.clips.some((c) => c.id === base)) return base;
  for (let n = 2; ; n++) if (!ed.clips.some((c) => c.id === `${base}-${n}`)) return `${base}-${n}`;
}

const tramoVoz = (c) => (c.voz && typeof c.voz === 'object' ? { ...c.voz } : {});

// cambios (todos opcionales):
//   entrada, salida (null = hasta el final)       tramo de la toma
//   voz (true|false), voz_entrada, voz_salida      tramo de la voz
//   ajuste, transicion, pausa_inicio, pausa_final
//   subtitulos: null (volver a los generados) o [{ ini, fin, texto }]
export function actualizarClip(ed, id, cambios) {
  const c = ed.clips[buscarClip(ed, id)];
  const k = cambios;
  if (k.entrada !== undefined) c.entrada = k.entrada;
  if (k.salida !== undefined) c.salida = k.salida;

  const tocaTramo = k.voz_entrada !== undefined || k.voz_salida !== undefined;
  if (k.voz === false) {
    if (tocaTramo) throw new Error('Un clip sin voz no lleva tramo de voz.');
    c.voz = false;
  } else if (k.voz === true && !tocaTramo) {
    if (c.voz === false) delete c.voz; // vuelve con la voz completa
  } else if (tocaTramo) {
    if (c.voz === false && k.voz !== true) throw new Error('El clip está sin voz: primero vuelve a ponérsela.');
    const t = c.voz === false ? {} : tramoVoz(c);
    if (k.voz_entrada !== undefined) t.entrada = k.voz_entrada;
    if (k.voz_salida !== undefined) t.salida = k.voz_salida;
    c.voz = t;
  }

  if (k.ajuste !== undefined) c.ajuste = k.ajuste;
  if (k.transicion !== undefined) c.transicion = k.transicion;
  if (k.pausa_inicio !== undefined) c.pausa_inicio = k.pausa_inicio;
  if (k.pausa_final !== undefined) c.pausa_final = k.pausa_final;
  if (k.subtitulos === null) delete c.subtitulos;
  else if (k.subtitulos !== undefined) c.subtitulos = k.subtitulos.map((s) => ({ ini: s.ini, fin: s.fin, texto: s.texto }));
}

// Parte un clip en el segundo `en` de su toma. Si tiene voz, `vozEn` es el
// segundo de la voz donde se parte. El segundo clip entra con corte.
// Devuelve { id, nota }.
export function partirClip(ed, id, en, vozEn, nuevoId) {
  const i = buscarClip(ed, id);
  const c = ed.clips[i];
  const entrada = c.entrada || 0;
  if (!(en > entrada) || (c.salida != null && !(en < c.salida))) {
    throw new Error(`El corte (${en} s) tiene que quedar dentro del clip: entre ${entrada} y ${c.salida ?? 'el final de la toma'}.`);
  }
  const b = JSON.parse(JSON.stringify(c));
  b.id = nuevoId || idLibre(ed, c.id + '-b');
  if (!ID_VALIDO.test(b.id) || ed.clips.some((x) => x.id === b.id)) throw new Error(`El id "${b.id}" no sirve o ya está usado.`);
  b.entrada = en;
  b.transicion = 'corte';
  c.salida = en;
  if (c.voz !== false) {
    if (vozEn == null) throw new Error('El clip tiene voz: elige también dónde se parte la voz.');
    const v = tramoVoz(c);
    const vi = v.entrada || 0;
    if (!(vozEn > vi) || (v.salida != null && !(vozEn < v.salida))) {
      throw new Error(`El corte de la voz (${vozEn} s) tiene que quedar dentro de su tramo: entre ${vi} y ${v.salida ?? 'el final del audio'}.`);
    }
    c.voz = { ...v, salida: vozEn };
    b.voz = { ...v, entrada: vozEn };
    if (b.voz.salida == null) delete b.voz.salida;
  }
  let nota = '';
  if (c.subtitulos) {
    delete c.subtitulos;
    delete b.subtitulos;
    nota = 'Se quitaron los subtítulos a mano del clip: vuelven a salir de la voz.';
  }
  ed.clips.splice(i + 1, 0, b);
  return { id: b.id, nota };
}

export function moverClip(ed, id, indice) {
  const i = buscarClip(ed, id);
  const [c] = ed.clips.splice(i, 1);
  ed.clips.splice(Math.max(0, Math.min(indice, ed.clips.length)), 0, c);
}

// escenas: ids de las escenas del guion.
export function agregarClip(ed, escenas, escena, id, indice) {
  if (!escenas.includes(escena)) throw new Error(`"${escena}" no es una escena del guion.`);
  if (id !== undefined && (!ID_VALIDO.test(id) || ed.clips.some((c) => c.id === id))) {
    throw new Error(`El id "${id}" no sirve: tiene que ser texto simple y no estar usado.`);
  }
  const c = { id: id || idLibre(ed, escena), escena };
  ed.clips.splice(indice === undefined ? ed.clips.length : Math.max(0, Math.min(indice, ed.clips.length)), 0, c);
  return c.id;
}

// Copia un clip con todos sus valores, justo después del original.
export function duplicarClip(ed, id) {
  const i = buscarClip(ed, id);
  const copia = JSON.parse(JSON.stringify(ed.clips[i]));
  copia.id = idLibre(ed, ed.clips[i].id);
  ed.clips.splice(i + 1, 0, copia);
  return copia.id;
}

export function quitarClip(ed, id) {
  if (ed.clips.length === 1) throw new Error('Es el único clip: el montaje necesita al menos uno.');
  ed.clips.splice(buscarClip(ed, id), 1);
}

export function fijarReemplazos(ed, pares) {
  if (!Array.isArray(pares)) throw new Error('Los reemplazos son una lista de pares ["como se dice", "como se escribe"].');
  if (pares.length) ed.reemplazos = pares;
  else delete ed.reemplazos;
}
