// acestep.mjs — cliente del servidor REST oficial de ACE-Step 1.5
// (github.com/ace-step/ACE-Step-1.5, licencia MIT): genera música a partir de
// una descripción, en la máquina de la persona o en un servidor suyo.
//
// Dirección: ACESTEP_API_URL (por defecto http://127.0.0.1:8001). Clave:
// ACESTEP_API_KEY, solo si el servidor se arrancó con una. El servidor pone
// los trabajos en cola: se pide con /release_task, se consulta con
// /query_result y el audio se baja de /v1/audio.

import { ErrorSonido, ajuste, esperar, pedir } from './red.mjs';

export const URL_POR_DEFECTO = 'http://127.0.0.1:8001';
export const LIMITES = { duracion: [10, 600], bpm: [30, 300] };
export const COMPASES = [2, 3, 4, 6];
const ESPERA_MAXIMA = 15 * 60 * 1000;
const CADA = 2000;
const QUIEN = 'ACE-Step';

export function configAceStep() {
  const cruda = ajuste('ACESTEP_API_URL') || URL_POR_DEFECTO;
  let url;
  try { url = new URL(cruda); } catch { throw new ErrorSonido(`ACESTEP_API_URL no es una dirección válida: ${cruda}`); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new ErrorSonido('ACESTEP_API_URL debe ser http(s)://servidor[:puerto][/ruta], sin usuario, clave ni parámetros');
  }
  const clave = ajuste('ACESTEP_API_KEY');
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
  if (clave && url.protocol === 'http:' && !local) {
    throw new ErrorSonido('Para mandar la clave de ACE-Step a otro equipo, ACESTEP_API_URL debe ser https: por http viajaría a la vista.');
  }
  return { base: url.href.replace(/\/+$/, ''), clave };
}

const cabeceras = (clave) => (clave ? { Authorization: `Bearer ${clave}` } : {});
// Las respuestas van envueltas en { data, code, error }; algunas versiones no.
const datos = (j) => (j && typeof j === 'object' && 'data' in j ? j.data : j);

export async function estadoAceStep() {
  const { base, clave } = configAceStep();
  try {
    await pedir(`${base}/health`, { cabeceras: cabeceras(clave), limite: 4000, quien: QUIEN });
    return { disponible: true, detalle: base };
  } catch (e) {
    return { disponible: false, detalle: `${base}: ${e.message}` };
  }
}

// Genera una pista. Devuelve { audio: Buffer, formato, metadatos }.
export async function musicaAceStep({ descripcion, letra, duracion, bpm, tonalidad, compas, semilla, pasos = 8, avance = () => {} }) {
  const { base, clave } = configAceStep();
  const cuerpo = {
    prompt: descripcion,
    lyrics: letra && letra.trim() ? letra : '[Instrumental]',
    audio_duration: duracion,
    audio_format: 'mp3',
    batch_size: 1,
    inference_steps: pasos,
    use_random_seed: semilla === undefined || semilla === null,
    ...(semilla !== undefined && semilla !== null ? { seed: semilla } : {}),
    ...(bpm ? { bpm } : {}),
    ...(tonalidad ? { key_scale: tonalidad } : {}),
    ...(compas ? { time_signature: String(compas) } : {}),
  };
  const alta = datos(await (await pedir(`${base}/release_task`, { metodo: 'POST', cabeceras: cabeceras(clave), cuerpo, limite: 30000, quien: QUIEN })).json());
  const id = alta && alta.task_id;
  if (!id) throw new ErrorSonido('ACE-Step no devolvió un task_id');
  avance(`ACE-Step: trabajo ${id} en cola${alta.queue_position ? ` (posición ${alta.queue_position})` : ''}`);

  const inicio = Date.now();
  let item;
  for (;;) {
    if (Date.now() - inicio > ESPERA_MAXIMA) throw new ErrorSonido('ACE-Step tardó más de 15 minutos: revise el servidor');
    await esperar(CADA);
    const lista = datos(await (await pedir(`${base}/query_result`, { metodo: 'POST', cabeceras: cabeceras(clave), cuerpo: { task_id_list: [id] }, limite: 30000, quien: QUIEN })).json());
    item = Array.isArray(lista) ? lista.find((x) => x.task_id === id) || lista[0] : null;
    if (!item) continue;
    if (item.status === 2) throw new ErrorSonido('ACE-Step no pudo generar la pista: ' + String(item.result || '').slice(0, 300));
    if (item.status === 1) break;
  }
  let resultados;
  try { resultados = typeof item.result === 'string' ? JSON.parse(item.result) : item.result; } catch { resultados = null; }
  const primero = Array.isArray(resultados) ? resultados.find((r) => r && r.file) : null;
  // Solo se baja de /v1/audio del mismo servidor: nunca de otra dirección que venga en la respuesta.
  if (!primero || typeof primero.file !== 'string' || !primero.file.startsWith('/v1/audio?')) throw new ErrorSonido('ACE-Step terminó sin un archivo de audio');
  const res = await pedir(base + primero.file, { cabeceras: cabeceras(clave), limite: 120000, quien: QUIEN });
  const audio = Buffer.from(await res.arrayBuffer());
  if (!audio.length) throw new ErrorSonido('ACE-Step devolvió un audio vacío');
  return {
    audio,
    formato: 'mp3',
    metadatos: { servidor: base, task_id: id, semilla: primero.seed_value ?? null, ...(primero.metas || {}) },
  };
}
