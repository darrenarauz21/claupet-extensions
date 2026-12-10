---
name: tutorial
description: Crea un video-tutorial narrado de un sistema web. Escribe el guion por escenas, graba el navegador con showreel, genera la voz con ElevenLabs y entrega un MP4 con subtítulos. Úsalo cuando pidan "haz un tutorial de…", "graba cómo se hace… en el sistema", "video explicativo / capacitación del sistema", "make a tutorial video".
argument-hint: "[url del sistema] [qué debe enseñar]"
---

# Tutorial Studio

Produce un video-tutorial de un **sistema web** a partir de una URL y un objetivo ("cómo registrar un cliente").

**Antes de escribir el guion, lee `${CLAUDE_PLUGIN_ROOT}/skills/tutorial/metodo-premium.md`.**
No es documentación de consulta: define el acabado. La pantalla nunca se muestra
cruda — la ventana flota sobre un escenario con degradado, el cursor se desliza,
el zoom acompaña y la voz entra sincronizada con cada acción. Ahí están la
gramática de pasos de showreel, el CSS del escenario y lo que nunca se hace.

Scripts (Node, funcionan igual en macOS y Windows):

- `node "${CLAUDE_PLUGIN_ROOT}/scripts/preparar.mjs"`
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/sesion.mjs"`
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/inspeccionar.mjs"`
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/grabar.mjs"`
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/ensamblar.mjs"`
- `node "${CLAUDE_PLUGIN_ROOT}/scripts/verificar-voz.mjs"`

La voz se genera con las herramientas MCP del servidor `voz`: `generar_narracion`, `listar_voces` y `consultar_creditos`.

**Reglas de shell:** lanza un solo comando por llamada, sin `&&`, sin `cd` y con las rutas entre comillas. En Windows la shell puede ser PowerShell.

## Flujo

### 0. Revisar la PC (cada vez)

1. Corre `preparar.mjs --revisar`.
2. Si falta algo, corre `preparar.mjs` sin argumentos con timeout de 600000 ms. La primera vez descarga ~150 MB.
3. Llama a `consultar_creditos`. Así confirmas que la API key funciona y sabes cuántos caracteres quedan.
   - Si la herramienta **no existe**, el servidor `voz` no arrancó porque falta la API key: Claude Code no inicia el servidor sin ella. Pide a la persona que corra `/plugin configure tutorial-studio@tutorial-studio`, pegue su key de ElevenLabs y luego corra `/reload-plugins`.
   - Mientras tanto se puede escribir el guion, validar selectores y grabar, porque eso no necesita la voz.

### 1. Entender el pedido

Confirma estos puntos y pregunta solo lo que no esté claro:

- URL y objetivo.
- Público.
- Idioma.
- Si el sistema pide login.

Si pide login:

1. Corre `sesion.mjs --proyecto "<dir>" --url "<login>"` con timeout de 600000 ms.
2. La persona entra en la ventana que se abre y la cierra.
3. Pon `"sesion": ".sesion/estado.json"` en el guion.

Nunca escribas contraseñas en el guion.

### 2. Escribir el guion

1. Crea `tutoriales/<slug>/guion.json` en la carpeta de trabajo. El formato está en [referencia-guion.md](referencia-guion.md).
2. Para encontrar selectores, corre `inspeccionar.mjs --proyecto "<dir>" --url "<url>"` en cada pantalla. Lista botones, enlaces, campos y selects con un selector CSS único, su texto y las opciones de cada select. Usa la sesión del guion si existe. No adivines selectores.
3. Muestra a la persona la lista de escenas con su narración y **espera su aprobación**. La voz gasta créditos; grabar es gratis.

Pautas para el guion:

- **Una escena = una toma desde su `url` en un navegador nuevo.** El estado no pasa de una escena a otra. Corta donde haya una URL a la que se pueda volver, o junta en una escena lo que dependa de lo anterior.
- **Narración:** de 1 a 3 frases por escena, en segunda persona ("presiona Guardar"), escrita como se pronuncia. Escribe los números y siglas como deben sonar. No leas selectores ni rutas técnicas.
- **Duración:** unas 150 palabras por minuto. Cada paso de showreel con `note` dura al menos 4.5 s, así que la narración debe cubrir los pasos de su escena.
- **Pasos:** usa la gramática de showreel. `node "${CLAUDE_PLUGIN_ROOT}/scripts/grabar.mjs" --grammar click,fill,select,note` imprime solo esas filas. Los presets de `${CLAUDE_PLUGIN_ROOT}/vendor/showreel/scripts/presets/` sirven de punto de partida. Las formas prohibidas están en `${CLAUDE_PLUGIN_ROOT}/vendor/showreel/skills/showreel/references/rec-cookbook.md`.
- Usa datos de ejemplo ficticios en los `fill`.

