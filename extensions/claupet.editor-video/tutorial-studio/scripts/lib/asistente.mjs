// asistente.mjs — el panel Asistente del editor: le pasa un pedido a Claude
// Code (`claude -p`) y devuelve sus pasos a medida que llegan.
//
// El agente queda encerrado en el montaje:
//   - sin herramientas propias de Claude Code (--tools ""): no lee archivos,
//     no corre comandos, no navega;
//   - con un solo servidor MCP, el del editor (--strict-mcp-config), y solo sus
//     herramientas de edición permitidas, sin preguntar;
//   - en la carpeta del proyecto, que es lo único que ese servidor acepta.
// El pedido de la persona va por stdin, nunca en la línea de comandos.
// Usa la cuenta de Claude Code de quien abrió el editor.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { exigirCarpetaPropia, exigirNoEnlace } from './seguro.mjs';

const SERVIDOR = fileURLToPath(new URL('../../mcp/editor.mjs', import.meta.url));
const LIMITE_MS = 10 * 60 * 1000;
const SESION_VALIDA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Herramientas que el asistente puede usar sin preguntar (editor_open no: ya está abierto).
const HERRAMIENTAS = [
  'timeline_read', 'voice_words', 'clip_update', 'clip_split', 'clip_move', 'clip_add', 'clip_remove',
  'voice_add', 'voice_update', 'voice_split', 'voice_remove', 'replacements_set', 'voice_settings', 'render', 'frame_capture',
  'template_list', 'template_add', 'template_update', 'brand_settings',
].map((h) => `mcp__editor__${h}`);

const INSTRUCCIONES = [
  'Eres el asistente del editor de video de Tutorial Studio. La persona tiene abierto el editor y ve en vivo cada cambio que haces.',
  'Solo puedes usar las herramientas del servidor "editor". El proyecto es la carpeta actual: pasa siempre project = ".".',
  'Antes de cambiar algo, llama a timeline_read. Cada cambio pide la revision de la respuesta anterior; si falla porque cambió, vuelve a leer.',
  'Los tiempos de la toma (start, end, at de los clips) son segundos de video/<escena>.mp4; los de la voz (start, end, at de las voces) son segundos de audio/<escena>.mp3. Corta la voz en el hueco entre dos palabras (voice_words).',
  'No necesitas armar el video: la persona lo ve en vivo. Usa frame_capture con scene y take_time si necesitas mirar una toma. Arma el video final (render con draft=false) solo si te lo piden.',
  'Para una apertura, la portada de un capítulo, un mensaje o un cierre usa una plantilla de motion: template_list da las plantillas y sus campos, template_add la agrega y template_update cambia sus textos o su duración. Se dibujan con la marca del proyecto (brand_settings). Para mirar una, frame_capture con clip y clip_time.',
  'Puedes cambiar cómo suena la voz (voz, velocidad, expresión, estabilidad) con voice_settings. No puedes generar el audio ni grabar tomas: para la voz nueva, pide a la persona que pulse «Generar la voz de nuevo» en el editor (gasta créditos).',
  'Responde en español, en dos o tres frases cortas, diciendo qué cambiaste.',
].join('\n');

// Busca el ejecutable de Claude Code en el PATH (o el que diga TUTORIAL_STUDIO_CLAUDE).
export function buscarClaude() {
  const propio = (process.env.TUTORIAL_STUDIO_CLAUDE || '').trim();
  if (propio) return existsSync(propio) ? propio : null;
  const nombres = process.platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude'];
  for (const dir of String(process.env.PATH || '').split(delimiter).filter(Boolean)) {
    for (const n of nombres) {
      const p = join(dir, n);
      if (existsSync(p)) return p;
    }
  }
  return null;
}

// cmd.exe necesita cada argumento entre comillas; ninguno lleva texto de la persona.
const comillasCmd = (a) => `"${String(a).replace(/"/g, '""')}"`;

// Resume en una línea lo que hizo una herramienta, para el panel.
function resumenHerramienta(nombre, entrada = {}) {
  const corto = nombre.replace(/^mcp__editor__/, '');
  const que = entrada.id || entrada.scene || entrada.template || '';
  return { herramienta: corto, detalle: que ? String(que).slice(0, 60) : '' };
}

