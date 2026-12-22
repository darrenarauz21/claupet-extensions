// motion.mjs — renderiza clips de plantillas de motion (motion/) a MP4 o a
// imágenes sueltas con el Chromium de showreel y ffmpeg.
//
// La página motion/render.html dibuja cada cuadro con el mismo código que la
// vista previa del editor. Se sirve desde un origen inventado
// (plantillas.localhost) que Playwright atiende con una lista fija de
// archivos; cualquier otro pedido se corta: la página no sale a la red ni lee
// archivos fuera de motion/ y de la marca del proyecto.

import { spawn } from 'node:child_process';
import { existsSync, readFileSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PLUGIN_ROOT, SHOWREEL_DEPS } from './entorno.mjs';
import { exigirNoEnlace } from './seguro.mjs';

const MOTION = join(PLUGIN_ROOT, 'motion');
const ORIGEN = 'http://plantillas.localhost';
const ESTATICO = /^\/(?:[a-z]+\.(?:js|html)|plantillas\/[a-z]+\.js)$/;
const TIPOS = { '.js': 'text/javascript; charset=utf-8', '.html': 'text/html; charset=utf-8' };
const LOTE = 6;

export const CALIDADES = {
  final: { formato: 'image/png', codec: 'png', preset: 'veryfast', crf: '14' },
  borrador: { formato: 'image/jpeg', codec: 'mjpeg', calidad: 0.9, preset: 'ultrafast', crf: '23' },
};

// El Chromium de showreel (lo instala preparar.mjs). `args`: banderas extra.
export async function lanzarChromium(args = []) {
  const pw = join(SHOWREEL_DEPS, 'node_modules', 'playwright', 'index.mjs');
  if (!existsSync(pw)) throw new Error('falta Playwright para dibujar: corre primero preparar.mjs');
  process.env.PLAYWRIGHT_BROWSERS_PATH = join(SHOWREEL_DEPS, 'ms-playwright');
  const { chromium } = await import(pathToFileURL(pw).href);
  return chromium.launch({ args });
}

// Atiende los pedidos de la página: los módulos de motion/ y, si hay, el logo
// y la fuente de la marca. Nada más.
function atender(archivos) {
  return (ruta) => {
    let url;
    try { url = new URL(ruta.request().url()); } catch { return ruta.abort(); }
    if (url.origin !== ORIGEN) return ruta.abort();
    const camino = url.pathname;
    if (camino === '/marca/logo' || camino === '/marca/fuente') {
      const a = archivos[camino.slice(7)];
      if (!a) return ruta.fulfill({ status: 404, body: '' });
      return ruta.fulfill({ status: 200, contentType: a.tipo, body: readFileSync(a.archivo) });
    }
    if (!ESTATICO.test(camino)) return ruta.abort();
    const archivo = join(MOTION, ...camino.slice(1).split('/'));
    if (!existsSync(archivo)) return ruta.fulfill({ status: 404, body: '' });
    return ruta.fulfill({ status: 200, contentType: TIPOS[camino.slice(camino.lastIndexOf('.'))], body: readFileSync(archivo) });
  };
}

function escribir(flujo, datos) {
  return new Promise((ok, mal) => {
    if (flujo.write(datos)) return ok();
    const alDrenar = () => { flujo.off('error', alFallar); ok(); };
    const alFallar = (e) => { flujo.off('drain', alDrenar); mal(e); };
    flujo.once('drain', alDrenar);
    flujo.once('error', alFallar);
  });
}

// Abre un Chromium para renderizar uno o varios clips. Ciérralo con cerrar().
export async function abrirMotor() {
  let navegador = null;

  async function pagina({ clip, marca, archivos, ancho, alto, idioma }) {
    if (!navegador) navegador = await lanzarChromium();
    const p = await navegador.newPage({ viewport: { width: ancho, height: alto }, deviceScaleFactor: 1 });
    await p.route('**/*', atender(archivos || {}));
    await p.goto(ORIGEN + '/render.html', { waitUntil: 'load' });
    await p.waitForFunction(() => !!window.motion, null, { timeout: 15000 });
    await p.evaluate((cfg) => window.motion.preparar(cfg), {
      clip, marca, ancho, alto, idioma: idioma || 'es',
      urlLogo: archivos && archivos.logo ? ORIGEN + '/marca/logo' : null,
      urlFuente: archivos && archivos.fuente ? ORIGEN + '/marca/fuente' : null,
    });
    return p;
  }

  return {
    // Renderiza `clip` ({ id, plantilla, duracion, textos }) a `destino` (MP4,
    // H.264). La duración del video es clip.duracion.
    async renderizar({ clip, marca, archivos, ancho, alto, fps, destino, ffmpeg, calidad = 'final', idioma }) {
      const c = CALIDADES[calidad] || CALIDADES.final;
      exigirNoEnlace(destino);
      const tmp = destino.replace(/(\.\w+)$/, '.tmp$1');
      exigirNoEnlace(tmp);
      const p = await pagina({ clip, marca, archivos, ancho, alto, idioma });
      const total = Math.max(1, Math.round(clip.duracion * fps));
      const proceso = spawn(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-f', 'image2pipe', '-framerate', String(fps), '-c:v', c.codec, '-i', '-',
        '-c:v', 'libx264', '-preset', c.preset, '-crf', c.crf, '-pix_fmt', 'yuv420p', '-r', String(fps),
        '-frames:v', String(total), '-movflags', '+faststart', tmp,
      ], { stdio: ['pipe', 'ignore', 'pipe'] });
      let errores = '';
      proceso.stderr.on('data', (d) => { errores += d; });
      const termina = new Promise((ok) => proceso.on('close', ok));
      try {
        for (let desde = 0; desde < total; desde += LOTE) {
          const cantidad = Math.min(LOTE, total - desde);
          const lote = await p.evaluate((a) => window.motion.cuadros(a), { desde, cantidad, fps, formato: c.formato, calidad: c.calidad });
          for (const b64 of lote) await escribir(proceso.stdin, Buffer.from(b64, 'base64'));
        }
        proceso.stdin.end();
        const codigo = await termina;
        if (codigo !== 0) throw new Error('ffmpeg falló al codificar la plantilla:\n' + errores.trim().slice(-1200));
        renameSync(tmp, destino);
      } catch (e) {
        proceso.stdin.destroy();
        proceso.kill();
        try { unlinkSync(tmp); } catch { /* no llegó a crearse */ }
        throw e;
      } finally {
        await p.close();
      }
      return destino;
    },

    // Cuadros sueltos (PNG) en los segundos `tiempos`. Devuelve [Buffer].
    async cuadros({ clip, marca, archivos, ancho, alto, tiempos, idioma }) {
      const p = await pagina({ clip, marca, archivos, ancho, alto, idioma });
      try {
        const salida = [];
        for (const t of tiempos) salida.push(Buffer.from(await p.evaluate((a) => window.motion.cuadro(a), { t }), 'base64'));
        return salida;
      } finally {
        await p.close();
      }
    },

    async cerrar() {
      if (navegador) await navegador.close();
      navegador = null;
    },
  };
}