### 3. Validar selectores (gratis)

1. Corre `grabar.mjs --proyecto "<dir>" --dry`.
2. Corrige cada `[MISS]` y repite hasta que no quede ninguno.

### 4. Generar la voz (gasta créditos)

Por cada escena con narración, llama a `generar_narracion` con:

- `salida`: la ruta **absoluta** de `<dir>/audio/<id>.mp3`.
- `voice_id`: la voz de la escena (`escena.voz`) o la del guion (`guion.voz`), si hay una.
- `velocidad`, `estabilidad` y `estilo`: los de `escena.voz_ajustes` o, si no, los de `guion.voz_ajustes`, si los hay.
- `texto_anterior` y `texto_siguiente`: las narraciones vecinas, para que la entonación sea continua.

Si no hay voz configurada ni `guion.voz`, usa `listar_voces` (prueba `buscar: "spanish"`), propón 2 o 3 voces y guarda la elegida en `guion.voz`.

No regeneres un audio que no cambió.

**Verifica la voz antes de seguir:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/verificar-voz.mjs" "<dir>/audio" --transcribir`.

- Revisa cada escena contra su texto. ElevenLabs a veces repite, agrega o salta una palabra aunque el guion esté bien.
- Una escena con **ERROR** se regenera, solo esa, y se vuelve a verificar.
- Lo marcado **REVISAR** se escucha en su recorte (`audio/revision/`) antes de decidir: Whisper también se equivoca.

### 5. Grabar

1. Asegúrate de que el sistema esté en un estado limpio.
2. Corre `grabar.mjs --proyecto "<dir>"`. Para repetir solo una escena, agrega `--escena <id>`.
3. Si showreel rechaza un paso con `[not-actionable]`, restablece el estado de la app y regraba. No uses `--no-safeguards`.

### 6. Ensamblar

1. Corre `ensamblar.mjs --proyecto "<dir>"`. Por defecto hace dos cosas:
   - **Ajusta cada toma a su voz.** Acorta o alarga solo las pausas, los tramos en que la imagen está quieta, como una nota en pantalla. El cursor, el tecleo y los fundidos quedan a su velocidad real. La columna `ajuste` dice qué se hizo.
   - **Monta el escenario.** El video sale en 1920×1080, con la toma flotando en una ventana con sombra sobre un degradado y un fundido entre escenas. La barra de la ventana muestra el dominio del sistema.
2. La tabla compara, por escena, la duración del video y de la voz, y muestra lo que se congeló y lo que se ajustó.
3. Lee los avisos:
   - **"se congela el final":** la toma no tenía pausas para alargar. Agrega `wait` (en ms) a sus pasos o acorta la narración.
   - **"se aceleró ×N":** recortar las pausas no alcanzó. Alarga la narración o quita pasos.

   En los dos casos, regraba **solo esa escena** y vuelve a ensamblar.
4. `--sin-escenario` entrega la toma cruda en su tamaño original. `--sin-ajuste` desactiva el ajuste de pausas.

### 7. Entregar

Informa:

- La ruta de `salida/tutorial.mp4` y de `salida/tutorial.srt`.
- La duración total.
- Los caracteres usados (vuelve a llamar a `consultar_creditos`).
- Que el montaje se puede ajustar sin regrabar ni gastar voz (cortes, orden, fundidos, subtítulos) con `/tutorial-studio:editar` o en el editor visual.

## Archivos del proyecto

```
tutoriales/<slug>/
  guion.json            fuente única: escenas, narración, pasos
  .sesion/estado.json   cookies del login (secreto: no compartir ni subir a git)
  audio/<id>.mp3|.json  voz + tiempos por carácter (para subtítulos)
  video/<id>.mp4        toma de showreel por escena
  salida/tutorial.mp4   resultado final (+ tutorial.srt)
```
