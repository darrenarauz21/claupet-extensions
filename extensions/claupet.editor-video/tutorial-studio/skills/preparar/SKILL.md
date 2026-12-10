---
name: preparar
description: Prepara esta PC para Tutorial Studio (Chromium, ffmpeg, API key de ElevenLabs) y, si se pide, hace una prueba completa con el proyecto de ejemplo.
argument-hint: "[prueba]"
disable-model-invocation: true
---

# Preparar Tutorial Studio en esta PC

Lanza un solo comando por llamada, sin `&&` ni `cd`, porque en Windows la shell puede ser PowerShell.

1. Corre `node "${CLAUDE_PLUGIN_ROOT}/scripts/preparar.mjs"` con timeout de 600000 ms.
   - La primera vez descarga unos 150 MB en `~/.tutorial-studio`: Chromium de Playwright y, si no hay un ffmpeg del sistema con libx264, `ffmpeg-static`.
   - Muestra el resumen `[ok]` / `[falta]`.
2. Llama a la herramienta `consultar_creditos` del servidor `voz`.
   - Si la herramienta no existe, falta la API key: Claude Code no arranca el servidor sin ella. Pide a la persona que corra `/plugin configure tutorial-studio@tutorial-studio`, pegue su key de ElevenLabs (se guarda en el almacén seguro del sistema) y corra `/reload-plugins`.
   - Si responde 401, la key es inválida.
3. Si `$ARGUMENTS` incluye "prueba", recorre la cadena completa sin gastar créditos:
   1. Corre `node "${CLAUDE_PLUGIN_ROOT}/scripts/preparar.mjs" --demo "tutoriales/demo"`.
   2. Corre `node "${CLAUDE_PLUGIN_ROOT}/scripts/grabar.mjs" --proyecto "tutoriales/demo"` con timeout de 600000 ms.
   3. Corre `node "${CLAUDE_PLUGIN_ROOT}/scripts/ensamblar.mjs" --proyecto "tutoriales/demo"`. Sale un video mudo con un aviso de que falta audio.
   4. Ofrece generar la voz de las 2 escenas con `generar_narracion` (~250 caracteres) para probar también ElevenLabs y luego volver a ensamblar.

Al final, di en una línea si la PC quedó lista y qué falta si no.
