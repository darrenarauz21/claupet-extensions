#!/usr/bin/env node
// voz.mjs — servidor MCP (stdio) que genera la narración con ElevenLabs.
//
// No usa dependencias: Claude Code lo arranca al abrir la sesión, antes de que
// preparar.mjs haya instalado nada, así que solo usa lo que trae Node 18+.
// La API key llega en ELEVENLABS_API_KEY desde el userConfig del plugin (que
// la guarda en el llavero del sistema); Claude nunca la ve.
//
// Herramientas:
//   generar_narracion   texto -> <salida>.mp3 + <salida>.json (tiempos por carácter)
//   listar_voces        voces disponibles en la cuenta, con idiomas
//   consultar_creditos  caracteres usados / disponibles en el plan

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';

const API = process.env.ELEVENLABS_API_BASE || 'https://api.elevenlabs.io';
const VERSION = '0.1.0';

// Un valor de userConfig sin configurar puede llegar vacío o sin sustituir.
const config = (nombre) => {
  const v = (process.env[nombre] || '').trim();
  return v && !v.includes('${') ? v : '';
};

const HERRAMIENTAS = [
  {
    name: 'generar_narracion',
    description: 'Genera el audio MP3 de la narración de una escena con ElevenLabs y guarda junto a él un .json con los tiempos de cada carácter (para subtítulos). Gasta créditos: aprox. 1 por carácter.',
    inputSchema: {
      type: 'object',
      properties: {
        texto: { type: 'string', description: 'Lo que se dirá, tal como debe pronunciarse.' },
        salida: { type: 'string', description: 'Ruta ABSOLUTA del .mp3 a crear, p. ej. <proyecto>/audio/01-ingreso.mp3' },
        voice_id: { type: 'string', description: 'Voz a usar. Si se omite, la configurada en el plugin.' },
        model_id: { type: 'string', description: 'Modelo. Si se omite, el configurado (eleven_multilingual_v2 por defecto).' },
        velocidad: { type: 'number', minimum: 0.7, maximum: 1.2, description: 'Velocidad de habla, 1 = normal.' },
        estabilidad: { type: 'number', minimum: 0, maximum: 1, description: 'Qué tan pareja es la lectura. Bajo (0.4) = más emoción y variación, para aperturas y cierres. Alto (0.7) = lectura constante, para tramos con términos técnicos o grafías fonéticas que deben sonar siempre igual.' },
        estilo: { type: 'number', minimum: 0, maximum: 1, description: 'Cuánto interpreta la voz. 0 = neutra. 0.25-0.35 da dramatismo. Por encima de 0.4 suena a locutor de tráiler y además es más lenta e inestable.' },
        texto_anterior: { type: 'string', description: 'Narración de la escena anterior, para que la entonación continúe.' },
        texto_siguiente: { type: 'string', description: 'Narración de la escena siguiente, para que la entonación continúe.' },
      },
      required: ['texto', 'salida'],
    },
  },
  {
    name: 'listar_voces',
    description: 'Lista las voces de la cuenta de ElevenLabs (id, nombre, idiomas verificados, acento) para elegir una.',
    inputSchema: {
      type: 'object',
      properties: { buscar: { type: 'string', description: 'Filtro por nombre, descripción o etiqueta, p. ej. "spanish".' } },
    },
  },
  {
    name: 'consultar_creditos',
    description: 'Muestra el plan de ElevenLabs y cuántos caracteres quedan en el período. Sirve también para comprobar que la API key funciona.',
    inputSchema: { type: 'object', properties: {} },
  },
];

class ErrorUsuario extends Error {}

async function elevenlabs(ruta, opciones = {}) {
  const key = config('ELEVENLABS_API_KEY');
  if (!key) throw new ErrorUsuario('Falta la API key de ElevenLabs. Configúrala con: /plugin configure tutorial-studio@tutorial-studio');
  const res = await fetch(API + ruta, {
    ...opciones,
    headers: { 'xi-api-key': key, 'Content-Type': 'application/json', ...(opciones.headers || {}) },
  });
  if (!res.ok) {
    const cuerpo = (await res.text()).slice(0, 600);
    const pista = res.status === 401 ? ' (API key inválida o sin permiso para este endpoint)'
      : res.status === 429 ? ' (límite de uso o de concurrencia alcanzado)' : '';
    throw new ErrorUsuario(`ElevenLabs respondió ${res.status}${pista}: ${cuerpo}`);
  }
  return res.json();
}

