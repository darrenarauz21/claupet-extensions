---
name: film
description: Crea un film corto de producto con motion graphics (aperturas con halo de luz, rejillas en onda, cortinas de color, aurora, cierres con cortes de marca), con la marca del cliente, música y voces opcionales, sin grabar pantalla. Úsalo cuando pidan "un video promocional", "un film de lanzamiento", "un teaser", "un video de producto", "motion de marca" o "product film". Para explicar una idea paso a paso con narración, usa animado; para grabar un sistema web, tutorial.
argument-hint: "[producto o mensaje] [duración aproximada]"
---

# Film de producto

Un film es una carpeta con `film.json` (las escenas), `marca.json` (la identidad) y, si hay, los audios. Cada escena es una plantilla de motion dibujada con la marca; el film las une con cortes o fundidos y mezcla música y voces. El formato está en `${CLAUDE_PLUGIN_ROOT}/skills/film/referencia.md`.

## Herramientas

Con el servidor MCP `editor`: `film_create`, `film_check`, `film_frames`, `film_render`, `brand_settings` y `template_list`. Sin él, el mismo flujo corre en la consola:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/film.mjs" crear   --proyecto films/<slug> --titulo "Producto"
node "${CLAUDE_PLUGIN_ROOT}/scripts/film.mjs" revisar --proyecto films/<slug>
node "${CLAUDE_PLUGIN_ROOT}/scripts/film.mjs" cuadros --proyecto films/<slug> --en 2,7.5,12
node "${CLAUDE_PLUGIN_ROOT}/scripts/film.mjs" render  --proyecto films/<slug> --borrador
node "${CLAUDE_PLUGIN_ROOT}/scripts/film.mjs" render  --proyecto films/<slug>
```

Dibujar y exportar necesitan ffmpeg y el Chromium de showreel: si falta, la herramienta da el comando de `preparar.mjs` (unos 150 MB, una sola vez; pide permiso antes).

## Flujo

1. **Brief.** Qué se anuncia, para quién, cuánto dura (de 15 a 60 s) y qué se quiere que haga quien lo vea (la llamada a la acción). No inventes datos del producto: pide lo que falte.
2. **Marca.** Pide nombre, colores (el principal primero), logo y, si hay, la fuente. El logo y la fuente van dentro de la carpeta del film. Guárdala con `brand_settings`. No uses logos, nombres, fuentes ni frases de otras empresas sin permiso.
3. **Guion de escenas.** Escribe la secuencia y muéstrala antes de producir: por escena, la plantilla, los textos y los segundos. Reglas que funcionan:
   - Abrir con `apertura` (o `rejilla` si el producto hace muchas cosas) y cerrar con `cierre`.
   - Alternar fondos oscuros (`apertura`, `aurora`) y claros (`rejilla`, `cortina`, `cierre`) para que haya ritmo.
   - Textos cortos: un título de 2 a 6 palabras se lee en un segundo. Una idea por escena.
   - `cortina` con `corte` para los cambios de tema; `fundido` dentro de un mismo tema.
   - Si hay voces, cada frase en su escena, con unos 0.4 s de aire al principio.
4. **Crear** con `film_create` y editar `film.json` según el guion aprobado. Valida con `film_check`.
5. **Mirar antes de armar.** `film_frames` en el segundo en que cada escena ya está armada (cerca del 70 % de su duración) y en los cambios de escena. Corrige textos que no entran, colores sin contraste y transiciones bruscas.
6. **Sonido.** Si no hay música, ofrece generarla (`audio_providers` dice qué hay) con la duración del film; los efectos cortos van en `audio.efectos` con su segundo.
7. **Borrador.** `film_render` (borrador, 1280×720) y revisa el audio: que la música baje bajo las voces y que nada se corte.
8. **Final.** `film_render` con `draft: false`. Informa la ruta de `salida/film.mp4`, la duración y el tamaño.

## Lo que no hace

- No graba pantalla ni muestra una interfaz real: para eso está `tutorial`.
- La música y los efectos se generan con la skill `sonido` (`music_generate` con ACE-Step o ElevenLabs, `sound_generate`), o se usan archivos con licencia de la persona; van en `audio`.
- No reproduce películas, anuncios ni marcas de terceros. Si piden copiar uno, ofrece el mismo ritmo y estructura con la identidad de la persona.
