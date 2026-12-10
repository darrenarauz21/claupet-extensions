# Editor de video

Edita el montaje de los video-tutoriales de **Tutorial Studio** sin regrabar ni gastar voz: cortar una escena,
partirla en dos, cambiar el orden, quitar un fundido, ajustar pausas o corregir un subtítulo.

- Ocupa la ranura `mcp`: Claupet suma el servidor `tutorial-editor` a cada agente al abrirlo, y el agente lo arranca
  en la carpeta de su sesión. Solo trabaja con proyectos dentro de esa carpeta o, si la sesión es un worktree de git, de la carpeta principal del repositorio.
- Herramientas: `timeline_read`, `voice_words`, `clip_update`, `clip_split`, `clip_move`, `clip_add`, `clip_remove`,
  `replacements_set`, `render`, `frame_capture` (un cuadro como imagen, para que el agente vea el resultado) y
  `editor_open`.
- `editor_open` abre un editor visual en el navegador (`http://127.0.0.1`, con un enlace de un solo uso): vista
  previa, línea de tiempo, recortes y subtítulos. La persona y el agente cambian el mismo `edicion.json`, y cada uno
  ve en vivo lo que hace el otro.
- Ocupa también la ranura `agent` con el especialista **Editor de video**, que sabe usar esas herramientas.

Necesita [Node.js](https://nodejs.org) (sin dependencias). Para armar el video usa ffmpeg y Chromium: la primera
vez, la herramienta que los necesite da el comando que los descarga (unos 150 MB, en `~/.tutorial-studio`).

Los proyectos los crea Tutorial Studio (`/tutorial`): una carpeta con `guion.json`, las tomas en `video/` y la voz en
`audio/`. El formato del montaje está en `tutorial-studio/skills/tutorial/referencia-edicion.md`.

**Código:** `tutorial-studio/` es una copia del plugin Tutorial Studio sin lo propio de Claude Code (`.claude-plugin/`
y `.mcp.json`). Si cambia allá, se copia aquí entera y se publica una versión nueva de la extensión: Claupet no
necesita actualizarse.

**Pruebas:** `node --test tests` en la raíz de este repositorio.

---

# Video editor

Edits the cut of **Tutorial Studio** video tutorials without re-recording or spending voice: trim a scene, split it,
reorder, drop a fade, adjust pauses or fix a subtitle. It fills the `mcp` slot with the `tutorial-editor` server
(started by each agent in its session folder, and limited to projects inside it) and the `agent` slot with the
**Video editor** specialist. `editor_open` opens a visual editor in the browser (`http://127.0.0.1`, single-use link);
the person and the agent change the same `edicion.json` and see each other's changes live.

Needs [Node.js](https://nodejs.org). Rendering uses ffmpeg and Chromium: the first tool that needs them returns the
command that downloads them (about 150 MB, into `~/.tutorial-studio`).

`tutorial-studio/` is a copy of the Tutorial Studio plugin without its Claude Code files. When it changes there, copy
it again and publish a new version of the extension.

Tests: `node --test tests` at the root of this repository.
