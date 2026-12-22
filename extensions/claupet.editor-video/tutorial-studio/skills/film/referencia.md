# Formato de film.json

Un film es una carpeta con `film.json`, `marca.json` (formato en `skills/tutorial/referencia-edicion.md`) y los audios que nombre. Todas las rutas son relativas a la carpeta del film y tienen que quedar dentro de ella.

```jsonc
{
  "titulo": "Lanzamiento",       // para la consola y los registros
  "tamano": "1080p",             // "1080p" (1920×1080) o "4k" (3840×2160)
  "fps": 30,                     // 24, 25, 30 o 60
  "idioma": "es",                // textos por defecto de las plantillas: "es" o "en"
  "escenas": [                   // en orden; hasta 40
    {
      "id": "abre",              // único: letras, números, - y _
      "plantilla": "apertura",   // apertura, rejilla, cortina, aurora o cierre
      "duracion": 5,             // s; opcional (cada plantilla tiene la suya), hasta 60
      "textos": { "titulo": "Lanzamiento", "subtitulo": "Lo nuevo, en un minuto" },
      "transicion": "fundido"    // cómo entra esta escena: "fundido" (0.5 s) o "corte"
    }
  ],
  "audio": {                     // opcional
    "musica": "audio/musica.mp3",// se repite si es corta y baja al final
    "volumen": 0.8,              // 0 a 2
    "atenuar": true,             // la música baja mientras hablan las voces
    "voces": [
      { "archivo": "audio/voz-1.wav", "en": 1.2, "volumen": 1 }  // en = segundo del film
    ],
    "efectos": [                 // suenan en su segundo y no bajan la música
      { "archivo": "audio/clic.mp3", "en": 5.1, "volumen": 0.8 }
    ]
  }
}
```

- Las escenas van una detrás de la otra: la línea de tiempo es la suma de sus duraciones. El fundido no la corre: la escena que se va se dibuja medio segundo más larga y sigue en movimiento mientras entra la siguiente.
- Los campos de texto de cada plantilla y su largo máximo los da `template_list` (o `describirPlantillas()` en `motion/catalogo.js`).
- Audios: MP3, WAV, M4A, AAC, OGG o FLAC. La música y los efectos se pueden generar con la skill `sonido` (`music_generate`, `sound_generate`).
- Las escenas dibujadas quedan en `.trabajo/film/` y solo se rehacen si cambian su plantilla, sus textos, su duración, la marca, el tamaño o los fps.
- Salidas: `salida/film.mp4` (final) y `salida/film-borrador.mp4` (1280×720, 30 fps). `revision/` guarda los cuadros de `film.mjs cuadros`.
