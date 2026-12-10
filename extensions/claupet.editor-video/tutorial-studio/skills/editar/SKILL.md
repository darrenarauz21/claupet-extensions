---
name: editar
description: Edita el montaje de un video-tutorial ya grabado sin volver a grabar ni gastar voz. Corta, parte, reordena o quita escenas, cambia fundidos por cortes, ajusta pausas y corrige subtítulos, y abre el editor visual en el navegador. Úsalo cuando pidan "edita el video", "corta esta parte", "quita el fundido", "cambia el orden de las escenas", "corrige el subtítulo", "abre el editor", "edit the video".
argument-hint: "[carpeta del proyecto] [qué cambiar]"
---

# Editar el montaje

Un proyecto de `/tutorial` tiene dos archivos de verdad:

- `guion.json`: qué se graba y qué dice la voz. Cambiarlo obliga a regrabar o a generar voz.
- `edicion.json`: cómo se montan las tomas y la voz que ya existen. Cambiarlo no regraba nada ni gasta créditos.

Esta skill trabaja sobre `edicion.json` con las herramientas del servidor MCP `editor`. El formato está en `${CLAUDE_PLUGIN_ROOT}/skills/tutorial/referencia-edicion.md`.

La persona puede estar editando el mismo proyecto en el navegador al mismo tiempo. Por eso cada cambio pide la `revision` que leíste: si falla porque el archivo cambió, vuelve a leer con `timeline_read` y rehaz el cambio sobre lo nuevo. Nunca escribas `edicion.json` a mano mientras el editor esté abierto.

## Herramientas

| Herramienta | Para qué |
|---|---|
| `timeline_read` | Escenas (duración de toma y de voz), clips con todos sus valores, línea de tiempo estimada, `revision` y si el borrador está al día. Siempre primero. |
| `voice_words` | Palabras de la voz de una escena con su tiempo. Para elegir dónde cortar la voz. |
| `clip_update` | Recortar la toma (`start`, `end`), el tramo de voz (`voice_start`, `voice_end`), `voice`, `transition`, `fit`, pausas y `subtitles` a mano. |
| `clip_split` | Partir un clip en dos: `at` en segundos de la toma y `voice_at` en segundos de la voz. |
| `clip_move`, `clip_add`, `clip_remove` | Cambiar el orden, volver a poner o repetir una escena, sacar un clip. |
| `replacements_set` | Grafías fonéticas que se corrigen en los subtítulos (`["bakend", "backend"]`). |
| `render` | Borrador rápido (1280×720) o video final (`draft: false`). |
| `frame_capture` | Un cuadro como imagen: del video armado (`time`) o de una toma cruda (`scene` + `take_time`). |
| `editor_open` | Abre el editor visual en el navegador de la persona. |

Si las herramientas no existen, el servidor `editor` no arrancó. Pide a la persona que corra `/reload-plugins`.

## Flujo

1. **Ubicar el proyecto.** Es la carpeta con `guion.json`, normalmente `tutoriales/<slug>`. Si hay varias y no está claro cuál, pregunta. `tutoriales/` no está en git: si la sesión es un worktree, pasa igual la ruta relativa (`tutoriales/<slug>`) y las herramientas lo buscan en la carpeta principal del repositorio. No copies el proyecto.
2. **Leer.** Llama a `timeline_read`. Si faltan tomas, el proyecto no está grabado: eso es trabajo de `/tutorial`.
3. **Si la persona quiere ver y tocar el montaje**, llama a `editor_open` y pásale el enlace. El enlace lleva una llave de acceso: no lo copies en archivos, commits ni mensajes públicos.
4. **Traducir el pedido a cambios concretos.** Tiempos de toma y tiempos de voz son cosas distintas:
   - `start`, `end` y `at` son segundos de la **toma** (`video/<escena>.mp4`). Para encontrarlos, mira la toma con `frame_capture` (`scene` + `take_time`).
   - `voice_start`, `voice_end` y `voice_at` son segundos de la **voz** (`audio/<escena>.mp3`). Búscalos con `voice_words` y corta en el hueco entre dos palabras, nunca dentro de una.
   - Para partir una escena, elige un punto de la toma donde la imagen esté quieta y el hueco de voz que le corresponde.
5. **Aplicar** los cambios, uno por llamada, con la `revision` de la respuesta anterior.
6. **Armar el borrador** con `render` y **revisar**:
   - Lee la tabla y los avisos. "se congela el final" o "se aceleró ×N" indican que el clip quedó corto o largo para su voz: ajusta el recorte o las pausas.
   - Mira con `frame_capture` los puntos que cambiaste: el corte, el inicio y el final de cada clip tocado.
7. **Entregar.** Cuando la persona apruebe el borrador, arma el final con `render` y `draft: false`. Informa la ruta de `salida/tutorial.mp4`, la duración y qué cambió.

## Qué no hace esta skill

- Cambiar lo que dice la voz: eso es generar narración nueva con `generar_narracion` sobre `audio/<escena>.mp3`, y gasta créditos. Pide confirmación antes. Después, `render` rehace solo los clips de esa escena.
- Cambiar lo que pasa en pantalla: eso es editar los pasos del guion y regrabar la escena con `/tutorial`.
- Proyectos de `/animado`: no usan `edicion.json`.
