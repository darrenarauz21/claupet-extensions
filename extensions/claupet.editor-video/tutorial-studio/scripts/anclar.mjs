#!/usr/bin/env node
// anclar.mjs — ata un proyecto de HyperFrames (/animado) a su narración: cortes de
// escena, duraciones del montaje y el tiempo de cada palabra dentro de cada escena.
// Las animaciones se anclan a FRASES ("entra cuando dice «lo ataca»"), no a segundos:
// cambiar de toma o regenerar la voz es volver a correr este script.
//
//   node anclar.mjs --proyecto <dir> [--narracion assets/audio/narracion.json] [--cola 0.7]
//
// Qué hace:
//   1. Lee la narración (formatos en lib/narracion.mjs). Cada párrafo es una escena.
//   2. Corta en la mitad de cada pausa entre párrafos y lo guarda en cortes.json.
//   3. En index.html pone data-start y data-duration en cada escena (los anfitriones con
//      data-track-kind="graphics", en orden), y la duración de la raíz, del <audio> de la
//      narración y de la pista de subtítulos (data-track-kind="captions").
//   4. En cada escena reescribe el bloque entre "// ANCLAS:INICIO" y "// ANCLAS:FIN":
//        DUR                   duración de la escena
//        PALABRAS              [texto, inicio, fin] relativos al inicio de la escena
//        ancla(frase, vez)     segundo en que empieza la frase (vez: cuál aparición, 1 por defecto)
//        anclaFin(frase, vez)  segundo en que termina
//      En la pista de subtítulos PALABRAS es la narración completa, en tiempo absoluto.
//      Si una escena no tiene el bloque, se agrega al principio de su función.
//
// Una frase que no está en la narración de su escena hace fallar la escena al cargar,
// y el check de HyperFrames lo muestra como error de runtime con la frase.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { calcularCortes, leerNarracion, pausasEntreParrafos, redondear } from './lib/narracion.mjs';

const INICIO = '// ANCLAS:INICIO';
const FIN = '// ANCLAS:FIN';

// Lo que va dentro de cada escena, después de DUR y PALABRAS.
const AYUDA = String.raw`const _pal = (s) => String(s).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^\p{L}\p{N}]+/gu, "");
const _frase = (f) => String(f).split(/\s+/).map(_pal).filter(Boolean);
function _buscar(frase, vez) {
  const f = _frase(frase);
  let n = 0;
  for (let i = 0; i + f.length <= PALABRAS.length; i++) {
    if (f.every((w, k) => _pal(PALABRAS[i + k][0]) === w) && ++n === (vez || 1)) return i;
  }
  throw new Error('ancla: "' + frase + '"' + (vez > 1 ? " (vez " + vez + ")" : "") + " no está en la narración de esta escena");
}
const ancla = (frase, vez) => PALABRAS[_buscar(frase, vez)][1];
const anclaFin = (frase, vez) => PALABRAS[_buscar(frase, vez) + _frase(frase).length - 1][2];`;

function leerArgs(argv) {
  const a = { narracion: 'assets/audio/narracion.json', cola: 0.7 };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--proyecto') a.proyecto = argv[++i];
    else if (k === '--narracion') a.narracion = argv[++i];
    else if (k === '--cola') a.cola = Number(argv[++i]);
    else throw new Error('argumento desconocido: ' + k);
  }
  if (!a.proyecto) throw new Error('uso: node anclar.mjs --proyecto <dir> [--narracion assets/audio/narracion.json] [--cola 0.7]');
  if (!(a.cola >= 0)) throw new Error('--cola debe ser un número de segundos');
  return a;
}

const num = (x) => String(redondear(x));
const atributo = (etiqueta, nombre) => (new RegExp(`\\s${nombre}="([^"]*)"`).exec(etiqueta) || [])[1];

function ponerAtributo(etiqueta, nombre, valor) {
  const re = new RegExp(`(\\s${nombre}=")[^"]*(")`);
  if (re.test(etiqueta)) return etiqueta.replace(re, (_, a, b) => a + valor + b);
  return etiqueta.replace(/\s*\/?>$/, (cierre) => ` ${nombre}="${valor}"${cierre}`);
}

function reemplazarEtiqueta(html, vieja, nueva) {
  const i = html.indexOf(vieja);
  if (i < 0) throw new Error('no se encontró en index.html: ' + vieja.slice(0, 80));
  return html.slice(0, i) + nueva + html.slice(i + vieja.length);
}

function escribirBloque(archivo, dur, palabras) {
  let s = readFileSync(archivo, 'utf8');
  const lineas = (sangria) => [
    `${INICIO}: lo escribe anclar.mjs a partir de la narración. No se edita a mano.`,
    `const DUR = ${num(dur)};`,
    `const PALABRAS = ${JSON.stringify(palabras)};`,
    ...AYUDA.split('\n'),
    FIN,
  ].map((l) => sangria + l).join('\n');

  const i = s.indexOf(INICIO);
  if (i >= 0) {
    const j = s.indexOf(FIN, i);
    if (j < 0) throw new Error(`${archivo}: tiene "${INICIO}" pero no "${FIN}"`);
    const iniLinea = s.lastIndexOf('\n', i) + 1;
    const finLinea = s.indexOf('\n', j);
    const sangria = s.slice(iniLinea, i);
    s = s.slice(0, iniLinea) + lineas(sangria) + (finLinea < 0 ? '' : s.slice(finLinea));
  } else {
    // sin bloque: se agrega al principio de la función de la escena (o del <script>)
    if (/\bconst\s+DUR\s*=/.test(s)) {
      throw new Error(`${archivo}: quita la línea "const DUR = …": ahora la escribe anclar.mjs en el bloque ANCLAS`);
    }
    const script = s.indexOf('<script>');
    if (script < 0) throw new Error(`${archivo}: no tiene <script> donde poner el bloque ANCLAS`);
    const funcion = s.indexOf('(function () {', script);
    const punto = funcion >= 0 ? funcion : script;
    const finLinea = s.indexOf("\n", punto);
    const lineaAncla = s.slice(s.lastIndexOf("\n", punto) + 1, finLinea);
    const sangria = (/^\s*/.exec(lineaAncla)[0]) + '  ';
    s = s.slice(0, finLinea + 1) + lineas(sangria) + '\n' + s.slice(finLinea + 1);
  }
  writeFileSync(archivo, s);
}

