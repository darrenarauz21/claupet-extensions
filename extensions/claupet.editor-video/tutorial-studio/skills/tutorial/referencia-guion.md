# Formato de guion.json

```jsonc
{
  "titulo": "Cómo registrar un cliente",      // informativo
  "url": "https://sistema.ejemplo.com/clientes", // url por defecto de cada escena
  "ancho": 1600,                                // ancho del navegador en px (alto = 16:9)
  "voz": "<voice_id>",                          // opcional; si no, la del plugin
  "voz_ajustes": { "velocidad": 1, "estabilidad": 0.5, "estilo": 0 }, // opcional: cómo suena
  "sesion": ".sesion/estado.json",              // opcional; creada con sesion.mjs
  "idioma_subtitulos": "spa",                   // ISO 639-2 de la pista de subtítulos
  "showreel": ["--auto-annotate"],              // opcional: flags extra de rec.mjs para todas las tomas
  "escenario": { "barra": "sistema.ejemplo.com" }, // opcional: texto de la barra de la ventana
                                                // (por defecto, el dominio de "url"); false = toma cruda
  "escenas": [
    {
      "id": "01-ingreso",                       // nombre de archivo: letras, números, - y _
      "url": "https://sistema.ejemplo.com/clientes/nuevo", // opcional, pisa la general
      "narracion": "Texto que dirá la voz en esta escena.", // "" = escena muda
      "pasos": [ /* pasos de showreel rec.mjs */ ],
      "showreel": [],                           // opcional: flags extra solo para esta toma
      "voz": "<voice_id>",                      // opcional: otra voz solo para esta escena
      "voz_ajustes": { "velocidad": 0.95 }      // opcional: pisa los del proyecto en esta escena
    }
  ]
}
```

- Una `url` sin esquema (`sitio/index.html`) se toma como un archivo relativo a la carpeta del proyecto.
- `voz_ajustes`: `velocidad` de 0.7 a 1.2; `estabilidad` de 0 a 1 (más alto, lectura más pareja); `estilo` de 0 a 1 (más alto, más interpretación; por encima de 0.4 suena a locutor de tráiler). Se eligen también en el editor, en «Cómo suena».
- El orden de `escenas` es el orden del video.
- La narración de cada escena empieza 0.4 s después de que arranca su toma.
- `ensamblar.mjs` ajusta la duración de cada toma a su voz alargando o acortando las pausas. Igual conviene grabar sin prisa: alargar una pausa sirve, pero una toma con espacio para respirar se ve mejor.

## Pasos de showreel más usados

Lista completa: `grabar.mjs --grammar`.

| Paso | Ejemplo |
|---|---|
| Título centrado | `{ "modal": "Cómo registrar un cliente" }` |
| Ir a una sección | `{ "scrollTo": "#alta", "note": "Formulario de alta", "arrow": true }` |
| Escribir | `{ "fill": "#nombre", "text": "Ana Castillo" }` |
| Elegir en un select | `{ "select": "#plan", "option": "Profesional" }` (el texto visible de la opción, no su `value`) |
| Clic | `{ "click": "#guardar", "note": "Cliente guardado", "arrow": true }` |
| Acercar la cámara | `{ "camera": ".tabla", "zoom": 1.6 }` … luego `{ "camera": "out" }` |
| Esperar | `{ "wait": 2000 }` (ms; también como clave extra en otro paso) |
| Nombre de pantalla | `"screen": "Clientes"` en cualquier paso: etiqueta fija arriba |
| Ocultar ruido | `{ "hide": "#chat-widget" }` · difuminar datos: `{ "blur": ".dni" }` |

## Ejemplo completo

Está en `ejemplos/demo/guion.json` dentro de la carpeta del plugin, junto con la página que graba. `preparar.mjs --demo <dir>` lo copia a una carpeta de trabajo.
