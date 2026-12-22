# Formato de edicion.json

`guion.json` dice qué se graba y qué dice la voz. `edicion.json` dice cómo se monta lo grabado. Lo cambian la persona, desde el editor, y el agente, desde las herramientas del editor.

Si el proyecto no tiene `edicion.json`, la edición es la de siempre: cada escena con su toma y su voz, en orden y con fundido. `ensamblar.mjs` usa `edicion.json` cuando existe; con `--sin-edicion` la ignora.

El montaje tiene dos pistas: **video** (`clips`) y **voz** (`voces`).

```jsonc
{
  "version": 2,
  "revision": 4,                 // la sube cada guardado que cambia algo; no se edita a mano
  "reemplazos": [                // opcional: cómo se dice → cómo se escribe en los subtítulos
    ["bakend", "backend"]
  ],
  "clips": [                     // pista de video, en orden: uno detrás del otro
    {
      "id": "abre",              // un clip de plantilla de motion (ver más abajo)
      "plantilla": "apertura",   // apertura, rejilla, cortina, aurora o cierre
      "duracion": 5,             // s; opcional, cada plantilla tiene la suya
      "textos": { "titulo": "Cómo dar de alta un cliente", "subtitulo": "En tres pasos" }
    },
    {
      "id": "alta-a",            // único entre los clips: letras, números, - y _
      "escena": "02-alta",       // toma video/02-alta.mp4
      "entrada": 0,              // s de la toma donde empieza (0 por defecto)
      "salida": 8,               // s donde termina (null o ausente = hasta el final)
      "ajuste": true,            // ajustar la toma a sus voces vinculadas (lib/ajuste.mjs)
      "transicion": "fundido",   // cómo entra este clip: "fundido" o "corte"
      "pausa_final": 0.8         // s de imagen después de la última palabra de sus voces
    }
  ],
  "voces": [                     // pista de voz
    {
      "id": "alta-a",            // único entre las voces (puede repetir el id de un clip)
      "escena": "02-alta",       // audio audio/02-alta.mp3 y sus tiempos audio/02-alta.json
      "entrada": 0,              // s del audio donde empieza (0 por defecto)
      "salida": 4.2,             // s donde termina (null o ausente = hasta el final)
      "clip": "alta-a",          // vinculada a ese clip; ausente = libre
      "en": 0.4,                 // vinculada: s desde el inicio del clip (0.4 por defecto)
                                 // libre: s del video (obligatorio)
      "subtitulos": [            // opcional: reemplaza los subtítulos de esta voz
        { "ini": 0.1, "fin": 2.5, "texto": "Texto del subtítulo" } // s desde el inicio de la voz
      ]
    }
  ]
}
```

- El archivo se guarda sin los valores por defecto. Solo aparece lo que cambió. Un guardado que no cambia nada no sube la revisión.
- **Voz vinculada:** se mueve con su clip, y el clip ajusta sus pausas para durar lo que sus voces vinculadas (desde su inicio hasta la última palabra, más `pausa_final`).
- **Voz libre:** suena en su segundo del video aunque los clips cambien de orden o de largo. No ajusta ningún clip. Así una voz puede ir sobre el video de otra escena.
- Si una voz termina después del último cuadro, se congela el final. Si dos voces se pisan, se mezclan y el editor lo avisa.
- Para partir una escena se hacen dos clips de la misma `escena` con tramos que se tocan. Partir un clip (en el editor o con `clip_split`) también parte las voces vinculadas que suenan sobre el corte, como una cuchilla que corta video y audio enlazados.
- Los subtítulos salen de la alineación de cada voz y se ubican donde suena. `subtitulos` en una voz los reemplaza a mano; `reemplazos` corrige las grafías fonéticas en los generados.
- `revision` sirve para no pisar cambios: quien guarda con una revisión vieja recibe un error y vuelve a leer.
- La versión 1 (la voz y los subtítulos dentro de cada clip) se convierte sola al leerla.

## Clips de plantilla

Un clip con `plantilla` en vez de `escena` no tiene toma: se dibuja con el motor de `motion/` y la marca del proyecto, a pantalla completa encima del escenario. Lleva `duracion` (opcional, entre la mínima de la plantilla y 60 s) y `textos` (`{ campo: texto }`, una línea cada uno). No lleva `entrada`, `salida` ni `ajuste`; sí `transicion` y `pausa_final`. Una voz vinculada más larga que la plantilla la alarga sin congelarla. Las plantillas, sus campos y sus duraciones los lista `template_list`.

Al exportar, cada plantilla se dibuja en `.trabajo/plantillas/` (se rehace solo si cambian su plantilla, sus textos, su largo o la marca). Bajo una plantilla, la ventana del escenario sostiene el primer cuadro de la escena que sigue, así el fundido de salida muestra la escena y no un doble.

## Marca: `marca.json`

La identidad con la que se dibujan las plantillas. Todos los campos son opcionales; lo que falte toma una paleta neutra.

```jsonc
{
  "nombre": "Acme",                          // lo usa el cierre; hasta 40 caracteres
  "colores": ["#0EA5E9", "#F43F5E", "#22C55E"], // de 2 a 8, #RRGGBB; el primero es el principal
  "oscuro": "#0B0B12",                       // fondo de apertura y aurora
  "claro": "#F5F6FA",                        // fondo de rejilla, cortina y cierre
  "logo": "marca/logo.svg",                  // SVG, PNG, JPG o WebP, hasta 5 MB, dentro del proyecto
  "fuente": "marca/fuente.woff2"             // TTF, OTF, WOFF o WOFF2, hasta 10 MB, dentro del proyecto
}
```

Se cambia con `brand_settings` o desde el editor (Detalles del proyecto › Marca de las plantillas). El logo y la fuente se piden por nombre fijo: nunca se sirve otro archivo. Use una fuente cuya licencia permita incrustarla en video.

## Comandos

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/edicion.mjs" crear --proyecto "tutoriales/<slug>"    # la edición de siempre
node "${CLAUDE_PLUGIN_ROOT}/scripts/edicion.mjs" revisar --proyecto "tutoriales/<slug>"  # valida y muestra la línea de tiempo
node "${CLAUDE_PLUGIN_ROOT}/scripts/editor.mjs" --proyecto "tutoriales/<slug>"           # el editor visual, con vista previa en vivo
node "${CLAUDE_PLUGIN_ROOT}/scripts/ensamblar.mjs" --proyecto "tutoriales/<slug>"         # exporta salida/tutorial.mp4
```