function main() {
  const a = leerArgs(process.argv.slice(2));
  const raiz = resolve(a.proyecto);
  const indice = join(raiz, 'index.html');
  if (!existsSync(indice)) throw new Error('no existe ' + indice);
  const rutaNarracion = resolve(raiz, a.narracion);
  const narr = leerNarracion(rutaNarracion);
  const cortes = calcularCortes(narr, a.cola);
  const total = cortes[cortes.length - 1].fin;

  let html = readFileSync(indice, 'utf8');
  const anfitriones = [...html.matchAll(/<div\b[^>]*\sdata-composition-src="[^"]*"[^>]*>/g)].map((m) => ({
    etiqueta: m[0],
    id: atributo(m[0], 'id'),
    src: atributo(m[0], 'data-composition-src'),
    tipo: atributo(m[0], 'data-track-kind') || 'graphics',
  }));
  const escenas = anfitriones.filter((x) => x.tipo === 'graphics');
  const subtitulos = anfitriones.filter((x) => x.tipo === 'captions');
  if (escenas.length !== narr.parrafos) {
    throw new Error(`index.html tiene ${escenas.length} escenas (anfitriones con data-track-kind="graphics") y la narración `
      + `${narr.parrafos} párrafos: tiene que haber una escena por párrafo (separa los párrafos con una línea en blanco)`);
  }

  // 1. el montaje
  escenas.forEach((e, k) => {
    let t = ponerAtributo(e.etiqueta, 'data-start', num(cortes[k].ini));
    t = ponerAtributo(t, 'data-duration', num(cortes[k].dur));
    html = reemplazarEtiqueta(html, e.etiqueta, t);
  });
  for (const sub of subtitulos) {
    const t = ponerAtributo(ponerAtributo(sub.etiqueta, 'data-start', '0'), 'data-duration', num(total));
    html = reemplazarEtiqueta(html, sub.etiqueta, t);
  }
  const raizTag = (/<div\b[^>]*\sid="root"[^>]*>/.exec(html) || [])[0];
  if (!raizTag) throw new Error('index.html no tiene el <div id="root">');
  html = reemplazarEtiqueta(html, raizTag, ponerAtributo(raizTag, 'data-duration', num(total)));
  const mp3 = basename(rutaNarracion, extname(rutaNarracion)) + '.mp3';
  const audios = [...html.matchAll(/<audio\b[^>]*>/g)].map((m) => m[0]).filter((t) => (atributo(t, 'src') || '').endsWith(mp3));
  for (const t of audios) html = reemplazarEtiqueta(html, t, ponerAtributo(t, 'data-duration', num(narr.duracion)));
  writeFileSync(indice, html);

  // 2. los cortes
  const porEscena = {};
  escenas.forEach((e, k) => {
    porEscena[e.id] = { ...cortes[k], texto: narr.palabras.filter((p) => p.parrafo === k).map((p) => p.texto).join(' ') };
  });
  writeFileSync(join(raiz, 'cortes.json'), JSON.stringify(porEscena, null, 1) + '\n');

  // 3. las anclas de cada escena y de los subtítulos
  escenas.forEach((e, k) => {
    const palabras = narr.palabras.filter((p) => p.parrafo === k)
      .map((p) => [p.texto, redondear(p.ini - cortes[k].ini), redondear(p.fin - cortes[k].ini)]);
    escribirBloque(join(raiz, e.src), cortes[k].dur, palabras);
  });
  for (const sub of subtitulos) {
    escribirBloque(join(raiz, sub.src), total, narr.palabras.map((p) => [p.texto, redondear(p.ini), redondear(p.fin)]));
  }

  // informe
  const pausas = pausasEntreParrafos(narr);
  console.log('escena'.padEnd(14) + 'inicio    duración  corte en una pausa de  empieza con');
  escenas.forEach((e, k) => {
    const primeras = narr.palabras.filter((p) => p.parrafo === k).slice(0, 4).map((p) => p.texto).join(' ');
    const pausa = k < pausas.length ? pausas[k].dur.toFixed(2) + ' s' : '(fin)';
    console.log(String(e.id).padEnd(14) + (cortes[k].ini.toFixed(3) + ' s').padEnd(10) + (cortes[k].dur.toFixed(3) + ' s').padEnd(10)
      + pausa.padEnd(23) + '«' + primeras + '…»');
  });
  console.log(`OK ${escenas.length} escenas · ${narr.palabras.length} palabras · ${num(total)} s (voz ${num(narr.duracion)} s + ${num(a.cola)} s de cola)`
    + (subtitulos.length ? ` · subtítulos: ${subtitulos.map((s) => s.id).join(', ')}` : ''));
  if (!audios.length) console.log(`AVISO: ningún <audio> de index.html usa ${mp3}; su duración no se tocó`);
  const corta = pausas.find((p) => p.dur < 0.2);
  if (corta) console.log(`AVISO: el corte antes de «${corta.despues.texto}» cae en una pausa de ${corta.dur.toFixed(2)} s: casi pegado a la voz`);
  return 0;
}

try {
  process.exit(main());
} catch (e) {
  console.error('anclar: ' + (e.message || e));
  process.exit(2);
}
