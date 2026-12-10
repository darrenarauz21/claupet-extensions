#!/usr/bin/env node
// verificar-voz.mjs — revisa que una toma de voz diga exactamente el guion antes de
// animar o ensamblar con ella. Nació de un "píldora que… que viaja" que ElevenLabs
// metió en una toma y nadie notó hasta escuchar el video.
//
//   node verificar-voz.mjs <toma.mp3> [<otra.mp3> …] [--transcribir] [--idioma es]
//                          [--alineacion <json>] [--recortes <carpeta>]
//   node verificar-voz.mjs <carpeta>  [--transcribir] …
//
// Varios .mp3 son TOMAS de la misma narración: se comparan y se recomienda una.
// Una carpeta es un proyecto de /tutorial (audio/<id>.mp3 + .json por escena): cada
// audio se revisa por su cuenta, sin compararlos entre sí.
//
// Cada toma necesita su alineación: el .json con el mismo nombre que el .mp3 (así lo
// deja generar_narracion), o --alineacion si se revisa una sola toma. Formatos en
// lib/narracion.mjs.
//
// Tres pruebas:
//   1. Voz sin palabra (ERROR): tramos con voz donde la alineación no tiene ninguna
//      palabra. Así aparece una palabra repetida o agregada: la alineación es la del
//      texto que se pidió, y lo que la voz dijo de más queda fuera de ella.
//   2. Palabra sin voz (ERROR): una palabra alineada sobre silencio; la voz se la saltó.
//   3. Transcripción (REVISAR, solo con --transcribir): Whisper escucha la toma y se
//      compara con el texto. Encuentra palabras cambiadas. Sola no basta: Whisper une
//      las repeticiones, y en el caso del "que… que" transcribió un solo "que". Además
//      puede equivocarse, así que lo que marca se escucha antes de descartar la toma.
//      Usa el CLI de HyperFrames (lo instala preparar-animado.mjs); la primera vez baja
//      el modelo de Whisper.
//
// De cada hallazgo deja un recorte en <carpeta>/revision/ (por defecto, junto al audio)
// para escucharlo en segundos en vez de oír toda la toma.
//
// Con varias tomas recomienda una: primero las que no tienen errores; entre ellas, la
// de mejor pausa entre párrafos, que es donde caen los cortes de escena.
// Sale con 0 si al menos una toma pasa sin errores, 1 si ninguna, 2 por error de uso.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { HYPERFRAMES_VERSION, resolverFfmpeg } from './lib/entorno.mjs';
import { leerNarracion, normalizar, pausasEntreParrafos } from './lib/narracion.mjs';

const RUIDO_DB = -38;        // la voz de ElevenLabs va de -16 a -26 dB; el silencio entre frases, bajo -45
const SILENCIO_MIN = 0.06;   // s: silencios más cortos no cuentan
const MARGEN = 0.04;         // s de holgura alrededor de cada palabra alineada
const VOZ_EXTRA_MIN = 0.06;  // s de voz fuera de toda palabra para marcar ERROR (el "que" repetido duraba 0.19 s)
const MUDA_MIN = 0.8;        // fracción de una palabra sobre silencio para darla por omitida
const PAUSA_CORTA = 0.2;     // s: una pausa entre párrafos menor deja el corte de escena pegado a una palabra
const CONTEXTO = 0.8;        // s de audio antes y después en cada recorte

