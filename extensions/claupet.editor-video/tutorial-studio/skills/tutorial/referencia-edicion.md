# Formato de edicion.json

`guion.json` dice qué se graba y qué dice la voz. `edicion.json` dice cómo se monta lo grabado: qué tomas van, en qué orden, cortadas dónde y cómo se unen. Lo cambian la persona, desde el editor, y el agente, desde las herramientas del editor.

Si el proyecto no tiene `edicion.json`, la edición es la de siempre: cada escena del guion, completa, en su orden y con fundido. `ensamblar.mjs` usa `edicion.json` cuando existe; con `--sin-edicion` la ignora.

```jsonc
{
  "version": 1,                 // formato
  "revision": 4,                // la sube cada guardado; no se edita a mano
  "reemplazos": [               // opcional: cómo se dice → cómo se escribe en los subtítulos
    ["bakend", "backend"]
  ],
  "clips": [
    {
      "id": "alta-a",           // único: letras, números, - y _
      "escena": "02-alta",      // toma video/02-alta.mp4 y voz audio/02-alta.mp3
      "entrada": 0,             // s de la toma donde empieza el clip (0 por defecto)
      "salida": 8,              // s donde termina (null o ausente = hasta el final)
      "voz": { "entrada": 0, "salida": 4.2 }, // tramo de la voz; true = completa; false = sin voz
      "ajuste": true,           // ajustar la toma a su voz (lib/ajuste.mjs)
      "transicion": "fundido",  // cómo entra este clip: "fundido" o "corte"
      "pausa_inicio": 0.4,      // s de imagen antes de que hable
      "pausa_final": 0.8,       // s de imagen después de la última palabra
      "subtitulos": [           // opcional: reemplaza los subtítulos de este clip
        { "ini": 0.5, "fin": 3, "texto": "Texto del subtítulo" } // s desde el inicio del clip
      ]
    }
  ]
}
```

- El archivo se guarda sin los valores por defecto. Solo aparece lo que cambió.
- El orden de `clips` es el orden del video. Una escena puede aparecer en varios clips (para partirla) o en ninguno (para sacarla).
- Para partir una escena en dos, se hacen dos clips de la misma `escena`, con tramos de toma y de voz que se tocan. Una palabra que cruza el corte de la voz va al subtítulo del clip donde cae su mitad.
- La `transicion` del primer clip no se usa. Sin escenario no hay fundidos: todo se une con corte.
- Los subtítulos se generan de la alineación de la voz. `subtitulos` en un clip los reemplaza a mano; `reemplazos` corrige las grafías fonéticas en los generados.
- `revision` sirve para no pisar cambios: quien guarda con una revisión vieja recibe un error y vuelve a leer.

## Comandos

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/edicion.mjs" crear --proyecto "tutoriales/<slug>"    # la edición de siempre
node "${CLAUDE_PLUGIN_ROOT}/scripts/edicion.mjs" revisar --proyecto "tutoriales/<slug>"  # valida y muestra la línea de tiempo
node "${CLAUDE_PLUGIN_ROOT}/scripts/ensamblar.mjs" --proyecto "tutoriales/<slug>" --borrador  # salida/borrador.mp4, 1280×720, rápido
```
