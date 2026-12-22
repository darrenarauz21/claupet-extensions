// elevenlabs.mjs — música (Eleven Music) y efectos de sonido de ElevenLabs,
// con la misma clave que la voz (ELEVENLABS_API_KEY). Cada pedido gasta
// créditos del plan de la persona.

import { ErrorSonido, ajuste, pedir } from './red.mjs';

const API = () => process.env.ELEVENLABS_API_BASE || 'https://api.elevenlabs.io';
export const LIMITES = { musica: [3, 600], efecto: [0.5, 30], influencia: [0, 1] };
const QUIEN = 'ElevenLabs';
const FORMATO = 'mp3_44100_128';

function clave() {
  const k = ajuste('ELEVENLABS_API_KEY');
  if (!k) throw new ErrorSonido('Falta la clave de ElevenLabs: configúrela en los ajustes de la extensión (o en ELEVENLABS_API_KEY).');
  return k;
}

export const hayClaveElevenLabs = () => !!ajuste('ELEVENLABS_API_KEY');

export async function musicaElevenLabs({ descripcion, duracion, instrumental = true }) {
  const res = await pedir(`${API()}/v1/music?output_format=${FORMATO}`, {
    metodo: 'POST', cabeceras: { 'xi-api-key': clave() }, limite: 10 * 60 * 1000, quien: QUIEN,
    cuerpo: { prompt: descripcion, music_length_ms: Math.round(duracion * 1000), force_instrumental: instrumental },
  });
  const audio = Buffer.from(await res.arrayBuffer());
  if (!audio.length) throw new ErrorSonido('ElevenLabs devolvió un audio vacío');
  return { audio, formato: 'mp3', metadatos: { servicio: 'eleven-music' } };
}

export async function efectoElevenLabs({ descripcion, duracion, influencia, bucle = false }) {
  const res = await pedir(`${API()}/v1/sound-generation?output_format=${FORMATO}`, {
    metodo: 'POST', cabeceras: { 'xi-api-key': clave() }, limite: 3 * 60 * 1000, quien: QUIEN,
    cuerpo: {
      text: descripcion,
      ...(duracion !== undefined && duracion !== null ? { duration_seconds: duracion } : {}),
      ...(influencia !== undefined && influencia !== null ? { prompt_influence: influencia } : {}),
      loop: !!bucle,
    },
  });
  const audio = Buffer.from(await res.arrayBuffer());
  if (!audio.length) throw new ErrorSonido('ElevenLabs devolvió un audio vacío');
  return { audio, formato: 'mp3', metadatos: { servicio: 'sound-effects' } };
}
