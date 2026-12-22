# Formato de comercial.json

`"pelicula"` elige `venta` (por defecto) o `agentes`; cada una tiene sus campos.

## Película `venta`

Solo van los campos que cambian; el resto sale de `comercial/brief.json` y de la marca del proyecto (`marca.json`: `nombre` → `brand`, el primer color → la gama principal, el segundo y el tercero → `lime` y `mint`). Lo que se escribe en `comercial.json` manda sobre la marca.

```jsonc
{
  "brand": "Pulse",          // la marca del cierre y del checkout; hasta 14 caracteres
  "event": "Pulse",          // el evento o producto; hasta 14
  "city": "Madrid",          // hasta 16
  "date": "24 ago",          // hasta 9
  "time": "22:00",           // hasta 8
  "currency": "€",           // £, $ o €
  "unitPrice": 35,           // entero de 10 a 49 (el total de dos entradas tiene que entrar en el botón)
  "idioma": "es",            // textos de la película: "es" o "en"
  "blue": "#e8453c",         // principal: botón, fondos, pase
  "purple": "#d03e36", "highlight": "#ec6a63", "shade": "#a3302a",  // variantes del principal
  "lime": "#ffd23f", "mint": "#3ddc97",   // aforo, papeles y bandas del cierre
  "musica": "audio/tema.mp3", // opcional: otra música (MP3, WAV, M4A, OGG o FLAC, hasta 25 MB)
  "escena": "escena.js"       // opcional: una escena propia, para otro producto (ver abajo)
}
```

### Guion cuadro a cuadro (segundos)

| Tiempo | Qué se ve | Dónde se cambia (`comercial/escena.js`) |
|---|---|---|
| 0–2.21 | Lámina de detalle, el plano se abre y tres pases en abanico: "A la venta." | `ticketMap`, `ticket`, `renderFirst`, `wiggle` |
| 2.21–4.76 | El mismo pase entra al checkout; se suma una segunda entrada y se paga. | `checkout`, `point` |
| 4.76–6.25 | Una onda de pago se vuelve un check que se achica en un asiento. | `checkout`, `arena`, `tick` |
| 6.25–8.8 | Los asientos se llenan en orden y el contador sube a 500. | `seats`, `odometer`, `arena` |
| 8.8–10.55 | Una cápsula se abre en "Agotado." y vuelan talones de papel. | `burst`, `stubdata`, `smallTickets` |
| 10.55–12.5 | Bandas diagonales de color revelan la marca. | `finish`, `marca` |

La música va a 125 BPM: los toques principales caen en 3.41 y 4.35, la campana empieza en 4.80 y el último adorno en 11.04. Los textos por idioma están en `TEXTOS`, al principio de `escena.js`.

## Película `agentes`

Los valores por defecto están en `comercial/agentes/brief.json`. De la marca toma `nombre` → `brand`, el primer color → `acento` y el logo.

```jsonc
{
  "pelicula": "agentes",
  "brand": "Claupet",        // hasta 14 caracteres
  "producto": "Console",     // opcional, hasta 14: va después de la marca en el cierre
  "lema": "",                // opcional, hasta 48; vacío usa el de la escena
  "apoyo": "Claude Code · Codex · Gemini",  // opcional, hasta 60
  "idioma": "es",            // "es" o "en"
  "acento": "#d97757",       // sobre fondo oscuro
  "musica": "audio/tema.mp3", "escena": "escena.js"  // opcionales, como en venta
}
```

| Tiempo | Qué se ve | Dónde se cambia (`comercial/agentes/escena.js`) |
|---|---|---|
| 0–1.92 | Se escribe la instrucción y se envía. | `consola`, `TECLEO`, `ENVIA` |
| 1.92–4.35 | Los pasos del agente en vivo, con el diff línea por línea. | `consola`, `DIFF1`, `DIFF2`, `camaraConsola` |
| 4.35–6.4 | Tres agentes a la vez, cada uno en su rama. | `AGENTES`, `panelAgente` |
| 6.4–8.8 | El tablero avanza hasta 100. | `RUTAS`, `HECHAS`, `tablero` |
| 8.8–12.5 | Las líneas se vuelven píxeles, arman el ícono y queda la marca. | `icono`, `cierre` |

El ícono del cierre es el logo de la marca; sin logo, la inicial de la marca (o el ícono de Claupet si la marca es Claupet). La música sigue los segundos de la escena y se rehace con `comercial/agentes/score.py`.

## Escena propia (otro producto)

Para contar otro producto con el mismo ritmo, copia la escena de la película más parecida (`comercial/escena.js` o `comercial/agentes/escena.js`) a la carpeta del comercial, cámbiala y nómbrala en `"escena"`. Los campos y las fuentes son los de su `"pelicula"`. Reemplaza a la de serie solo en ese comercial; corre en la misma página aislada, sin red. Conserva `window.draw(t)`, la duración de 12.5 s y los tiempos de la tabla, cambia el objeto, las etiquetas, la prueba de éxito y el cierre, y deja los textos del producto en constantes al principio del archivo. Los datos que muestre (contadores, porcentajes) son ilustrativos: no los presentes como reales.

## Salidas

- `salida/comercial.html`: la película en un solo archivo (escena, Three.js, fuente, música y logo incrustados).
- `salida/comercial-borrador.mp4`: 960 px, 30 fps, una muestra por cuadro.
- `salida/comercial.mp4`: por defecto 1920 px, 60 fps y 5 muestras por cuadro (desenfoque de movimiento); el máster es 3840 px. A 60 fps son 750 cuadros y 12.5 s de audio estéreo.
- `revision/`: los cuadros de `comercial.mjs cuadros`.
