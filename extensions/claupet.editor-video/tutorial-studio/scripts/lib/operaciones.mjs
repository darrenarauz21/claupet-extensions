// operaciones.mjs — los cambios que se le hacen a una edición: los mismos para
// el agente (mcp/editor.mjs) y para la persona (la página del editor, que carga
// este archivo tal cual). Por eso no importa nada: solo trabaja sobre el objeto.
//
// Sirven para la forma compacta (la del archivo) y para la normalizada (la de
// lib/edicion.mjs). Cambian `ed` en el lugar y lanzan Error con un mensaje
// para la persona si el cambio no tiene sentido. La validación completa la
// hace guardarEdicion al guardar.
//
// Algunas operaciones necesitan saber dónde empieza cada clip en el video
// (`inicios`: { idDelClip: segundo }) para que una voz no se mueva al
// vincularla o desvincularla. Si no se pasa, la voz conserva su "en".

const ID_VALIDO = /^[a-z0-9][a-z0-9_-]*$/i;
const PAUSA_INICIO = 0.4;
const redondear = (x) => Math.round(x * 1000) / 1000;

const lista = (ed, pista) => {
  if (!Array.isArray(ed[pista])) ed[pista] = [];
  return ed[pista];
};

export function buscarClip(ed, id) {
  const i = ed.clips.findIndex((c) => c.id === id);
  if (i < 0) throw new Error(`No hay un clip "${id}". Los clips son: ${ed.clips.map((c) => c.id).join(', ')}`);
  return i;
}

export function buscarVoz(ed, id) {
  const voces = lista(ed, 'voces');
  const i = voces.findIndex((v) => v.id === id);
  if (i < 0) throw new Error(`No hay una voz "${id}". Las voces son: ${voces.map((v) => v.id).join(', ') || 'ninguna'}`);
  return i;
}

export function idLibre(items, base) {
  if (!items.some((c) => c.id === base)) return base;
  for (let n = 2; ; n++) if (!items.some((c) => c.id === `${base}-${n}`)) return `${base}-${n}`;
}

function idNuevo(items, id, base) {
  if (id === undefined || id === null) return idLibre(items, base);
  if (!ID_VALIDO.test(id) || items.some((c) => c.id === id)) throw new Error(`El id "${id}" no sirve: tiene que ser texto simple y no estar usado.`);
  return id;
}

// --- Pista de video -------------------------------------------------------------

// cambios: entrada, salida (null = hasta el final), ajuste, transicion, pausa_final.
// Un clip de plantilla solo acepta transicion y pausa_final (ver actualizarPlantilla).
export function actualizarClip(ed, id, cambios) {
  const c = ed.clips[buscarClip(ed, id)];
  if (c.plantilla && ['entrada', 'salida', 'ajuste'].some((k) => cambios[k] !== undefined)) {
    throw new Error(`"${id}" es una plantilla: no tiene toma que recortar. Cambia su duración.`);
  }
  for (const k of ['entrada', 'salida', 'ajuste', 'transicion', 'pausa_final']) {
    if (cambios[k] !== undefined) c[k] = cambios[k];
  }
}

// Parte un clip en el segundo `en` de su toma. El segundo clip entra con corte.
// `local` (opcional) es el segundo del clip, en el video, donde cae el corte:
// las voces vinculadas que empiezan después pasan al clip nuevo.
// `voces` (opcional): [{ id, en }] voces vinculadas que cruzan el corte y el
// segundo de su audio donde caen. Se parten con el clip, como una cuchilla que
// corta video y audio enlazados, y su segunda parte queda en el clip nuevo.
// Devuelve { id, nota }.
export function partirClip(ed, id, en, { local, nuevoId, voces: cruzan = [] } = {}) {
  const i = buscarClip(ed, id);
  const c = ed.clips[i];
  if (c.plantilla) throw new Error(`"${id}" es una plantilla: no se parte. Cambia su duración o agrega otra plantilla.`);
  const entrada = c.entrada || 0;
  if (!(en > entrada) || (c.salida != null && !(en < c.salida))) {
    throw new Error(`El corte (${en} s) tiene que quedar dentro del clip: entre ${entrada} y ${c.salida ?? 'el final de la toma'} s de la toma.`);
  }
  const b = JSON.parse(JSON.stringify(c));
  b.id = idNuevo(ed.clips, nuevoId, c.id + '-b');
  b.entrada = redondear(en);
  b.transicion = 'corte';
  c.salida = redondear(en);
  ed.clips.splice(i + 1, 0, b);
  if (local !== undefined && local !== null) {
    for (const v of [...lista(ed, 'voces')]) {
      if (v.clip !== c.id) continue;
      const pos = v.en ?? PAUSA_INICIO;
      const cruza = cruzan.find((x) => x.id === v.id);
      if (cruza) {
        // La voz sigue en el clip nuevo: la pausa final queda solo al final de todo.
        c.pausa_final = 0;
        const parte = partirVoz(ed, v.id, cruza.en);
        const segunda = ed.voces.find((x) => x.id === parte.id);
        segunda.clip = b.id;
        segunda.en = 0;
      } else if (pos >= local) { v.clip = b.id; v.en = redondear(pos - local); }
    }
  }
  return { id: b.id, nota: '' };
}