function leerArgs(argv) {
  const a = { tomas: [], transcribir: false, idioma: 'es' };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--transcribir') a.transcribir = true;
    else if (k === '--idioma') a.idioma = argv[++i];
    else if (k === '--alineacion') a.alineacion = argv[++i];
    else if (k === '--recortes') a.recortes = argv[++i];
    else if (k.startsWith('--')) throw new Error('argumento desconocido: ' + k);
    else a.tomas.push(k);
  }
  if (!a.tomas.length) throw new Error('uso: node verificar-voz.mjs <toma.mp3> [<otra.mp3> …] | <carpeta> [--transcribir] [--idioma es] [--alineacion <json>] [--recortes <carpeta>]');
  // una carpeta: cada .mp3 que tenga su .json al lado es una escena
  a.escenas = a.tomas.some((t) => existsSync(t) && statSync(t).isDirectory());
  if (a.escenas) {
    a.tomas = a.tomas.flatMap((t) => (existsSync(t) && statSync(t).isDirectory()
      ? readdirSync(t).filter((f) => f.toLowerCase().endsWith('.mp3') && existsSync(join(t, basename(f, extname(f)) + '.json')))
        .sort().map((f) => join(t, f))
      : [t]));
    if (!a.tomas.length) throw new Error('la carpeta no tiene ningún .mp3 con su .json al lado');
  }
  if (a.alineacion && a.tomas.length > 1) throw new Error('--alineacion sirve para una sola toma; con varias, cada .mp3 lleva su .json al lado');
  return a;
}

// Duración y silencios del audio, con silencedetect.
function analizar(ff, audio) {
  const r = spawnSync(ff, ['-hide_banner', '-nostats', '-i', audio, '-af',
    `silencedetect=noise=${RUIDO_DB}dB:d=${SILENCIO_MIN}`, '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error('ffmpeg no pudo leer ' + audio + ':\n' + String(r.stderr || r.error || '').trim().slice(-600));
  const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(r.stderr);
  const duracion = d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + parseFloat(d[3]) : null;
  const silencios = [];
  let ini = null;
  for (const linea of String(r.stderr).split(/\r?\n/)) {
    let m = /silence_start: (-?[\d.]+)/.exec(linea);
    if (m) { ini = Math.max(0, Number(m[1])); continue; }
    m = /silence_end: ([\d.]+)/.exec(linea);
    if (m && ini !== null) { silencios.push([ini, Number(m[1])]); ini = null; }
  }
  if (ini !== null && duracion) silencios.push([ini, duracion]);
  return { duracion, silencios };
}

function tramosConVoz(silencios, duracion) {
  const voz = [];
  let t = 0;
  for (const [a, b] of silencios) {
    if (a > t + 0.02) voz.push([t, a]);
    t = Math.max(t, b);
  }
  if (duracion > t + 0.02) voz.push([t, duracion]);
  return voz;
}

const cubre = (palabras, t) => palabras.some((p) => t >= p.ini - MARGEN && t <= p.fin + MARGEN);

// Prueba 1: voz que no cae sobre ninguna palabra alineada.
function vozSinPalabra(voz, palabras) {
  const hallazgos = [];
  for (const [a, b] of voz) {
    let ini = null;
    for (let t = a; t <= b + 1e-9; t += 0.01) {
      const libre = !cubre(palabras, t);
      if (libre && ini === null) ini = t;
      if ((!libre || t + 0.01 > b) && ini !== null) {
        const fin = libre ? t : t - 0.01;
        if (fin - ini >= VOZ_EXTRA_MIN) {
          const antes = palabras.filter((p) => p.fin <= ini + MARGEN).pop();
          const despues = palabras.find((p) => p.ini >= fin - MARGEN);
          hallazgos.push({
            nivel: 'ERROR', tipo: 'voz-extra', ini, fin,
            detalle: `voz donde el guion no tiene palabras, entre «${antes ? antes.texto : '(inicio)'}» y «${despues ? despues.texto : '(final)'}»: ¿una palabra repetida o agregada?`,
          });
        }
        ini = null;
      }
    }
  }
  return hallazgos;
}

// Prueba 2: palabras alineadas sobre silencio.
function palabrasSinVoz(palabras, silencios) {
  const hallazgos = [];
  for (const p of palabras) {
    const dur = p.fin - p.ini;
    if (dur <= 0.02) continue;
    const enSilencio = silencios.reduce((s, [a, b]) => s + Math.max(0, Math.min(b, p.fin) - Math.max(a, p.ini)), 0);
    if (enSilencio / dur >= MUDA_MIN) {
      hallazgos.push({ nivel: 'ERROR', tipo: 'palabra-muda', ini: p.ini, fin: p.fin,
        detalle: `«${p.texto}» está alineada sobre silencio: ¿la voz se la saltó?` });
    }
  }
  return hallazgos;
}

// ---- Prueba 3: transcripción ------------------------------------------------------

const UNIDADES = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once',
  'doce', 'trece', 'catorce', 'quince', 'dieciseis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiuno',
  'veintidos', 'veintitres', 'veinticuatro', 'veinticinco', 'veintiseis', 'veintisiete', 'veintiocho', 'veintinueve'];
const DECENAS = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const CENTENAS = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos',
  'setecientos', 'ochocientos', 'novecientos'];

