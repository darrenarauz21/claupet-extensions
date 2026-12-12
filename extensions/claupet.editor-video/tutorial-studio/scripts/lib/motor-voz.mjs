// motor-voz.mjs — qué voz genera la narración: la de Claupet o ElevenLabs.
//
// Por defecto, la de Claupet (dentro de Claupet: en este equipo y sin costo).
// ElevenLabs queda como opción: se usa si la escena o el proyecto eligen una voz
// de ElevenLabs, o si no hay Claupet y sí su clave.
//   voz "F4" o "M1"            -> Claupet
//   otra voz (id de ElevenLabs) -> ElevenLabs
//   sin voz                    -> Claupet si está; si no, ElevenLabs si hay clave

import { consultarCreditos, generarNarracion, hayClave, listarVoces } from './elevenlabs.mjs';
import { VOCES_CLAUPET, esVozClaupet, generarNarracionClaupet, hayClaupet } from './voz-claupet.mjs';

export const CLAUPET = 'claupet';
export const ELEVENLABS = 'elevenlabs';

// El motor que se usa sin elegir voz.
export const motorPorDefecto = () => (hayClaupet() || !hayClave() ? CLAUPET : ELEVENLABS);

export const motorDe = (voz) => (!voz ? motorPorDefecto() : esVozClaupet(voz) ? CLAUPET : ELEVENLABS);

// Si se puede generar con ese motor ahora; si no, por qué.
export function faltaPara(motor) {
  if (motor === CLAUPET) return hayClaupet() ? null : 'La voz de Claupet solo está disponible al abrir el editor desde Claupet.';
  return hayClave() ? null : 'Falta la clave de ElevenLabs: defina la variable de entorno ELEVENLABS_API_KEY y vuelva a abrir el editor.';
}

// Genera la narración con el motor de su voz. a: lo mismo que generarNarracion de
// elevenlabs.mjs, más idioma (solo Claupet).
export function generarVoz(a) {
  return motorDe(a.voice_id) === CLAUPET
    ? generarNarracionClaupet({ ...a, voice_id: a.voice_id || undefined })
    : generarNarracion(a);
}

// Las voces que se pueden elegir: las de Claupet (si está) y las de la cuenta de
// ElevenLabs (si hay clave). { voces, aviso? }
export async function vocesDisponibles() {
  const voces = hayClaupet() ? [...VOCES_CLAUPET] : [];
  let aviso;
  if (hayClave()) {
    try {
      const r = await listarVoces();
      voces.push(...r.voces.map((v) => ({ ...v, categoria: v.categoria || ELEVENLABS })));
    } catch (e) { aviso = e.message; }
  }
  return aviso ? { voces, aviso } : { voces };
}

export { consultarCreditos, hayClaupet, hayClave };
