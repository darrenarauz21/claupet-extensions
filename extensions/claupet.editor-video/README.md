# Editor de video

Edita los video-tutoriales de **Tutorial Studio** sin regrabar: cortar una escena, partirla en dos, cambiar el orden,
mover la voz o ponerla sobre el video de otra escena, quitar un fundido, ajustar pausas, corregir un subtítulo,
cambiar cómo suena la voz o agregar aperturas, portadas de capítulo y cierres animados con la marca del proyecto.
También arma **films de producto** (piezas de motion hechas solo de plantillas), **comerciales animados** y
su **música y efectos con IA** (ACE-Step en tu máquina o en tu servidor, o ElevenLabs).

- Ocupa la ranura `mcp`: Claupet suma el servidor `tutorial-editor` a cada agente al abrirlo, y el agente lo arranca
  en la carpeta de su sesión. Solo trabaja con proyectos dentro de esa carpeta o, si la sesión es un worktree de git,
  de la carpeta principal del repositorio.
- Herramientas: `timeline_read`, `voice_words`, `clip_update`, `clip_split`, `clip_move`, `clip_add`, `clip_remove`,
  `voice_add`, `voice_update`, `voice_split`, `voice_remove`, `replacements_set`, `voice_settings`, `voice_generate`, `render`,
  `template_list`, `template_add`, `template_update`, `brand_settings`, `frame_capture` (un cuadro como imagen, para que
  el agente vea el resultado), `film_create`, `film_check`, `film_frames`, `film_render`, `commercial_create`,
  `commercial_frames`, `commercial_render`, `audio_providers`, `music_generate`, `sound_generate` y `editor_open`.
- `editor_open` abre el editor visual en el navegador (`http://127.0.0.1`, con un enlace de un solo uso):
  - pistas separadas de video, voz y subtítulos, con miniaturas y forma de onda;
  - vista previa en vivo, sin armar nada; «Exportar video» hace el MP4 final;
  - deshacer y rehacer, también los cambios del agente;
  - la pestaña **Asistente**, para pedirle cambios a la IA sin salir del editor (usa Claude Code con la cuenta de
    quien lo abrió, y solo puede tocar el montaje);
  - «Cómo suena»: la voz y su velocidad, del proyecto o de una escena; con ElevenLabs, también la expresión y la
    estabilidad.
- La persona y el agente cambian el mismo `edicion.json`, y cada uno ve en vivo lo que hace el otro.

**Plantillas de motion:** cinco clips animados que se ponen en la pista de video como cualquier toma: `apertura` (una
barra con borde de luz que escribe una frase y se abre en el título), `rejilla` (fichas de colores en onda que se
recogen en una tarjeta), `cortina` (bandas que barren la pantalla y dejan la portada de un capítulo), `aurora` (una
aurora con una burbuja de voz) y `cierre` (cortes de color que se aceleran y aterrizan en el logo). Se dibujan con la
marca del proyecto (`marca.json`: nombre, colores, fondos, logo y fuente), que se cambia desde el editor o con
`brand_settings`. El código vive en `tutorial-studio/motion/`: el mismo motor dibuja la vista previa en vivo del editor
y la exportación (Chromium, cuadro por cuadro), así lo que se ve es lo que sale. Una plantilla nueva es un archivo en
`motion/plantillas/` registrado en `motion/catalogo.js`.

**Film de producto:** una carpeta con `film.json` (escenas de plantillas, música y voces opcionales) y `marca.json`.
`film_create`, `film_check`, `film_frames` y `film_render` (o `tutorial-studio/scripts/film.mjs`) lo crean, lo validan,
muestran cuadros y arman `salida/film.mp4` en 1080p o 4K. La música baja sola bajo las voces. Formato en
`tutorial-studio/skills/film/referencia.md`.

**Comerciales animados** de 12.5 s, con dos películas. `venta`, en WebGL: un pase pasa por el checkout, se paga, un contador llena el aforo y
termina en «Agotado» y la marca. `agentes`, para apps de agentes de IA: una instrucción, los pasos en vivo, tres
agentes a la vez, el plan que avanza y la marca. Una carpeta con `comercial.json` (película, textos, idioma) y la marca
del proyecto; sale como HTML que se abre sin servidor y como MP4 hasta 4K. Lo que se ve es simulado. Escena, fuente y
licencias en `tutorial-studio/comercial/` (créditos en `CREDITOS.md`).

**Música y efectos:** `music_generate` con ACE-Step 1.5 (el modelo abierto, MIT) en esta máquina
(`tutorial-studio/scripts/sonido.mjs preparar-acestep` y `iniciar-acestep`: necesita git y uv, mejor con GPU) o en un
servidor propio (ajustes «Servidor de ACE-Step» y «Clave», con https), o con ElevenLabs; `sound_generate` hace
efectos con ElevenLabs. Cada audio queda en `audio/` con un `.json` de lo pedido. La extensión declara el permiso de
red general porque la dirección del servidor de ACE-Step la elige la persona.
- Ocupa también la ranura `agent` con el especialista **Editor de video**, que sabe usar esas herramientas.