function hasta999(n) {
  if (n === 100) return 'cien';
  const partes = [];
  if (n >= 100) partes.push(CENTENAS[Math.floor(n / 100)]);
  const r = n % 100;
  if (r) partes.push(r < 30 ? UNIDADES[r] : DECENAS[Math.floor(r / 10)] + (r % 10 ? ' y ' + UNIDADES[r % 10] : ''));
  return partes.join(' ');
}

// Whisper escribe "1941" donde el guion dice "mil novecientos cuarenta y uno" (así se
// le pide a ElevenLabs que lo pronuncie): para comparar, las cifras pasan a palabras.
export function numeroEnPalabras(n) {
  if (n === 0) return 'cero';
  if (!(n < 1e6)) return null;
  const miles = Math.floor(n / 1000);
  const resto = n % 1000;
  const partes = [];
  if (miles === 1) partes.push('mil');
  else if (miles) partes.push(hasta999(miles).replace(/uno$/, 'un') + ' mil');
  if (resto) partes.push(hasta999(resto));
  return partes.join(' ');
}

function fichas(palabras, idioma) {
  const salida = [];
  for (const p of palabras) {
    for (const trozo of String(p.texto).split(/[\s\-‐–—]+/)) {
      const n = normalizar(trozo);
      if (!n) continue;
      const enLetras = idioma === 'es' && /^\d+$/.test(n) ? numeroEnPalabras(Number(n)) : null;
      for (const f of enLetras ? enLetras.split(' ') : [n]) salida.push({ f, p });
    }
  }
  return salida;
}