async function generarNarracion(a) {
  if (!a.texto || !a.texto.trim()) throw new ErrorUsuario('El texto está vacío.');
  if (!a.salida || !isAbsolute(a.salida) || !/\.mp3$/i.test(a.salida)) throw new ErrorUsuario('"salida" debe ser una ruta absoluta terminada en .mp3');
  const voz = a.voice_id || config('ELEVENLABS_VOICE_ID');
  if (!voz) throw new ErrorUsuario('No hay voz elegida: usa listar_voces y pasa voice_id (o configúrala en el plugin).');
  const modelo = a.model_id || config('ELEVENLABS_MODEL_ID') || 'eleven_multilingual_v2';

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
  writeFileSync(a.salida, Buffer.from(r.audio_base64, 'base64'));
  const json = a.salida.replace(/\.mp3$/i, '.json');
  writeFileSync(json, JSON.stringify({ texto: a.texto, voice_id: voz, model_id: modelo, duracion, alignment: alineacion }, null, 2));

  return `OK ${a.salida}\nduración: ${duracion != null ? duracion.toFixed(2) + ' s' : 'desconocida'} · ${a.texto.length} caracteres · voz ${voz} · ${modelo}\ntiempos: ${json}`;
}

async function listarVoces(a) {
  const q = new URLSearchParams({ page_size: '50' });
  if (a.buscar) q.set('search', a.buscar);
  const r = await elevenlabs('/v2/voices?' + q);
  if (!r.voices || !r.voices.length) return 'No se encontraron voces' + (a.buscar ? ` para "${a.buscar}".` : '.');
  const lineas = r.voices.map((v) => {
    const idiomas = (v.verified_languages || []).map((l) => l.locale || l.language).filter(Boolean);
    const etiquetas = Object.entries(v.labels || {}).map(([k, val]) => `${k}: ${val}`).join(', ');
    return `- ${v.name} · ${v.voice_id} · ${v.category || ''}` +
      (idiomas.length ? ` · idiomas: ${[...new Set(idiomas)].join(', ')}` : '') +
      (etiquetas ? ` · ${etiquetas}` : '');
  });
  return lineas.join('\n') + (r.has_more ? '\n(hay más: afina con "buscar")' : '');
}

async function consultarCreditos() {
  const r = await elevenlabs('/v1/user/subscription');
  const restan = r.character_limit - r.character_count;
  const renueva = r.next_character_count_reset_unix
    ? ' · se renueva el ' + new Date(r.next_character_count_reset_unix * 1000).toISOString().slice(0, 10)
    : '';
  return `Plan ${r.tier} (${r.status}) · usados ${r.character_count} de ${r.character_limit} caracteres · quedan ${restan}${renueva}`;
}

const ACCIONES = { generar_narracion: generarNarracion, listar_voces: listarVoces, consultar_creditos: consultarCreditos };

// --- JSON-RPC 2.0 sobre stdio, un mensaje por línea (transporte stdio de MCP) ---

const enviar = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const responder = (id, result) => enviar({ jsonrpc: '2.0', id, result });
const fallar = (id, code, message) => enviar({ jsonrpc: '2.0', id, error: { code, message } });

async function atender(msg) {
  const { id, method, params = {} } = msg;
  if (id === undefined || id === null) return; // notificación (p. ej. notifications/initialized)

  switch (method) {
    case 'initialize':
      return responder(id, {
        protocolVersion: params.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'tutorial-studio-voz', version: VERSION },
      });
    case 'ping':
      return responder(id, {});
    case 'tools/list':
      return responder(id, { tools: HERRAMIENTAS });
    case 'tools/call': {
      const accion = ACCIONES[params.name];
      if (!accion) return fallar(id, -32602, 'Herramienta desconocida: ' + params.name);
      try {
        const texto = await accion(params.arguments || {});
        return responder(id, { content: [{ type: 'text', text: texto }] });
      } catch (e) {
        const texto = e instanceof ErrorUsuario ? e.message : 'Error inesperado: ' + (e.stack || e);
        return responder(id, { content: [{ type: 'text', text: texto }], isError: true });
      }
    }
    default:
      return fallar(id, -32601, 'Método no soportado: ' + method);
  }
}

createInterface({ input: process.stdin }).on('line', (linea) => {
  if (!linea.trim()) return;
  let msg;
  try {
    msg = JSON.parse(linea);
  } catch {
    return fallar(null, -32700, 'JSON inválido');
  }
  atender(msg).catch((e) => console.error('voz:', e));
});
