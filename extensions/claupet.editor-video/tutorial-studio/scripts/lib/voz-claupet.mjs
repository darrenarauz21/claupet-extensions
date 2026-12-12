// voz-claupet.mjs — la narración con la voz de Claupet, en este equipo y sin costo.
//
// Claupet le da a la extensión su propia ruta en CLAUPET_EXE (si la extensión
// tiene el permiso "voice"). `Claupet.exe --narrate trabajos.json` escribe un WAV
// y un JSON con las palabras del texto y el tiempo de cada una (Whisper las ubica
// en el audio). Aquí el WAV pasa a MP3 y las palabras, a la misma alineación por
// carácter que deja ElevenLabs: el resto del editor no distingue de dónde vino.

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { resolverFfmpeg } from './entorno.mjs';

export const VOCES_CLAUPET = [
  { id: 'F4', nombre: 'Claupet, femenina', categoria: 'claupet', idiomas: [], etiquetas: {} },
  { id: 'M1', nombre: 'Claupet, masculina', categoria: 'claupet', idiomas: [], etiquetas: {} },
];
export const VOZ_CLAUPET_POR_DEFECTO = 'F4';

export class ErrorClaupet extends Error {}

export const esVozClaupet = (id) => VOCES_CLAUPET.some((v) => v.id === id);
export const exeClaupet = () => {
  const exe = (process.env.CLAUPET_EXE || '').trim();
  return exe && isAbsolute(exe) && existsSync(exe) ? exe : '';
};
export const hayClaupet = () => !!exeClaupet();

// La alineación por carácter ({ characters, character_start_times_seconds,
// character_end_times_seconds }) a partir de las palabras del texto con su
// tiempo. Cada palabra reparte su tramo entre sus letras; los espacios y saltos
// de línea van del fin de una palabra al inicio de la siguiente.
export function alineacionDesdePalabras(texto, palabras) {
  const characters = [...texto];
  const ini = new Array(characters.length).fill(0);
  const fin = new Array(characters.length).fill(0);
  const tramos = [];
  for (let i = 0, k = -1; i < characters.length; i++) {
    const blanco = /\s/.test(characters[i]);
    if (!blanco && (i === 0 || /\s/.test(characters[i - 1]))) tramos.push({ desde: i, hasta: i, k: ++k });
    if (!blanco) tramos[tramos.length - 1].hasta = i;
  }
  if (tramos.length !== palabras.length) {
    throw new ErrorClaupet(`el texto tiene ${tramos.length} palabras y Claupet devolvió ${palabras.length}`);
  }
  let anterior = 0;
  let t = 0;
  for (let i = 0; i < characters.length; i++) {
    const tramo = tramos[t];
    if (!tramo || i < tramo.desde) {
      const siguiente = tramo ? palabras[tramo.k].start : anterior;
      ini[i] = anterior;
      fin[i] = Math.max(anterior, siguiente);
      continue;
    }
    const p = palabras[tramo.k];
    const largo = tramo.hasta - tramo.desde + 1;
    const j = i - tramo.desde;
    ini[i] = p.start + ((p.end - p.start) * j) / largo;
    fin[i] = p.start + ((p.end - p.start) * (j + 1)) / largo;
    if (i === tramo.hasta) { anterior = p.end; t++; }
  }
  const r = (x) => Math.round(x * 1000) / 1000;
  return { characters, character_start_times_seconds: ini.map(r), character_end_times_seconds: fin.map(r) };
}

function correr(bin, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let salida = '';
    let errores = '';
    p.stdout.on('data', (d) => { salida += d; });
    p.stderr.on('data', (d) => { errores += d; });
    p.on('error', reject);
    p.on('close', (codigo) => resolve({ codigo, salida, errores }));
  });
}