function transcribir(audio, idioma) {
  const tmp = mkdtempSync(join(tmpdir(), 'verificar-voz-'));
  const args = ['--yes', 'hyperframes@' + HYPERFRAMES_VERSION, 'transcribe', resolve(audio), '--dir', tmp,
    '--model', idioma === 'en' ? 'small.en' : 'small', '--language', idioma, '--json'];
  const correr = () => (process.platform === 'win32'
    ? spawnSync(['npx', ...args.map((x) => (/\s/.test(x) ? `"${x}"` : x))].join(' '), { encoding: 'utf8', shell: true, maxBuffer: 64 << 20 })
    : spawnSync('npx', args, { encoding: 'utf8', maxBuffer: 64 << 20 }));
  try {
    let res = null;
    // La primera vez instala el motor de Whisper y a veces responde "no disponible": se reintenta una vez.
    for (let intento = 0; intento < 2; intento++) {
      const r = correr();
      const linea = String(r.stdout || '').trim().split(/\r?\n/).reverse().find((l) => l.startsWith('{'));
      try { res = linea ? JSON.parse(linea) : null; } catch { res = null; }
      if (res && res.ok) break;
      if (!res || res.reason !== 'whisper_unavailable') {
        return { error: (res && (res.reason || res.error?.message)) || String(r.stderr || r.error || '').trim().split('\n').pop() || 'falló' };
      }
    }
    if (!res || !res.ok) return { error: 'Whisper no está disponible: ' + (res?.install || 'corre preparar-animado.mjs') };
    const palabras = JSON.parse(readFileSync(res.transcriptPath, 'utf8'))
      .map((w) => ({ texto: w.text, ini: w.start, fin: w.end }));
    return { palabras };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// Diferencia mínima (por subsecuencia común más larga) entre el guion y lo que se oyó.
function compararTranscripcion(guion, oido, idioma) {
  const g = fichas(guion, idioma);
  const o = fichas(oido, idioma);
  const n = g.length;
  const m = o.length;
  const lcs = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) lcs[i][j] = g[i].f === o[j].f ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  }
  // tramos de diferencias, con la ficha igual de antes y la de después como contexto
  const tramos = [];
  let actual = null;
  let previa = null;
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && g[i].f === o[j].f) {
      if (actual) { actual.despues = g[i]; tramos.push(actual); actual = null; }
      previa = g[i]; i++; j++;
    } else {
      if (!actual) actual = { faltan: [], sobran: [], antes: previa, despues: null };
      if (j < m && (i >= n || lcs[i][j + 1] >= lcs[i + 1][j])) actual.sobran.push(o[j++]);
      else actual.faltan.push(g[i++]);
    }
  }
  if (actual) tramos.push(actual);

  const hallazgos = [];
  for (const t of tramos) {
    // Whisper a veces junta o separa palabras ("latiroides"): si las letras coinciden, no es un error.
    if (t.faltan.map((x) => x.f).join('') === t.sobran.map((x) => x.f).join('')) continue;
    const refs = [...t.sobran.map((x) => x.p), ...t.faltan.map((x) => x.p)];
    const ctx = (lista) => [t.antes?.p.texto, ...lista, t.despues?.p.texto].filter(Boolean).join(' ');
    hallazgos.push({
      nivel: 'REVISAR', tipo: 'transcripcion',
      ini: Math.min(...refs.map((p) => p.ini)), fin: Math.max(...refs.map((p) => p.fin)),
      detalle: `se oyó «${ctx(t.sobran.map((x) => x.f))}» y el guion dice «${ctx(t.faltan.map((x) => x.f))}»`,
    });
  }
  return hallazgos;
}

// ---- Recortes e informe -----------------------------------------------------------

function recortar(ff, audio, hallazgos, carpeta) {
  const base = basename(audio, extname(audio));
  mkdirSync(carpeta, { recursive: true });
  for (const f of readdirSync(carpeta)) if (f.startsWith(base + '-') && f.endsWith('.mp3')) unlinkSync(join(carpeta, f));
  hallazgos.forEach((h, k) => {
    const nombre = `${base}-${String(k + 1).padStart(2, '0')}-${h.ini.toFixed(1)}s-${h.tipo}.mp3`;
    const r = spawnSync(ff, ['-hide_banner', '-loglevel', 'error', '-y', '-ss', Math.max(0, h.ini - CONTEXTO).toFixed(3),
      '-to', (h.fin + CONTEXTO).toFixed(3), '-i', audio, '-c:a', 'libmp3lame', '-q:a', '4', join(carpeta, nombre)], { encoding: 'utf8' });
    if (r.status === 0) h.recorte = join(carpeta, nombre);
  });
}

function verificarToma(ff, audio, alineacion, op) {
  if (!existsSync(audio)) throw new Error('no existe ' + audio);
  if (!existsSync(alineacion)) throw new Error(`falta la alineación de ${audio}: se esperaba ${alineacion}`);
  const narr = leerNarracion(alineacion);
  const { duracion, silencios } = analizar(ff, audio);
  const dur = duracion ?? narr.duracion;
  const hallazgos = [
    ...vozSinPalabra(tramosConVoz(silencios, dur), narr.palabras),
    ...palabrasSinVoz(narr.palabras, silencios),
  ];
  let nota = null;
  if (op.transcribir) {
    const t = transcribir(audio, op.idioma);
    if (t.error) nota = 'sin transcripción: ' + t.error;
    else hallazgos.push(...compararTranscripcion(narr.palabras, t.palabras, op.idioma));
  }
  hallazgos.sort((a, b) => a.ini - b.ini);
  if (hallazgos.length) recortar(ff, audio, hallazgos, op.recortes ? resolve(op.recortes) : join(dirname(audio), 'revision'));
  const pausas = pausasEntreParrafos(narr);
  return {
    audio, narr, dur, hallazgos, nota,
    errores: hallazgos.filter((h) => h.nivel === 'ERROR').length,
    revisar: hallazgos.filter((h) => h.nivel === 'REVISAR').length,
    pausaMin: pausas.length ? Math.min(...pausas.map((p) => p.dur)) : null,
  };
}

