#!/usr/bin/env node
// ensamblar.mjs — une el video y la narración de cada escena y arma el tutorial:
//   <proyecto>/salida/<nombre>.mp4   H.264 + AAC, con los subtítulos como pista
//   <proyecto>/salida/<nombre>.srt   los mismos subtítulos aparte (YouTube, LMS)
//
//   node ensamblar.mjs --proyecto <dir> [--nombre tutorial] [--sin-subtitulos]
//                      [--sin-escenario] [--sin-ajuste] [--borrador] [--sin-edicion]
//
// Por defecto:
//   - Si el proyecto tiene edicion.json (lo escribe el editor), se monta según
//     ella: qué clips, en qué orden, recortados dónde y con qué transición.
//     Sin ella, o con --sin-edicion, cada escena del guion va completa y en orden.
//   - Cada toma se ajusta a la duración de su voz acortando o alargando sus
//     pausas, sin acelerar el cursor (lib/ajuste.mjs). --sin-ajuste lo apaga.
//   - El video sale en 1920×1080 con la toma flotando en una ventana sobre un
//     degradado, y un fundido entre escenas (lib/escenario.mjs).
//     --sin-escenario, o "escenario": false en el guion, deja la toma cruda.
//   - --borrador sale en 1280×720 y codifica rápido, para revisar; por defecto
//     se llama borrador.mp4 y no pisa el tutorial.
// Si después del ajuste la voz sigue siendo más larga que la toma, se congela
// el último cuadro; el resumen dice cuánto, para decidir si conviene regrabar.

import { statSync } from 'node:fs';
import { relative } from 'node:path';
import { escenasSinUsar } from './lib/edicion.mjs';
import { ACELERACION_VISIBLE, describirAjuste } from './lib/ajuste.mjs';
import { AVISO_CONGELADO, abrirProyecto, montar } from './lib/montaje.mjs';

function leerArgs(argv) {
  const a = { subtitulos: true, escenario: true, ajuste: true, borrador: false, edicion: true };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--proyecto') a.proyecto = argv[++i];
    else if (k === '--nombre') a.nombre = argv[++i];
    else if (k === '--sin-subtitulos') a.subtitulos = false;
    else if (k === '--sin-escenario') a.escenario = false;
    else if (k === '--sin-ajuste') a.ajuste = false;
    else if (k === '--borrador') a.borrador = true;
    else if (k === '--sin-edicion') a.edicion = false;
    else throw new Error('argumento desconocido: ' + k);
  }
  if (!a.nombre) a.nombre = a.borrador ? 'borrador' : 'tutorial';
  return a;
}

async function main() {
  const a = leerArgs(process.argv.slice(2));
  if (!a.proyecto) throw new Error('falta --proyecto <carpeta del tutorial>');
  const ctx = abrirProyecto(a.proyecto, { usarEdicion: a.edicion });
  const { guion: g, rutas, edicion } = ctx;
  if (ctx.desdeArchivo) {
    console.log(`edicion.json (revisión ${edicion.revision}): ${edicion.clips.length} clips y ${edicion.voces.length} voces · --sin-edicion para montar el guion completo`);
    const sueltas = escenasSinUsar(edicion, g);
    if (sueltas.length) console.log('AVISO: escenas del guion que no están en la edición: ' + sueltas.join(', '));
  }

  const r = await montar(ctx, a);
  const m = r.montaje;

  const seg = (x) => x.toFixed(1).padStart(5) + ' s';
  const vozDe = (f) => m.voces.filter((x) => f.voces.includes(x.id));
  console.log('clip'.padEnd(22) + 'video    voz      final    congelado  ajuste');
  for (const f of m.clips) {
    const voces = vozDe(f);
    const voz = voces.length ? seg(voces.reduce((s, x) => s + x.da, 0)) : '   muda';
    const ajuste = f.plan ? describirAjuste(f.plan, f.dv) : (voces.length ? 'apagado' : '');
    console.log(f.id.padEnd(22) + seg(f.dv) + '  ' + voz.padEnd(7) + '  ' + seg(f.total) + '  ' + seg(f.congelar) + '    ' + ajuste);
  }
  const libres = m.voces.filter((x) => !x.voz.clip && x.existe);
  for (const x of libres) console.log(`voz libre ${x.id}: ${seg(x.da).trim()} desde el segundo ${x.inicio.toFixed(1)}`);
  for (const f of m.clips) {
    if (f.congelar >= AVISO_CONGELADO && !f.alargado) console.log(`AVISO ${f.id}: la voz dura ${f.congelar.toFixed(1)} s más que la toma y se congela el final: regrabar con más pausa (wait) o acortar la narración`);
    if (f.plan && f.plan.velocidad >= ACELERACION_VISIBLE) console.log(`AVISO ${f.id}: para encajar en la voz la toma se aceleró ×${f.plan.velocidad.toFixed(2)} y el cursor se nota apurado: alargar la narración o quitar pasos`);
  }
  for (const aviso of m.avisos) console.log('AVISO: ' + aviso);
  if (!r.conEscenario && edicion.clips.some((c, i) => i > 0 && c.transicion === 'fundido') && ctx.desdeArchivo) {
    console.log('AVISO: sin escenario no hay fundidos: los clips se unen con corte');
  }

  const mb = (statSync(r.mp4).size / 1024 / 1024).toFixed(1);
  console.log(`OK ${relative(rutas.raiz, r.mp4)} · ${r.total.toFixed(1)} s · ${mb} MB · ${r.medida} · ffmpeg ${ctx.ff.origen}`);
  if (r.srt) console.log(`OK ${relative(rutas.raiz, r.srt)} · ${r.nSubtitulos} subtítulos`);
  return 0;
}

main().then(
  (codigo) => process.exit(codigo),
  (e) => {
    console.error('ensamblar: ' + (e.message || e));
    process.exit(2);
  },
);