// Lanza el pedido. alEvento recibe objetos { tipo, ... } a medida que llegan:
//   inicio { sesion } · texto { texto } · herramienta { herramienta, detalle }
//   error { texto } · fin { ok, texto, sesion, costo }
// Devuelve { parar }.
export function pedirAlAsistente({ raiz, trabajo, pedido, contexto, sesion, modelo }, alEvento) {
  const claude = buscarClaude();
  if (!claude) {
    alEvento({ tipo: 'fin', ok: false, texto: 'No encontré Claude Code (claude) en este equipo. Instálalo o indica su ruta en TUTORIAL_STUDIO_CLAUDE.' });
    return { parar() {} };
  }
  mkdirSync(trabajo, { recursive: true });
  exigirCarpetaPropia(raiz, trabajo);
  const config = join(trabajo, 'asistente-mcp.json');
  exigirNoEnlace(config);
  writeFileSync(config, JSON.stringify({ mcpServers: { editor: { command: process.execPath, args: [SERVIDOR] } } }, null, 2));

  const args = [
    '-p', '--output-format', 'stream-json', '--verbose',
    '--tools', '',
    '--strict-mcp-config', '--mcp-config', config,
    '--allowedTools', HERRAMIENTAS.join(','),
    '--append-system-prompt', INSTRUCCIONES,
  ];
  if (sesion && SESION_VALIDA.test(sesion)) args.push('--resume', sesion);
  if (modelo && /^[a-z0-9.\-[\]]{1,60}$/i.test(modelo)) args.push('--model', modelo);

  const comoCmd = /\.cmd$/i.test(claude);
  const p = comoCmd
    ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', [claude, ...args].map(comillasCmd).join(' ')], { cwd: raiz, windowsVerbatimArguments: true, stdio: ['pipe', 'pipe', 'pipe'] })
    : spawn(claude, args, { cwd: raiz, stdio: ['pipe', 'pipe', 'pipe'] });

  let terminado = false;
  let ultimo = '';
  let sesionNueva = sesion || null;
  let errores = '';
  const terminar = (ev) => {
    if (terminado) return;
    terminado = true;
    clearTimeout(limite);
    alEvento(ev);
  };
  const limite = setTimeout(() => { parar(); terminar({ tipo: 'fin', ok: false, texto: 'El asistente tardó más de diez minutos y se detuvo.', sesion: sesionNueva }); }, LIMITE_MS);

  let resto = '';
  p.stdout.on('data', (d) => {
    resto += d;
    let i;
    while ((i = resto.indexOf('\n')) >= 0) {
      const linea = resto.slice(0, i).trim();
      resto = resto.slice(i + 1);
      if (!linea) continue;
      let m;
      try { m = JSON.parse(linea); } catch { continue; }
      if (m.session_id) sesionNueva = m.session_id;
      if (m.type === 'system' && m.subtype === 'init') alEvento({ tipo: 'inicio', sesion: sesionNueva });
      else if (m.type === 'assistant' && m.message && Array.isArray(m.message.content)) {
        for (const parte of m.message.content) {
          if (parte.type === 'text' && parte.text.trim()) { ultimo = parte.text.trim(); alEvento({ tipo: 'texto', texto: ultimo }); }
          if (parte.type === 'tool_use') alEvento({ tipo: 'herramienta', ...resumenHerramienta(parte.name, parte.input) });
        }
      } else if (m.type === 'result') {
        terminar({
          tipo: 'fin', ok: !m.is_error, sesion: sesionNueva,
          texto: (typeof m.result === 'string' && m.result.trim()) || ultimo || (m.is_error ? 'El asistente no pudo terminar.' : 'Listo.'),
          costo: typeof m.total_cost_usd === 'number' ? m.total_cost_usd : null,
        });
      }
    }
  });
  p.stderr.on('data', (d) => { errores = (errores + d).slice(-2000); });
  p.on('error', (e) => terminar({ tipo: 'fin', ok: false, texto: 'No se pudo abrir Claude Code: ' + e.message }));
  p.on('close', (codigo) => terminar({
    tipo: 'fin', ok: codigo === 0, sesion: sesionNueva,
    texto: codigo === 0 ? (ultimo || 'Listo.') : ('Claude Code terminó con error' + (errores.trim() ? ': ' + errores.trim().split('\n').slice(-3).join(' ') : '.')),
  }));

  // El pedido y el contexto van por stdin.
  p.stdin.end(contexto ? `${pedido}\n\n(Contexto del editor: ${contexto})` : pedido);

  function parar() {
    if (p.exitCode !== null || p.killed) return;
    if (process.platform === 'win32' && p.pid) spawn('taskkill', ['/pid', String(p.pid), '/t', '/f'], { stdio: 'ignore' });
    else p.kill('SIGTERM');
  }
  return {
    parar() {
      parar();
      terminar({ tipo: 'fin', ok: false, texto: 'Detenido.', sesion: sesionNueva });
    },
  };
}

export const herramientasDelAsistente = HERRAMIENTAS;