function imprimir(r) {
  const pausa = r.pausaMin === null ? '' : ` · pausa mínima entre párrafos ${r.pausaMin.toFixed(2)} s`;
  console.log(`\n== ${r.audio} · ${r.dur.toFixed(1)} s · ${r.narr.palabras.length} palabras · ${r.narr.parrafos} párrafos${pausa}`);
  for (const h of r.hallazgos) {
    const cuando = h.fin - h.ini >= 0.05 ? `${h.ini.toFixed(2)}-${h.fin.toFixed(2)} s` : `${h.ini.toFixed(2)} s`;
    console.log(`  ${h.nivel.padEnd(8)} ${cuando.padEnd(13)} ${h.detalle}`);
    if (h.recorte) console.log(`  ${''.padEnd(8)} ${''.padEnd(13)} escuchar: ${relative(process.cwd(), h.recorte)}`);
  }
  if (!r.hallazgos.length) console.log('  OK       dice el guion: sin voz de más ni palabras saltadas');
  if (r.pausaMin !== null && r.pausaMin < PAUSA_CORTA) {
    console.log(`  AVISO    la pausa entre párrafos más corta es de ${r.pausaMin.toFixed(2)} s: ese corte de escena cae casi pegado a una palabra`);
  }
  if (r.nota) console.log('  NOTA     ' + r.nota);
}

function main() {
  const op = leerArgs(process.argv.slice(2));
  const ff = resolverFfmpeg();
  if (!ff) throw new Error('no hay ffmpeg usable: corre primero preparar.mjs');

  const resultados = op.tomas.map((audio) => verificarToma(ff.bin, audio,
    op.alineacion || join(dirname(audio), basename(audio, extname(audio)) + '.json'), op));
  resultados.forEach(imprimir);

  const pasan = resultados.filter((r) => r.errores === 0);
  if (op.escenas) {
    const fallan = resultados.filter((r) => r.errores);
    console.log(fallan.length
      ? `\n${fallan.length} de ${resultados.length} escenas tienen errores: regenera su voz (${fallan.map((r) => basename(r.audio)).join(', ')})`
      : `\nLas ${resultados.length} escenas dicen su guion.`);
    return fallan.length ? 1 : 0;
  }
  if (resultados.length > 1) {
    const orden = [...resultados].sort((a, b) => (a.errores - b.errores)
      || ((b.pausaMin ?? 0) - (a.pausaMin ?? 0)) || (a.revisar - b.revisar));
    console.log('\n' + 'toma'.padEnd(35) + 'errores  revisar  pausa mín.  duración');
    for (const r of orden) {
      const marca = r === orden[0] && r.errores === 0 ? '  ← recomendada' : '';
      console.log(basename(r.audio).padEnd(35) + String(r.errores).padEnd(9) + String(r.revisar).padEnd(9)
        + (r.pausaMin === null ? '—' : r.pausaMin.toFixed(2) + ' s').padEnd(12) + r.dur.toFixed(1) + ' s' + marca);
    }
  }
  if (!pasan.length) console.log('\nNinguna toma pasa: regenera la voz (y vuelve a verificar).');
  else if (pasan.some((r) => r.revisar)) console.log('\nEscucha los recortes REVISAR de la toma que vayas a usar: Whisper también se equivoca.');
  return pasan.length ? 0 : 1;
}

try {
  process.exit(main());
} catch (e) {
  console.error('verificar-voz: ' + (e.message || e));
  process.exit(2);
}
