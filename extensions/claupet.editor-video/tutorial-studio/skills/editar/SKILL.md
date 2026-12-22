---
name: editar
description: Edita el montaje de un video-tutorial ya grabado sin volver a grabar ni gastar voz. Corta, parte, reordena o quita escenas, mueve la voz a otro punto o sobre otra escena, cambia fundidos por cortes, ajusta pausas, corrige subtítulos, agrega aperturas, portadas de capítulo y cierres animados con la marca del proyecto, y abre el editor visual en el navegador. Úsalo cuando pidan "edita el video", "corta esta parte", "quita el fundido", "cambia el orden de las escenas", "corrige el subtítulo", "ponle una intro", "agrega un cierre", "abre el editor", "edit the video".
argument-hint: "[carpeta del proyecto] [qué cambiar]"
---

# Editar el montaje

Un proyecto de `/tutorial` tiene dos archivos de verdad:

- `guion.json`: qué se graba y qué dice la voz. Cambiarlo obliga a regrabar o a generar voz.
- `edicion.json`: cómo se montan las tomas y la voz que ya existen. Cambiarlo no regraba nada ni gasta créditos.

Esta skill trabaja sobre `edicion.json` con las herramientas del servidor MCP `editor`. El formato está en `${CLAUDE_PLUGIN_ROOT}/skills/tutorial/referencia-edicion.md`.

El montaje tiene dos pistas: **video** (clips, uno detrás del otro) y **voz** (voces). Una voz **vinculada** a un clip se mueve con él y el clip ajusta sus pausas para durar lo que ella; una voz **libre** suena en su segundo del video, sobre cualquier clip.

La persona puede estar editando el mismo proyecto en el navegador al mismo tiempo. Por eso cada cambio pide la `revision` que leíste: si falla porque el archivo cambió, vuelve a leer con `timeline_read` y rehaz el cambio sobre lo nuevo. Nunca escribas `edicion.json` a mano mientras el editor esté abierto.

## Herramientas

| Herramienta | Para qué |
|---|---|
| `timeline_read` | Escenas, las dos pistas con dónde cae cada cosa en el video, subtítulos, avisos y `revision`. Siempre primero. |
| `voice_words` | Palabras de la voz de una escena con su tiempo. Para elegir dónde cortar una voz. |
| `clip_update` | Recortar la toma (`start`, `end`), `transition`, `fit` y `pause_after`. |
| `clip_split` | Partir un clip en un segundo de la toma (`at`); sus voces vinculadas se parten con él. |
| `clip_move`, `clip_add`, `clip_remove` | Cambiar el orden, agregar una escena (con su voz o sin ella), sacar un clip (con sus voces o dejándolas libres). |
| `voice_add` | Poner la voz de una escena en un clip (`clip` + `at` desde su inicio) o libre en un segundo del video (`at`). |
| `voice_update` | Recortar la voz (`start`, `end` del audio), moverla (`at`), vincularla a otro clip o soltarla (`clip`, o `null`) y `subtitles` a mano. |
| `voice_split`, `voice_remove` | Partir una voz en un segundo de su audio, sacar una voz. |
| `replacements_set` | Grafías fonéticas que se corrigen en los subtítulos (`["bakend", "backend"]`). |
| `voice_settings` | Cómo suena la voz (voz, velocidad, expresión, estabilidad), del proyecto o de una escena. No regenera el audio. |
| `render` | Borrador rápido (1280×720) o video final (`draft: false`). |
| `template_list` | Plantillas de motion (apertura, rejilla, cortina, aurora, cierre), sus campos de texto y la marca del proyecto. |
| `template_add`, `template_update` | Agregar un clip de plantilla a la pista de video; cambiar su plantilla, su duración (`duration`) o sus textos (`texts`). |
| `brand_settings` | Leer o cambiar la marca del proyecto (`marca.json`): nombre, colores, fondos, logo y fuente. |
| `frame_capture` | Un cuadro como imagen: del video armado (`time`), de una toma cruda (`scene` + `take_time`) o de un clip de plantilla (`clip` + `clip_time`, sin armar nada). |
| `editor_open` | Abre el editor visual en el navegador de la persona. |

Si las herramientas no existen, el servidor `editor` no arrancó. Pide a la persona que corra `/reload-plugins`.

## Flujo