// Genera la voz y escribe <salida>.mp3 y <salida>.json ({ texto, motor, voice_id,
// duracion, alineado, alignment }), como generarNarracion de elevenlabs.mjs.
// velocidad (0.7 a 1.2) se aplica al pasar a MP3; la voz de Claupet no tiene
// estabilidad ni estilo. idioma: el del texto; sin él, el de Claupet.
export async function generarNarracionClaupet(a) {
  if (!a.texto || !a.texto.trim()) throw new ErrorClaupet('El texto está vacío.');
  if (!a.salida || !isAbsolute(a.salida) || !/\.mp3$/i.test(a.salida)) throw new ErrorClaupet('"salida" debe ser una ruta absoluta terminada en .mp3');
  const exe = exeClaupet();
  if (!exe) throw new ErrorClaupet('La voz de Claupet solo está disponible dentro de Claupet, con el permiso de voz de la extensión.');
  const ffmpeg = resolverFfmpeg();
  if (!ffmpeg) throw new ErrorClaupet('Falta ffmpeg para pasar la voz a MP3: corra preparar.mjs.');
  const voz = a.voice_id || VOZ_CLAUPET_POR_DEFECTO;
  if (!esVozClaupet(voz)) throw new ErrorClaupet(`"${voz}" no es una voz de Claupet (F4 o M1).`);
  const velocidad = Number.isFinite(a.velocidad) ? Math.min(1.2, Math.max(0.7, a.velocidad)) : 1;
  const idioma = a.idioma || process.env.CLAUPET_LANGUAGE || undefined;

  const temporal = mkdtempSync(join(tmpdir(), 'voz-claupet-'));
  try {
    const wav = join(temporal, 'voz.wav');
    const trabajos = join(temporal, 'trabajos.json');
    writeFileSync(trabajos, JSON.stringify({ voice: voz, language: idioma, jobs: [{ text: a.texto, out: wav }] }));
    const r = await correr(exe, ['--narrate', trabajos]);
    const lineas = r.salida.split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    const fallo = lineas.find((l) => l.error);
    if (r.codigo !== 0 || fallo || !existsSync(wav)) {
      throw new ErrorClaupet(`Claupet no pudo generar la voz: ${fallo?.error || r.errores.trim() || 'salió con ' + r.codigo}`);
    }
    const narracion = JSON.parse(readFileSync(join(temporal, 'voz.json'), 'utf8'));
    const escala = 1 / velocidad;
    const palabras = narracion.words.map((w) => ({ text: w.text, start: w.start * escala, end: w.end * escala }));
    const alignment = alineacionDesdePalabras(a.texto, palabras);
    const duracion = Math.round(narracion.duracion * escala * 1000) / 1000;

    mkdirSync(dirname(a.salida), { recursive: true });
    const json = a.salida.replace(/\.mp3$/i, '.json');
    const sufijo = '.' + randomBytes(5).toString('hex') + '.tmp';
    const filtros = velocidad === 1 ? [] : ['-af', `atempo=${velocidad}`];
    const c = await correr(ffmpeg.bin, ['-hide_banner', '-loglevel', 'error', '-y', '-i', wav, ...filtros, '-c:a', 'libmp3lame', '-q:a', '2', '-f', 'mp3', a.salida + sufijo]);
    if (c.codigo !== 0) { rmSync(a.salida + sufijo, { force: true }); throw new ErrorClaupet(`ffmpeg no pudo pasar la voz a MP3: ${c.errores.trim().slice(0, 400)}`); }
    writeFileSync(json + sufijo, JSON.stringify({
      texto: a.texto, motor: 'claupet', voice_id: voz, idioma: narracion.idioma, velocidad, duracion,
      alineado: narracion.alineado, alignment,
    }, null, 2), { flag: 'wx' });
    renameSync(a.salida + sufijo, a.salida);
    renameSync(json + sufijo, json);
    return { salida: a.salida, json, duracion, voz, modelo: 'claupet', caracteres: a.texto.length, alineado: narracion.alineado };
  } finally {
    rmSync(temporal, { recursive: true, force: true });
  }
}
