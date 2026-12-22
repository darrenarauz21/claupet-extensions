---
name: animado
description: Crea un video explicativo animado con narración, sin grabar pantalla. Motion graphics dibujados en HTML+GSAP y renderizados con HyperFrames, con la voz de ElevenLabs marcando los tiempos. Úsalo cuando pidan "haz un video explicando…", "video animado de…", "explica X en video", "motion graphics", "video de capacitación sobre un concepto" — o cuando el tema sea una idea, una arquitectura o un proceso, y no un sistema web que se pueda grabar.
argument-hint: "[qué debe explicar el video]"
---

# Video animado narrado

Produce un MP4 de motion graphics con narración a partir de un tema. **No graba
pantalla**: todo se dibuja en HTML + CSS + GSAP y se renderiza cuadro por cuadro.

> Si lo que piden es **grabar un sistema web** (mostrar cómo se registra un
> cliente, dónde queda un botón), esa es la skill `tutorial`, no esta. Si es
> un **video promocional sin narración paso a paso** (lanzamiento, teaser),
> es la skill `film`, que arma la pieza con las plantillas de motion.

## 1. Preparar la PC (solo la primera vez)

Lanza un solo comando por llamada, sin `&&` ni `cd`: en Windows la shell puede ser PowerShell.

Corre `node "${CLAUDE_PLUGIN_ROOT}/scripts/preparar-animado.mjs"` con timeout de 600000 ms.

Instala lo que falte: ffmpeg, las skills de HyperFrames en `~/.claude/skills` y
el CLI en la caché de npx.

- Si instaló las skills de HyperFrames por primera vez, **pide reiniciar Claude Code**
  antes de seguir: sin reiniciar no se cargan.
- Si imprime `PATH_FFMPEG=...`, **guarda esa ruta**: hay que anteponerla al PATH
  en cada `npm run render` o el render falla con "FFmpeg not found".
- Para la voz, llama a `consultar_creditos` del servidor `voz`. Si la herramienta
  no existe, falta la API key: pide correr `/plugin configure tutorial-studio@tutorial-studio`
  y luego `/reload-plugins`.

## 2. Leer el método antes de escribir nada

**Lee `${CLAUDE_PLUGIN_ROOT}/skills/animado/metodo.md` completo.** No es
documentación de consulta: es el contrato. Lleva el sistema visual aprobado, el
catálogo de formatos, los cinco bugs que siempre aparecen y los umbrales del check.
Producir sin leerlo da videos que el cliente rechaza.

## 3. El orden de trabajo

1. **Verificar la fuente de verdad.** Si el tema sale de un repositorio o un
   documento, léelo y confirma cada dato: rutas, puertos, nombres, versiones.
   **No inventes lo que no pudiste confirmar** — dilo y pide el dato, o redacta
   la escena para no afirmarlo.
2. **Escribir `GUION.md`** con las escenas: para cada una, qué se anima y la voz
   en off palabra por palabra. **Mostrarlo y esperar aprobación** antes de producir.
3. **Generar el audio completo de una sola pasada** con `generar_narracion`, en
   `assets/audio/narracion.mp3`. Un párrafo por escena, separados por una línea en blanco.
4. **Verificar la voz antes de animar nada:**
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/verificar-voz.mjs" "<toma>.mp3" ["<otra>.mp3"] --transcribir`.
   - ElevenLabs a veces repite, agrega o salta una palabra. El guion está bien, pero el audio no.
   - Una toma con **ERROR** no se usa: se regenera.
   - Lo marcado **REVISAR** se escucha en su recorte (`revision/`) antes de decidir.
   - Si hay varias tomas, se elige la **recomendada**: primero la que no tiene errores y, entre esas, la de mejores pausas. Nunca se elige solo por las pausas.
5. **Anclar:** `node "${CLAUDE_PLUGIN_ROOT}/scripts/anclar.mjs" --proyecto "<dir>"`.
   - Calcula los cortes (`cortes.json`) y pone las duraciones en `index.html`.
   - Escribe en cada escena el bloque `ANCLAS`, con `DUR`, `PALABRAS`, `ancla()` y `anclaFin()`.
   - Las animaciones se anclan a frases: `tl.to(el, {…}, ancla("lo ataca") - 0.06)`. **Nunca a segundos escritos a mano.**
   - Si se cambia de toma o se regenera la voz, se vuelve a correr y todo se reajusta solo.
6. **Construir 2 o 3 escenas de muestra** con los formatos nuevos y validarlas
   con la persona antes de invertir en el resto.
7. Construir el resto. Montar en `index.html` con el audio.
8. `npm run check` hasta **0 errores** → `npx hyperframes snapshot` → **mirar los frames**.
9. Renderizar (recordando el PATH de ffmpeg).
10. Escribir y mantener `ESTADO.md`.

## 4. Lo que nunca se salta

- **La voz es el reloj.** El audio primero; los tiempos salen de la alineación (`anclar.mjs`).
- **Verificar la voz.** Un check que pasa no dice qué se oye. La toma se verifica con
  `verificar-voz.mjs` antes de animar, y el video terminado se escucha completo una vez.
- **Mirar los frames.** Un check que pasa no dice cómo se ve. Los peores errores
  —un elemento fuera de pantalla, un orden que contradice a la voz— el check no
  los detecta.
- **Cero tramos congelados.** Cada escena lleva su halo ambiente (ver el método).
  Nunca silenciar `dead_stretch` con `data-hold`.
- **Aprobación antes de producir.** El guion primero, las escenas de muestra después.

## 5. Comandos

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/verificar-voz.mjs" a.mp3 b.mp3 --transcribir   # ¿dice el guion? ¿cuál uso?
node "${CLAUDE_PLUGIN_ROOT}/scripts/anclar.mjs" --proyecto <carpeta>                # cortes + duraciones + anclas
npx hyperframes init <carpeta>     # crea el proyecto
npm run check                      # lint + runtime + layout + motion + contraste
npx hyperframes snapshot --at 20,45,70   # frames para revisar
npm run render                     # MP4 (antepón el PATH de ffmpeg si hace falta)
npx hyperframes preview --background     # preview para que la persona lo vea en movimiento
npx hyperframes preview --stop           # pararlo antes de reescribir escenas en lote
```
