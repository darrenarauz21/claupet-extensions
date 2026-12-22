---
name: comercial
description: Crea un comercial animado de 12.5 segundos con una de dos películas, venta (un pase o producto pasa por el checkout, se paga, un contador llena el aforo y termina en "Agotado" y la marca) o agentes (una consola de agentes de IA que recibe una instrucción, trabaja en vivo y avanza el plan), con la marca del cliente y textos en español o inglés, como HTML para tocar en el navegador y MP4. Úsalo cuando pidan "un comercial de venta", "anuncio de lanzamiento de entradas", "checkout animado", "sold out", "motion de producto con pago", "comercial de una app de IA", "video de agentes". Para una pieza con escenas de texto, usa film.
argument-hint: "[evento o producto] [ciudad] [precio]"
---

# Comerciales animados

## Elegir la película

- **`venta`** (por defecto): entradas, lanzamientos y productos que se compran.
- **`agentes`**: apps, consolas y herramientas de agentes de IA. No uses `venta` para una app: el checkout y el contador la hacen parecer una tienda.

Va en `"pelicula"` de `comercial.json`; se elige al crear con `film` o `--pelicula`.

Un comercial es una carpeta con `comercial.json` (solo los campos que cambian), `marca.json` (nombre, colores y logo, la misma marca de las plantillas) y, si se quiere, su propia música. El formato y el guion cuadro a cuadro están en `${CLAUDE_PLUGIN_ROOT}/skills/comercial/referencia.md`.

La venta es **simulada**: nunca proceses pagos, no presentes el contador como un dato real y no uses logos, nombres ni frases de empresas de pagos o de terceros sin permiso.

## Herramientas

Con el servidor MCP `editor`: `commercial_create`, `commercial_frames`, `commercial_render`, `brand_settings` y, para la música, `audio_providers` y `music_generate`. Sin él:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/comercial.mjs" crear   --proyecto comerciales/<slug> --evento Pulse --ciudad Madrid
node "${CLAUDE_PLUGIN_ROOT}/scripts/comercial.mjs" crear   --proyecto comerciales/<slug> --pelicula agentes
node "${CLAUDE_PLUGIN_ROOT}/scripts/comercial.mjs" cuadros --proyecto comerciales/<slug> --en 1.5,3.6,4.3,5.2,8.7,9.6,12.2
node "${CLAUDE_PLUGIN_ROOT}/scripts/comercial.mjs" render  --proyecto comerciales/<slug> --borrador
node "${CLAUDE_PLUGIN_ROOT}/scripts/comercial.mjs" render  --proyecto comerciales/<slug> --ancho 1920 --fps 60 --muestras 5
```

Dibujar necesita el Chromium de showreel con WebGL2 (si no hay GPU usa SwiftShader, más lento) y ffmpeg: si falta, la herramienta da el comando de `preparar.mjs`.

## Flujo de `venta`

1. **Brief.** Evento o producto (hasta 14 caracteres), ciudad, fecha, hora, moneda (£, $ o €) y precio entero de 10 a 49. Si el precio no entra en esa regla, dilo: la rueda de dígitos del botón es de dos cifras y adaptarla es cambiar `comercial/escena.js`.
2. **Marca.** `brand_settings` con el nombre (hasta 14 caracteres para el cierre), los colores (el principal primero; el segundo y el tercero van en el aforo y las bandas) y el logo. El logo se dibuja en una sola tinta: sirve mejor uno con fondo transparente.
3. **Crear** con `commercial_create` y ajustar `comercial.json`.
4. **Música (opcional).** La partitura incluida ya está sincronizada con los golpes. Para otra, `music_generate` a 125 BPM y 13 s o más (ACE-Step acepta `bpm`), y ponla en `"musica"`. Los acentos de la escena no cambian: revisa en el borrador que no choquen.
5. **Mirar** con `commercial_frames`: apertura (1.5), los dos totales (3.6 y 4.3), el paso al primer asiento (5.2), el contador (8.7), "Agotado" (9.6) y la marca final (12.2). Corrige textos que no entran y colores sin contraste.
6. **Borrador** con `commercial_render` y, aprobado, el final con `draft: false`. Entrega `salida/comercial.mp4` y `salida/comercial.html` (se abre sin servidor en un navegador con WebGL2; Reproducir para el sonido).

## Flujo de `agentes`

1. **Marca.** `brand_settings` con el nombre (hasta 14 caracteres), el color principal (es el acento sobre fondo oscuro: que tenga contraste) y el logo, mejor con fondo transparente y que se lea sobre oscuro.
2. **Crear** con `commercial_create` y `film: "agentes"`. En `comercial.json`: `producto` (segunda palabra del cierre), `lema` y `apoyo` (una línea pequeña, por ejemplo los agentes compatibles). Los tres pueden quedar vacíos.
3. **Mirar** la instrucción (1.7), el diff (4.2), los tres agentes (6.1), el plan (8.5) y la marca (12.2).
4. **Borrador** y final como en `venta`.

El proyecto, las tareas, el código y los nombres de los agentes son de ejemplo: nombra solo agentes con los que el producto funciona de verdad. Para cambiarlos, copia `comercial/agentes/escena.js` y edita `ES`, `EN` y `AGENTES`.

## Para otro tipo de producto

Copia `comercial/escena.js` a la carpeta del comercial y nómbrala en `"escena"` de `comercial.json` (ver la referencia). Lo que pasa en pantalla vive en ese archivo (Three.js y canvas, en una cuadrícula de 1920 × 1080). Si el producto no es una entrada, cambia el objeto, las etiquetas, la prueba de éxito y el final: la tabla de la referencia dice qué función dibuja cada tramo. Mantén la misma posición, escala y velocidad en cada paso de una escena a otra, y no cambies hechos para que entren en la plantilla.
