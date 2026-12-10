// elevenlabs.mjs — el cliente de ElevenLabs que usan el servidor MCP `voz` y el
// editor. Sin dependencias: solo fetch de Node 18+.
//
// La clave llega por la variable ELEVENLABS_API_KEY: al servidor `voz`, desde el
// userConfig del plugin (que la guarda en el llavero del sistema); al editor,
// desde el entorno de quien lo abre. Nunca se escribe en archivos.

import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { randomBytes } from 'node:crypto';

const API = process.env.ELEVENLABS_API_BASE || 'https://api.elevenlabs.io';
export const MODELO_POR_DEFECTO = 'eleven_multilingual_v2';
export const LIMITES = { velocidad: [0.7, 1.2], estabilidad: [0, 1], estilo: [0, 1] };

export class ErrorVoz extends Error {}

// Un valor de userConfig sin configurar puede llegar vacío o sin sustituir.
export const configVoz = (nombre) => {
  const v = (process.env[nombre] || '').trim();
  return v && !v.includes('${') ? v : '';
};
export const hayClave = () => !!configVoz('ELEVENLABS_API_KEY');

async function elevenlabs(ruta, opciones = {}) {
  const key = configVoz('ELEVENLABS_API_KEY');
  if (!key) throw new ErrorVoz('Falta la API key de ElevenLabs. En Claude Code: /plugin configure tutorial-studio@tutorial-studio. Para el editor: defina la variable de entorno ELEVENLABS_API_KEY y vuelva a abrirlo.');
  const res = await fetch(API + ruta, {
    ...opciones,
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json', ...(opciones.headers || {}) },
  });
  if (!res.ok) {
    const cuerpo = (await res.text()).slice(0, 600);
    const pista = res.status === 401 ? ' (API key inválida o sin permiso para este endpoint)'
      : res.status === 429 ? ' (límite de uso o de concurrencia alcanzado)' : '';
    throw new ErrorVoz(`ElevenLabs respondió ${res.status}${pista}: ${cuerpo}`);
  }
  return res.json();
}

const enRango = (x, [a, b]) => typeof x === 'number' && Number.isFinite(x) && x >= a && x <= b;

// Valida los ajustes de voz ({ velocidad, estabilidad, estilo }); devuelve los errores.
export function erroresAjustes(a, donde = 'voz_ajustes') {
  const errores = [];
  if (a === undefined) return errores;
  if (!a || typeof a !== 'object' || Array.isArray(a)) return [`${donde} debe ser un objeto { velocidad, estabilidad, estilo }`];
  for (const [k, rango] of Object.entries(LIMITES)) {
    if (a[k] !== undefined && !enRango(a[k], rango)) errores.push(`${donde}.${k} debe estar entre ${rango[0]} y ${rango[1]}`);
  }
  for (const k of Object.keys(a)) if (!LIMITES[k]) errores.push(`${donde}.${k} no es un ajuste de voz (velocidad, estabilidad, estilo)`);
  return errores;
}

// Genera la voz y escribe <salida>.mp3 y <salida>.json ({ texto, voice_id, model_id,
// duracion, alignment }). Escribe primero en temporales: un fallo no deja un
// audio a medias en lugar del bueno.
export async function generarNarracion(a) {
  if (!a.texto || !a.texto.trim()) throw new ErrorVoz('El texto está vacío.');
  if (!a.salida || !isAbsolute(a.salida) || !/\.mp3$/i.test(a.salida)) throw new ErrorVoz('"salida" debe ser una ruta absoluta terminada en .mp3');
  const voz = a.voice_id || configVoz('ELEVENLABS_VOICE_ID');
  if (!voz) throw new ErrorVoz('No hay voz elegida: elige una de la lista (o configúrala en el plugin).');
  const modelo = a.model_id || configVoz('ELEVENLABS_MODEL_ID') || MODELO_POR_DEFECTO;

  const cuerpo = { text: a.texto, model_id: modelo };
  // Un solo voice_settings: mandarlo en varias asignaciones pisaba las anteriores.
  const ajustes = {};
  if (a.velocidad !== undefined) ajustes.speed = a.velocidad;
  if (a.estabilidad !== undefined) ajustes.stability = a.estabilidad;
  if (a.estilo !== undefined) ajustes.style = a.estilo;
  if (Object.keys(ajustes).length) cuerpo.voice_settings = ajustes;
  if (a.texto_anterior) cuerpo.previous_text = a.texto_anterior;
  if (a.texto_siguiente) cuerpo.next_text = a.texto_siguiente;

  const r = await elevenlabs(`/v1/text-to-speech/${encodeURIComponent(voz)}/with-timestamps?output_format=mp3_44100_128`, {
    method: 'POST',
    body: JSON.stringify(cuerpo),
  });

  const alineacion = r.alignment || r.normalized_alignment || null;
  const fines = alineacion ? alineacion.character_end_times_seconds : [];
  const duracion = fines.length ? fines[fines.length - 1] : null;

  mkdirSync(dirname(a.salida), { recursive: true });
  const json = a.salida.replace(/\.mp3$/i, '.json');
  const sufijo = '.' + randomBytes(5).toString('hex') + '.tmp';
  writeFileSync(a.salida + sufijo, Buffer.from(r.audio_base64, 'base64'), { flag: 'wx' });
  writeFileSync(json + sufijo, JSON.stringify({ texto: a.texto, voice_id: voz, model_id: modelo, duracion, alignment: alineacion }, null, 2), { flag: 'wx' });
  renameSync(a.salida + sufijo, a.salida);
  renameSync(json + sufijo, json);
  return { salida: a.salida, json, duracion, voz, modelo, caracteres: a.texto.length };
}

// Voces de la cuenta: [{ id, nombre, categoria, idiomas, etiquetas }].
export async function listarVoces({ buscar } = {}) {
  const q = new URLSearchParams({ page_size: '100' });
  if (buscar) q.set('search', buscar);
  const r = await elevenlabs('/v2/voices?' + q);
  return {
    voces: (r.voices || []).map((v) => ({
      id: v.voice_id,
      nombre: v.name,
      categoria: v.category || '',
      idiomas: [...new Set((v.verified_languages || []).map((l) => l.locale || l.language).filter(Boolean))],
      etiquetas: v.labels || {},
    })),
    hayMas: !!r.has_more,
  };
}

// Plan y caracteres disponibles.
export async function consultarCreditos() {
  const r = await elevenlabs('/v1/user/subscription');
  return {
    plan: r.tier, estado: r.status, usados: r.character_count, limite: r.character_limit,
    quedan: r.character_limit - r.character_count,
    renueva: r.next_character_count_reset_unix ? new Date(r.next_character_count_reset_unix * 1000).toISOString().slice(0, 10) : null,
  };
}

// Un segundo del audio viejo, llevado al nuevo por palabra: el corte que estaba
// antes de la palabra n queda antes de la palabra n del audio nuevo. Sirve
// porque el texto es el mismo; si cambió la cantidad de palabras, devuelve null.
export function reubicarCorte(viejas, nuevas, t) {
  if (!viejas.length || viejas.length !== nuevas.length) return null;
  if (t <= viejas[0].ini) return 0;
  if (t >= viejas[viejas.length - 1].fin) return null; // hasta el final
  const n = viejas.findIndex((w) => (w.ini + w.fin) / 2 >= t);
  if (n < 0) return null; // después de la última palabra: hasta el final
  if (n === 0) return 0;
  return Math.round(((nuevas[n - 1].fin + nuevas[n].ini) / 2) * 1000) / 1000;
}
