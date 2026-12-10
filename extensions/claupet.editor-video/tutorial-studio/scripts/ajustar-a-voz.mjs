#!/usr/bin/env node
// ajustar-a-voz.mjs — deja un clip con la duración exacta de su narración sin
// acelerar el cursor: acorta o alarga solo las pausas (lib/ajuste.mjs).
//
//   node ajustar-a-voz.mjs entrada.mp4 salida.mp4 31.2
//
// El tercer argumento es la duración objetivo en segundos: la de la narración,
// sacada de la alineación de ElevenLabs. ensamblar.mjs ya hace este ajuste por
// su cuenta; este script es para montar las tomas a mano (p. ej. en HyperFrames).

import { spawnSync } from 'node:child_process';
import { resolverFfmpeg } from './lib/entorno.mjs';
import { ACELERACION_VISIBLE, describirAjuste, detectarPausas, filtroAjuste, planAjuste } from './lib/ajuste.mjs';

function sondear(ff, archivo) {
  const { stderr } = spawnSync(ff, ['-hide_banner', '-i', archivo], { encoding: 'utf8' });
  const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(stderr || '');
  if (!d) throw new Error('no se pudo leer la duración de ' + archivo);
  const fps = /, (\d+(?:\.\d+)?) fps/.exec(stderr || '');
  return { duracion: Number(d[1]) * 3600 + Number(d[2]) * 60 + parseFloat(d[3]), fps: fps ? Number(fps[1]) : 30 };
}

function main() {
  const [entrada, salida, objetivoTxt] = process.argv.slice(2);
  const objetivo = Number(objetivoTxt);
  if (!entrada || !salida || !(objetivo > 0)) throw new Error('uso: node ajustar-a-voz.mjs entrada.mp4 salida.mp4 <segundos>');
  const ff = resolverFfmpeg();
  if (!ff) throw new Error('no hay ffmpeg usable: corre primero preparar.mjs');

  const { duracion, fps } = sondear(ff.bin, entrada);
  const pausas = detectarPausas(ff.bin, entrada, duracion);
  const plan = planAjuste(duracion, pausas, objetivo);
  console.log(`  origen ${duracion.toFixed(2)} s · objetivo ${objetivo.toFixed(2)} s · ${pausas.length} pausas`);

  const filtro = filtroAjuste(plan, fps);
  const args = filtro
    ? ['-i', entrada, '-vf', filtro + ',format=yuv420p', '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', salida]
    : ['-i', entrada, '-an', '-c', 'copy', salida];
  const r = spawnSync(ff.bin, ['-hide_banner', '-loglevel', 'error', '-y', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('ffmpeg falló:\n' + String(r.stderr || r.error || '').trim().slice(-1500));

  const final = sondear(ff.bin, salida).duracion;
  console.log(`  ${describirAjuste(plan, duracion)} → ${final.toFixed(2)} s`);
  if (plan.modo === 'sin-pausas') console.log('  AVISO: la toma no tiene pausas que alargar: queda más corta que la voz');
  if (plan.velocidad >= ACELERACION_VISIBLE) console.log(`  AVISO: se aceleró ×${plan.velocidad.toFixed(2)}; el cursor se nota apurado`);
  console.log('  OK ' + salida);
  return 0;
}

try {
  process.exit(main());
} catch (e) {
  console.error('ajustar-a-voz: ' + (e.message || e));
  process.exit(2);
}