export function moverClip(ed, id, indice) {
  const i = buscarClip(ed, id);
  const [c] = ed.clips.splice(i, 1);
  ed.clips.splice(Math.max(0, Math.min(indice, ed.clips.length)), 0, c);
}

// Agrega una escena al video; con `conVoz`, también su voz, vinculada.
// escenas: ids de las escenas del guion. Devuelve el id del clip.
export function agregarClip(ed, escenas, escena, { id, indice, conVoz = false } = {}) {
  if (!escenas.includes(escena)) throw new Error(`"${escena}" no es una escena del guion.`);
  const c = { id: idNuevo(ed.clips, id, escena), escena };
  ed.clips.splice(indice === undefined || indice === null ? ed.clips.length : Math.max(0, Math.min(indice, ed.clips.length)), 0, c);
  if (conVoz) {
    const voces = lista(ed, 'voces');
    voces.push({ id: idLibre(voces, c.id), escena, clip: c.id, en: PAUSA_INICIO });
  }
  return c.id;
}

// --- Clips de plantilla (motion/) ------------------------------------------------

// Textos sin los vacíos: un campo vacío vuelve a su valor por defecto.
function textosSinVacios(textos) {
  if (!textos || typeof textos !== 'object' || Array.isArray(textos)) throw new Error('Los textos son un objeto { campo: texto }.');
  const t = {};
  for (const [k, v] of Object.entries(textos)) {
    if (v === null || v === undefined) continue;
    if (typeof v !== 'string') throw new Error(`El texto "${k}" tiene que ser texto.`);
    if (v.trim()) t[k] = v;
  }
  return t;
}

// Agrega un clip de plantilla a la pista de video.
// plantillas: ids de las plantillas que existen. Devuelve el id del clip.
export function agregarPlantilla(ed, plantillas, plantilla, { id, indice, duracion, textos } = {}) {
  if (!plantillas.includes(plantilla)) throw new Error(`"${plantilla}" no es una plantilla. Las plantillas son: ${plantillas.join(', ')}`);
  const c = { id: idNuevo(ed.clips, id, plantilla), plantilla };
  if (duracion !== undefined && duracion !== null) c.duracion = redondear(duracion);
  if (textos !== undefined && textos !== null) c.textos = textosSinVacios(textos);
  ed.clips.splice(indice === undefined || indice === null ? ed.clips.length : Math.max(0, Math.min(indice, ed.clips.length)), 0, c);
  return c.id;
}

// cambios: plantilla, duracion, textos (se mezclan con los que tiene; un
// texto vacío o null lo borra). `campos` (opcional): los campos de la
// plantilla que queda; los textos que no son suyos se descartan, así cambiar
// de plantilla no deja textos sueltos.
export function actualizarPlantilla(ed, id, cambios, { plantillas, campos } = {}) {
  const c = ed.clips[buscarClip(ed, id)];
  if (!c.plantilla) throw new Error(`"${id}" es un clip de una toma, no una plantilla.`);
  if (cambios.plantilla !== undefined) {
    if (plantillas && !plantillas.includes(cambios.plantilla)) throw new Error(`"${cambios.plantilla}" no es una plantilla. Las plantillas son: ${plantillas.join(', ')}`);
    c.plantilla = cambios.plantilla;
  }
  if (cambios.duracion !== undefined) {
    if (cambios.duracion === null) delete c.duracion;
    else c.duracion = redondear(cambios.duracion);
  }
  if (cambios.textos !== undefined) {
    const actuales = { ...(c.textos || {}) };
    for (const [k, v] of Object.entries(cambios.textos || {})) {
      if (v === null || (typeof v === 'string' && !v.trim())) delete actuales[k];
      else actuales[k] = v;
    }
    c.textos = textosSinVacios(actuales);
  }
  if (campos && c.textos) {
    for (const k of Object.keys(c.textos)) if (!campos.includes(k)) delete c.textos[k];
  }
  if (c.textos && !Object.keys(c.textos).length) delete c.textos;
}

// Copia un clip (y sus voces vinculadas) justo después del original.
export function duplicarClip(ed, id) {
  const i = buscarClip(ed, id);
  const copia = JSON.parse(JSON.stringify(ed.clips[i]));
  copia.id = idLibre(ed.clips, ed.clips[i].id);
  ed.clips.splice(i + 1, 0, copia);
  const voces = lista(ed, 'voces');
  for (const v of voces.filter((x) => x.clip === ed.clips[i].id)) {
    const nueva = JSON.parse(JSON.stringify(v));
    nueva.id = idLibre(voces, v.id);
    nueva.clip = copia.id;
    voces.push(nueva);
  }
  return copia.id;
}

