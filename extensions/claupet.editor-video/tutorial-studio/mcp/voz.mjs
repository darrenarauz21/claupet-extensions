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

import { createInterface } from 'node:readline';
import { ErrorVoz, consultarCreditos as creditos, generarNarracion as generar, listarVoces as voces } from '../scripts/lib/elevenlabs.mjs';

const VERSION = '0.1.0';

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

const ErrorUsuario = ErrorVoz;

async function generarNarracion(a) {
  const r = await generar(a);
  return `OK ${r.salida}\nduración: ${r.duracion != null ? r.duracion.toFixed(2) + ' s' : 'desconocida'} · ${r.caracteres} caracteres · voz ${r.voz} · ${r.modelo}\ntiempos: ${r.json}`;
}

async function listarVoces(a) {
  const r = await voces({ buscar: a.buscar });
  if (!r.voces.length) return 'No se encontraron voces' + (a.buscar ? ` para "${a.buscar}".` : '.');
  const lineas = r.voces.map((v) => {
    const etiquetas = Object.entries(v.etiquetas).map(([k, val]) => `${k}: ${val}`).join(', ');
    return `- ${v.nombre} · ${v.id} · ${v.categoria}` + (v.idiomas.length ? ` · idiomas: ${v.idiomas.join(', ')}` : '') + (etiquetas ? ` · ${etiquetas}` : '');
  });
  return lineas.join('\n') + (r.hayMas ? '\n(hay más: afina con "buscar")' : '');
}

async function consultarCreditos() {
  const r = await creditos();
  return `Plan ${r.plan} (${r.estado}) · usados ${r.usados} de ${r.limite} caracteres · quedan ${r.quedan}${r.renueva ? ' · se renueva el ' + r.renueva : ''}`;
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
