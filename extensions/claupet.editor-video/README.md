# Editor de video

Edita los video-tutoriales de **Tutorial Studio** sin regrabar: cortar una escena, partirla en dos, cambiar el orden,
mover la voz o ponerla sobre el video de otra escena, quitar un fundido, ajustar pausas, corregir un subtítulo o
cambiar cómo suena la voz.

- Ocupa la ranura `mcp`: Claupet suma el servidor `tutorial-editor` a cada agente al abrirlo, y el agente lo arranca
  en la carpeta de su sesión. Solo trabaja con proyectos dentro de esa carpeta o, si la sesión es un worktree de git,
  de la carpeta principal del repositorio.
- Herramientas: `timeline_read`, `voice_words`, `clip_update`, `clip_split`, `clip_move`, `clip_add`, `clip_remove`,
  `voice_add`, `voice_update`, `voice_split`, `voice_remove`, `replacements_set`, `voice_settings`, `voice_generate`, `render`,
  `frame_capture` (un cuadro como imagen, para que el agente vea el resultado) y `editor_open`.
- `editor_open` abre el editor visual en el navegador (`http://127.0.0.1`, con un enlace de un solo uso):
  - pistas separadas de video, voz y subtítulos, con miniaturas y forma de onda;
  - vista previa en vivo, sin armar nada; «Exportar video» hace el MP4 final;
  - deshacer y rehacer, también los cambios del agente;
  - la pestaña **Asistente**, para pedirle cambios a la IA sin salir del editor (usa Claude Code con la cuenta de
    quien lo abrió, y solo puede tocar el montaje);
  - «Cómo suena»: la voz y su velocidad, del proyecto o de una escena; con ElevenLabs, también la expresión y la
    estabilidad.
- La persona y el agente cambian el mismo `edicion.json`, y cada uno ve en vivo lo que hace el otro.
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