// Saca un clip. Sus voces vinculadas se van con él, salvo con `dejarVoces`:
// quedan libres donde estaban (necesita `inicios`).
export function quitarClip(ed, id, { dejarVoces = false, inicios } = {}) {
  if (ed.clips.length === 1) throw new Error('Es el único clip: el montaje necesita al menos uno.');
  const i = buscarClip(ed, id);
  const voces = lista(ed, 'voces');
  if (dejarVoces) {
    for (const v of voces.filter((x) => x.clip === id)) {
      const base = inicios && inicios[id] !== undefined ? inicios[id] : 0;
      v.en = redondear(base + (v.en ?? PAUSA_INICIO));
      delete v.clip;
    }
  } else {
    ed.voces = voces.filter((v) => v.clip !== id);
  }
  ed.clips.splice(i, 1);
}

// --- Pista de voz ---------------------------------------------------------------

// Agrega la voz de una escena. Vinculada a `clip` (en = segundos desde su
// inicio) o libre (en = segundo del video). Devuelve el id de la voz.
export function agregarVoz(ed, escenas, escena, { id, clip, en, entrada, salida } = {}) {
  if (!escenas.includes(escena)) throw new Error(`"${escena}" no es una escena del guion.`);
  if (clip !== undefined && clip !== null) buscarClip(ed, clip);
  const vinculada = clip !== undefined && clip !== null;
  if (!vinculada && (en === undefined || en === null)) throw new Error('Una voz libre necesita el segundo del video en que empieza.');
  const voces = lista(ed, 'voces');
  const v = { id: idNuevo(voces, id, escena), escena };
  if (entrada !== undefined && entrada !== null) v.entrada = entrada;
  if (salida !== undefined && salida !== null) v.salida = salida;
  if (vinculada) v.clip = clip;
  v.en = redondear(en ?? PAUSA_INICIO);
  voces.push(v);
  return v.id;
}

// cambios: entrada, salida (null = hasta el final), en, clip (id para
// vincular, null para dejarla libre), subtitulos (null = los de la voz).
export function actualizarVoz(ed, id, cambios, { inicios } = {}) {
  const v = lista(ed, 'voces')[buscarVoz(ed, id)];
  if (cambios.entrada !== undefined) v.entrada = cambios.entrada;
  if (cambios.salida !== undefined) v.salida = cambios.salida;
  if (cambios.en !== undefined) v.en = redondear(cambios.en);
  if (cambios.clip !== undefined) {
    const antes = v.clip ?? null;
    const despues = cambios.clip;
    if (despues !== null) buscarClip(ed, despues);
    if (antes !== despues) {
      // Mantiene la voz donde suena: pasa su posición de un sistema al otro.
      const enAhora = v.en ?? PAUSA_INICIO;
      if (cambios.en === undefined && inicios) {
        const absoluto = (antes ? (inicios[antes] ?? 0) : 0) + enAhora;
        v.en = redondear(Math.max(0, absoluto - (despues ? (inicios[despues] ?? 0) : 0)));
      }
      if (despues === null) delete v.clip;
      else v.clip = despues;
    }
  }
  if (cambios.subtitulos === null) delete v.subtitulos;
  else if (cambios.subtitulos !== undefined) v.subtitulos = cambios.subtitulos.map((s) => ({ ini: s.ini, fin: s.fin, texto: s.texto }));
}

// Parte una voz en el segundo `en` de su audio; la segunda parte sigue
// sonando donde sonaba. Devuelve { id, nota }.
export function partirVoz(ed, id, en, { nuevoId } = {}) {
  const voces = lista(ed, 'voces');
  const i = buscarVoz(ed, id);
  const v = voces[i];
  const entrada = v.entrada || 0;
  if (!(en > entrada) || (v.salida != null && !(en < v.salida))) {
    throw new Error(`El corte de la voz (${en} s) tiene que quedar dentro de su tramo: entre ${entrada} y ${v.salida ?? 'el final del audio'} s.`);
  }
  const b = JSON.parse(JSON.stringify(v));
  b.id = idNuevo(voces, nuevoId, v.id + '-b');
  b.entrada = redondear(en);
  b.en = redondear((v.en ?? PAUSA_INICIO) + (en - entrada));
  v.salida = redondear(en);
  let nota = '';
  if (v.subtitulos) {
    delete v.subtitulos;
    delete b.subtitulos;
    nota = 'Se quitaron los subtítulos a mano de la voz: vuelven a salir de la voz.';
  }
  voces.splice(i + 1, 0, b);
  return { id: b.id, nota };
}

export function quitarVoz(ed, id) {
  lista(ed, 'voces').splice(buscarVoz(ed, id), 1);
}

export function fijarReemplazos(ed, pares) {
  if (!Array.isArray(pares)) throw new Error('Los reemplazos son una lista de pares ["como se dice", "como se escribe"].');
  if (pares.length) ed.reemplazos = pares;
  else delete ed.reemplazos;
}