**La voz:** por defecto, la de Claupet (femenina `F4` o masculina `M1`), generada en el equipo y sin costo. Por eso
la extensión declara el permiso `voice`: Claupet le pasa su ruta en `CLAUPET_EXE` y la extensión narra con
`Claupet.exe --narrate`. Cada palabra queda con su tiempo (Whisper la ubica en el audio, si el modelo del micrófono
está descargado), así los cortes y los subtítulos funcionan igual que con ElevenLabs. Necesita la voz de Claupet
descargada (Ajustes › Asistente) y Claupet 2.8.1 o posterior; con uno anterior se usa ElevenLabs, como antes.

**Ajuste opcional:** la clave de ElevenLabs (Ajustes › Extensiones), para usar sus voces en vez de la de Claupet. Se
elige una voz de ElevenLabs en «Cómo suena» o con `voice_settings`; generar con ella gasta créditos y pide
confirmación. Claupet la guarda cifrada y se la pasa al servidor como `ELEVENLABS_API_KEY`. Por eso la extensión
declara `network:api.elevenlabs.io`.

Necesita [Node.js](https://nodejs.org) (sin dependencias). Para exportar usa ffmpeg y Chromium: la primera vez, la
herramienta que los necesite da el comando que los descarga (unos 150 MB, en `~/.tutorial-studio`).

Los proyectos los crea Tutorial Studio (`/tutorial`): una carpeta con `guion.json`, las tomas en `video/` y la voz en
`audio/`. El formato del montaje está en `tutorial-studio/skills/tutorial/referencia-edicion.md`.

**Código:** `tutorial-studio/` es una copia del plugin Tutorial Studio sin lo propio de Claude Code (`.claude-plugin/`
y `.mcp.json`). Si cambia allá, se copia aquí entera y se publica una versión nueva de la extensión: Claupet no
necesita actualizarse.

**Pruebas:** `node --test tests` en la raíz de este repositorio.

---

# Video editor

Edits **Tutorial Studio** video tutorials without re-recording: trim, split, reorder, move the voice or put it over
another scene's video, drop a fade, adjust pauses, fix a subtitle or change how the voice sounds. It fills the `mcp`
slot with the `tutorial-editor` server (started by each agent in its session folder, and limited to projects inside
it) and the `agent` slot with the **Video editor** specialist. `editor_open` opens the visual editor in the browser
(`http://127.0.0.1`, single-use link): separate video, voice and subtitle tracks, live preview, undo, an AI
**Assistant** tab and voice settings. The person and the agent change the same `edicion.json` and see each other's
changes live.

Motion templates: five animated clips for the video track (`apertura` halo opener, `rejilla` ripple grid, `cortina`
chapter wipe, `aurora` bubble, `cierre` brand-cut outro), drawn with the project's brand (`marca.json`: name, colors,
backgrounds, logo and font) by the same engine in the live preview and in the export. Product films: a folder with
`film.json` (template scenes, optional music and voices); `film_create`, `film_check`, `film_frames` and `film_render`
build `salida/film.mp4` in 1080p or 4K, with the music ducking under the voices.

Animated commercials: a 12.5-second piece, either `venta` (checkout, payment, a filling arena, sold out, brand) or
`agentes` (an AI agent console: a prompt, live steps, three agents at once, the plan advancing, brand), from
`comercial.json` and the project's brand, as a standalone HTML and an MP4 up to 4K; what they show is simulated. Music and
sound effects: `music_generate` with ACE-Step 1.5 (open model) on this machine or your own server, or ElevenLabs;
`sound_generate` with ElevenLabs.

Voice: Claupet's own voice by default (female `F4` or male `M1`), generated on the computer at no cost, with
`voice_generate` or from the editor. The extension declares the `voice` permission, so Claupet passes its path in
`CLAUPET_EXE` and the extension narrates with `Claupet.exe --narrate`. Each word gets its timing (Whisper finds it in
the audio when the microphone model is downloaded), so cuts and subtitles work as with ElevenLabs. Needs Claupet's
voice downloaded (Settings › Assistant) and Claupet 2.8.1 or later; older versions use ElevenLabs as before.

Optional setting: the ElevenLabs key, to use its voices instead of Claupet's (it spends credits and asks first).
Claupet stores it encrypted and passes it to the server as `ELEVENLABS_API_KEY`.

Needs [Node.js](https://nodejs.org). Exporting uses ffmpeg and Chromium: the first tool that needs them returns the
command that downloads them (about 150 MB, into `~/.tutorial-studio`).

`tutorial-studio/` is a copy of the Tutorial Studio plugin without its Claude Code files. When it changes there, copy
it again and publish a new version of the extension.

Tests: `node --test tests` at the root of this repository.