1. **Ubicar el proyecto.** Es la carpeta con `guion.json`, normalmente `tutoriales/<slug>`. Si hay varias y no está claro cuál, pregunta. `tutoriales/` no está en git: si la sesión es un worktree, pasa igual la ruta relativa (`tutoriales/<slug>`) y las herramientas lo buscan en la carpeta principal del repositorio. No copies el proyecto.
2. **Leer.** Llama a `timeline_read`. Si faltan tomas, el proyecto no está grabado: eso es trabajo de `/tutorial`.
3. **Si la persona quiere ver y tocar el montaje**, llama a `editor_open` y pásale el enlace. El enlace lleva una llave de acceso: no lo copies en archivos, commits ni mensajes públicos.
4. **Traducir el pedido a cambios concretos.** Tiempos de toma y tiempos de voz son cosas distintas:
   - En `clip_*`, `start`, `end` y `at` son segundos de la **toma** (`video/<escena>.mp4`). Para encontrarlos, mira la toma con `frame_capture` (`scene` + `take_time`).
   - En `voice_*`, `start`, `end` y el `at` de `voice_split` son segundos del **audio** (`audio/<escena>.mp3`). Búscalos con `voice_words` y corta en el hueco entre dos palabras, nunca dentro de una. El `at` de `voice_add` y `voice_update` es la posición: desde el inicio del clip si está vinculada, o segundo del video si está libre.
   - Para partir una escena, elige un punto de la toma donde la imagen esté quieta.
   - Para poner la voz de una escena sobre el video de otra, usa `voice_add` sin `clip` (libre) o vinculada al clip de destino.
   - Para una apertura, la portada de un capítulo, un mensaje o un cierre, agrega un **clip de plantilla** con `template_add` (ver abajo).
5. **Aplicar** los cambios, uno por llamada, con la `revision` de la respuesta anterior.
6. **Revisar.** Lee los `avisos` de `timeline_read` (voces que se pisan, voz sin audio, final congelado). Si la persona tiene el editor abierto, ya ve el resultado en vivo y no hace falta armar nada. Si no, arma un borrador con `render` y mira con `frame_capture` los puntos que cambiaste.
7. **Entregar.** Cuando la persona apruebe, arma el final con `render` y `draft: false`. Informa la ruta de `salida/tutorial.mp4`, la duración y qué cambió.

## Plantillas de motion

Un clip de plantilla no tiene toma: se dibuja con la marca del proyecto y va a pantalla completa, encima del escenario. Sirve para abrir, separar capítulos, destacar un mensaje y cerrar.

| Plantilla | Para qué | Fondo |
|---|---|---|
| `apertura` | Una barra con borde de luz escribe una frase y se abre en el título. | oscuro |
| `rejilla` | Fichas de colores en onda que se recogen en una tarjeta con el mensaje. | claro |
| `cortina` | Bandas de colores barren la pantalla y dejan la portada de un capítulo. | claro |
| `aurora` | Aurora con los colores de la marca y una burbuja con onda de voz. | oscuro |
| `cierre` | Cortes de color que se aceleran y aterrizan en el logo y la llamada a la acción. | claro |

- Los campos y su largo máximo los da `template_list`; textos de una sola línea, cortos. El título es obligatorio salvo en `cierre`, que usa el nombre de la marca.
- `duration` es opcional: cada plantilla tiene su duración natural. Si se le vincula una voz más larga, la plantilla se alarga sola y su final sigue en movimiento (no se congela).
- La transición se cambia con `clip_update` (`transition`), como en cualquier clip. Una plantilla no se recorta ni se parte.
- Antes de agregar plantillas, revisa la marca con `brand_settings`. Si el proyecto es de otra empresa, pide sus colores y su logo; no uses logos, nombres ni fuentes de terceros sin permiso. El logo y la fuente tienen que estar dentro de la carpeta del proyecto.
- Para ver cómo queda sin armar el video: `frame_capture` con `clip` y `clip_time`.

## Qué no hace esta skill

- Generar el audio de nuevo: gasta créditos. Lo mejor es que la persona pulse «Generar la voz de nuevo» en el editor, que además reubica los cortes de esas voces por palabra. Si lo haces tú, usa `generar_narracion` (servidor `voz`) con los ajustes de `voice_settings`, pide confirmación antes y después revisa los cortes de esas voces con `voice_words`.
- Cambiar lo que pasa en pantalla: eso es editar los pasos del guion y regrabar la escena con `/tutorial`.
- Proyectos de `/animado`: no usan `edicion.json`.
