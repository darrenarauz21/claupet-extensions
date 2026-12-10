# Método: grabación de pantalla premium

Cómo convertir una captura de pantalla en un tutorial que parece de producto,
no una grabación casera.

**La regla que ordena todo:** la pantalla nunca se muestra cruda y a pantalla
completa. La ventana **flota centrada** sobre un escenario con degradado, con
esquinas redondeadas y sombra. Eso es lo que separa un tutorial premium de un
screencast.

> Todo lo que sigue está **verificado produciendo el video 2.1 de INADEH BI**
> (oct. 2026, aprobado por el cliente). Lo marcado como "costó" son horas
> perdidas que no hay que volver a perder.

---

## 1. Las tres capas

| Capa | Quién la hace | Qué aporta |
|---|---|---|
| **La aplicación** | showreel (Playwright) | La interfaz real, el cursor, los clics, el zoom, los resaltados |
| **El escenario** | HyperFrames (HTML+CSS) | El degradado, la ventana flotante redondeada, la sombra, los títulos |
| **La voz** | ElevenLabs | La narración, sincronizada con cada acción |

Nunca se mezcla: showreel **no** dibuja el fondo bonito, y HyperFrames **no**
toca la interfaz. Cada capa hace lo suyo.

---

## 2. Capa 1 — Grabar con showreel

### Nunca modificar la interfaz
Se graba el sistema **tal como es**. No se inventan botones, no se cambian
textos, no se maquillan pantallas. Si algo se ve mal en el sistema, se reporta;
no se arregla en el video.

### La gramática de pasos
`steps.json` es un arreglo de pasos. Cada uno ancla a un **selector real** de la
página — por eso las marcas nunca se desalinean aunque cambie la resolución.

```json
[
  { "hide": ".cookie-banner" },
  { "screen": "Ingreso", "topbar": "INADEH BI · Administración" },
  { "fill": "input#usuario", "text": "super_admin", "note": "El usuario institucional", "glide": true },
  { "fill": "input#clave", "text": "••••••••", "blur": "input#clave" },
  { "click": "button[type=submit]", "zoom": true },
  { "screen": "Inicio", "click": "nav a[href='/admin']", "note": "Aquí vive todo lo administrativo", "arrow": true },
  { "zoom": ".admin-menu", "badge": 1, "marks": [
      { "sel": "a[href='/admin/datos']", "badge": "1.1" },
      { "sel": "a[href='/admin/ia']",    "badge": "1.2" }
  ]},
  { "zoom": "out" }
]
```

| Clave | Para qué |
|---|---|
| `click` / `scrollTo` | El selector ancla del paso |
| `fill` + `text` | Escribe carácter por carácter, con eventos reales (`delay` en ms/char, 45 por defecto) |
| `select` + `option` | Los desplegables nativos no se ven en headless: showreel dibuja un panel con las opciones **reales** |
| `note` | Píldora de texto junto al elemento |
| `arrow` | Línea de la píldora al elemento |
| `badge` | Número en la esquina del elemento |
| `rect` / `circle` | Marcador minimalista sobre el elemento |
| `marks` | Objetivos secundarios dentro del paso (1.1, 1.2…) |
| `zoom: ".sel"` | Acercamiento suave con paneo; persiste hasta `"out"` |
| `zoom: true` | En un paso de clic: acerca hacia el objetivo antes de que llegue el cursor |
| `camera: {sel, zoom}` | Escala explícita, 1 a 3 |
| `glide: true` | El cursor camina hasta el elemento **antes** de que aparezcan las marcas |
| `blur: ".sel"` | Difumina ese elemento el resto de la toma — **para las contraseñas** |
| `hide: ".sel"` | Lo quita de la vista: banners de cookies, widgets de chat, ruido |
| `modal` | Tarjeta descriptiva, centrada sobre fondo atenuado o anclada en una esquina |

### Reglas de composición
- **Limpiar primero.** El primer paso de cada toma usa `hide` para eliminar todo
  lo que no sea la aplicación.
- **El cursor siempre con `glide`.** Que el ojo siga al puntero hasta la cosa
  explicada. Un clic que aparece de la nada no se entiende.
- **Zoom cuando hay que mostrar un detalle**, y `zoom: "out"` al terminar.
  Nunca dejar la cámara acercada al cambiar de tema.
- **Una marca por idea.** Si todo está resaltado, nada está resaltado.
- **Las contraseñas van con `blur`.** Nunca se ven, ni siquiera en puntitos, si
  el campo revela la longitud real.
- **Grabar sin prisa.** Alargar un clip es fácil; acortarlo no.

### El comando
```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/grabar.mjs" --proyecto <carpeta>
```

Para el flujo premium hay que pedir **mp4 y el sidecar de tiempos**:
`--mp4 --keep-webm`, que escribe `<out>.timeline.json`:

```json
{ "trimSec": 0.4, "width": 1366, "height": 768, "fps": 30,
  "steps": [ {"i":0, "t0":0.00, "t1":2.31, "label":"..."}, ... ] }
```

**Ese archivo es el que permite sincronizar la voz con cada acción.** Los `t0`/`t1`
son relativos al inicio ya recortado.

---

## 3. Capa 2 — El escenario en HyperFrames

> **`ensamblar.mjs` ya monta este escenario solo** (`scripts/lib/escenario.mjs`).
> Usa el CSS de esta sección:
>
> - degradado morado y azul que deriva despacio de principio a fin;
> - ventana de 1600 px con barra de 52 px, radio de 20 px y sombra;
> - la ventana entra subiendo y sale con un fundido;
> - fundido de 0.4 s entre escenas, solo dentro de la ventana.
>
> El resultado es un MP4 de 1920×1080. Una toma de 1600 px de ancho entra 1:1,
> sin reescalar, así que el texto de la interfaz queda nítido. Lo que sigue
> hace falta solo para lo que el escenario automático no hace: momentos de
> pizarra, títulos cinéticos y efectos pedidos en el guion. En ese caso,
> ensambla con `--sin-escenario` y monta en HyperFrames.

La grabación entra como `<video muted>` dentro de una composición. Todo lo demás
—degradado, marco, sombra, títulos— es HTML y CSS.

```html
<div class="stage" id="e1-stage">
  <div class="win" id="e1-win">
    <div class="chrome">
      <span class="dot r"></span><span class="dot y"></span><span class="dot g"></span>
      <span class="url">bi.inadeh.gob.pa</span>
    </div>
    <video src="assets/video/escena1.mp4" muted
           data-start="0" data-duration="24.4"></video>
  </div>
</div>
```

```css
/* El escenario: degradado morado/azul/magenta */
.stage {
  position: absolute; inset: 0;
  background:
    radial-gradient(1200px 800px at 18% 12%, rgba(192,38,211,0.55), transparent 60%),
    radial-gradient(1000px 900px at 85% 80%, rgba(37,99,235,0.50), transparent 60%),
    linear-gradient(145deg, #2a1150 0%, #4c1d95 45%, #1e1b4b 100%);
}

/* La ventana flotante */
.win {
  position: absolute;
  left: 160px; top: 132px;
  width: 1600px;
  border-radius: 20px;
  overflow: hidden;
  box-shadow:
    0 50px 120px rgba(0, 0, 0, 0.55),
    0 0 0 1px rgba(255, 255, 255, 0.10);
}
.chrome {
  height: 52px;
  display: flex; align-items: center; gap: 10px;
  padding: 0 20px;
  background: rgba(16, 14, 28, 0.92);
  border-bottom: 1px solid rgba(255,255,255,0.08);
}
.chrome .dot { width: 13px; height: 13px; border-radius: 50%; }
.chrome .dot.r { background: #ff5f57; }
.chrome .dot.y { background: #febc2e; }
.chrome .dot.g { background: #28c840; }
.chrome .url {
  margin-left: 16px;
  font-family: "JetBrains Mono", monospace;
  font-size: 22px; color: #b9b9c6;
}
.win video { display: block; width: 1600px; }
```

### El movimiento del escenario
La ventana entra y sale; **nunca aparece de golpe ni se queda inmóvil**:

```js
tl.fromTo("#e1-win", { opacity: 0, y: 46, scale: 0.965 },
  { opacity: 1, y: 0, scale: 1, duration: 0.7, ease: "power3.out" }, 0.2);
```

Y el escenario respira, igual que el halo de los videos animados:

```js
tl.fromTo("#e1-stage", { backgroundPosition: "0% 0%" },
  { backgroundPosition: "100% 100%", duration: <dur/4>,
    yoyo: true, repeat: 3, ease: "sine.inOut" }, 0);
```

### Coherencia con los videos animados
Los momentos de **pizarra** —títulos, conceptos, el "Recuerde" del cierre—
mantienen el sistema de los videos 1.x: **fondo negro puro** con acento morado
`#a855f7`, kicker y título cinético, barra de acento.

El degradado es solo para el **escenario donde vive la aplicación**. Eso crea
una gramática clara: negro = te explico, degradado = te muestro.

### Tratamientos de imagen
Grados de color, grano, viñetas y desenfoques sobre material grabado van por
`npx hyperframes media-treatment`, **nunca** con filtros CSS improvisados.
Esquinas redondeadas, sombra y escala sí son CSS: son composición, no tratamiento.

---

## 3 bis. Lo que se aprendió montando de verdad

### El escenario va en el `index.html` RAÍZ, no en cada escena
Si cada escena trae su propio degradado, el fondo **se reinicia en cada corte** y
se ve el salto. Poner el `#stage` en la raíz y animarlo ahí: el degradado deriva
continuo de principio a fin, y entre escenas solo cambia el contenido de la
ventana con un fundido de 0.4 s.

### Tope de acercamiento: 1.5×
Más que eso y la ventana tapa todo el degradado: se pierde el efecto premium y
queda como un screencast a pantalla completa. En el 2.1, 1.70× tapaba todo y
1.48× fue el límite que conserva el fondo visible.

### Un logo claro desaparece sobre el degradado
El logo preparado para fondo negro se pierde sobre el morado. No envolverlo en
una tarjeta (rompe la regla de los logos): ponerle detrás un **halo radial
oscuro**, que es iluminación, no envoltorio.

```css
background: radial-gradient(closest-side, rgba(10,4,24,0.72), rgba(10,4,24,0));
```

---

## 4. Capa 3 — La voz, sincronizada con cada acción

1. Grabar primero, con `--keep-webm` para tener `timeline.json`.
2. Leer los `t0` de cada paso. Esos son los momentos donde pasa algo en pantalla.
3. Escribir la narración de modo que **la frase que explica una acción empiece
   justo antes de que la acción ocurra** — unos 0.3 s antes, nunca después.
4. Generar el audio y verificar con la tabla de `ensamblar.mjs`:

```
escena                video    voz      final    congelado  ajuste
01-presentacion        10.6 s    7.1 s    8.3 s    0.0 s    −2.3 s en 4 pausas
02-alta                17.0 s   20.0 s   21.2 s    0.0 s    +4.2 s en 6 pausas
```

`ensamblar.mjs` ya encaja cada toma en su voz alargando o acortando las pausas
(ver abajo). **La columna `congelado` sigue siendo el semáforo.** Si una escena
congela más de ~1 s, es que la toma no tenía pausas para alargar: la imagen se
queda quieta mientras la voz sigue y hay que **regrabar esa escena más despacio**,
no dejarlo así. Pasa lo mismo con el aviso "se aceleró ×N": recortar las pausas
no alcanzó y el cursor se ve apurado. Es el mismo criterio que los tramos
muertos de los videos animados.

El orden inverso —narrar primero y grabar para encajar— también sirve y a veces
es mejor, porque obliga a un ritmo pausado. Decidirlo por escena.

### El ajuste a la voz: se tocan las pausas, no el movimiento

En el 2.1 los clips salieron **60 segundos más largos** que la narración. Acelerar
todo uniformemente los habría dejado frenéticos (la escena 3 necesitaba 2.08×).

La solución: casi todo el exceso son **pausas**, los segundos en que showreel
deja una nota en pantalla y la imagen está quieta. Se acortan todas al mismo
tope, encontrado por búsqueda binaria, hasta que el clip mide exactamente lo
que dura su voz. Si la voz es **más larga**, se alargan en proporción a lo que
ya duraban, en vez de congelar el último cuadro. **El cursor, el tecleo y los
fundidos quedan a velocidad real.**

`ensamblar.mjs` lo hace solo en cada escena con voz (`scripts/lib/ajuste.mjs`).
Para montar las tomas a mano, por ejemplo en HyperFrames, está el mismo ajuste
por separado:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/ajustar-a-voz.mjs" video/04-administracion.mp4 escenario/assets/video/04-administracion.mp4 30.15
```

El tercer argumento es la duración de la narración de esa escena, sacada de la
alineación de ElevenLabs.

**Parámetros que funcionaron, y los errores que costaron tiempo:**

| | |
|---|---|
| **No usar `freezedetect`** | Mide el cambio *promedio* de la imagen. El cursor es tan chico que al deslizarse cambia ~0.05/255 en promedio. Con el umbral que sí encontraba las pausas (`n=0.003`, ~0.77/255), el cursor contaba como "quieto" y **se aceleraba** al recortar. Era el detector del primer script, en Python. |
| Movimiento = algún píxel cambia ≥ 64/255, o el promedio ≥ 0.01/255 | El máximo atrapa el cursor, el tecleo y los clics (~255). El promedio atrapa los fundidos de las tarjetas, que cambian poco cada píxel pero en toda el área. Lo quieto no pasa de 40 de máximo ni de 0.001 de promedio. |
| Un cambio cuenta solo si hay otro a ≤ 3 cuadros | El cursor de texto parpadea con ~250 en **un** cuadro cada 0.5 s. Sin esta regla, partía cada pausa en trozos de 0.5 s. |
| Pausa = ≥ 0.35 s sin movimiento | |
| Tope de búsqueda = duración del clip | Limitarlo a 6 s dejaba los clips **demasiado cortos**: hay pausas de más de 20 s |
| Pausa mínima 0.45 s | Por debajo, la nota no se alcanza a leer |
| Si aún sobra, **acelerar** lo que queda | Cortar el final pierde el desenlace, que es lo que importa. Desde ×1.25 se avisa. |

Resultado en el 2.1: los seis clips quedaron al milímetro de su voz, sin un solo
silencio ni congelado. En la prueba del detector nuevo, cada deslizamiento del
cursor midió lo mismo antes y después del ajuste.

---

## 4 bis. Trampas de showreel (todas verificadas)

| Trampa | Qué pasa | Solución |
|---|---|---|
| **Certificado autofirmado** | `net::ERR_CERT_AUTHORITY_INVALID`, la grabación ni arranca | `SHOWREEL_INSECURE_TLS=1` antes de `grabar.mjs` |
| **Selectores de Playwright** | `button:has-text('X')` → *"is not a valid selector"*. showreel usa `document.querySelector`: **solo CSS puro** | Anclar por `name`, `href`, `aria-controls`, `aria-label` |
| **`id` generados por el framework** | React/Radix producen `radix-_r_2_`, `_R_5pklubtb_` que **cambian entre compilaciones** | Nunca anclar por `id` |
| **El safeguard valida con la página inicial** | Un selector que solo existe tras un clic (un desplegable) hace fallar la toma | Anclar a algo que exista desde el principio, o `"showreel": ["--no-safeguards"]` en la escena |
| **`badge` con comillas** | `"badge": "1"` lo interpreta como selector y revienta | `"badge": 1`, número |
| **`zoom` sobre un elemento grande** | El safeguard avisa *"can only reach ~1.03x"* y aborta | Hacerle caso: encuadrar un sub-elemento, o quitar el zoom y acercar desde el escenario |
| **Hacer `click` en un enlace para resaltarlo** | Navega y el resto de la escena ocurre en otra pantalla | Usar `scrollTo` + `rect`/`circle`, nunca `click` |

### Sesiones que caducan
Si la aplicación guarda el token en `localStorage` (no en cookies), `storageState`
sí lo captura — pero **el token caduca**. Renovar la sesión justo antes de cada
tanda. Y si hay que fijar un tema o preferencia, hacerlo **después** de
autenticar: un `addInitScript` que toca `localStorage` antes de la navegación
borra la sesión restaurada.

### Limitadores de peticiones
Una escena que muestre varios intentos de login puede chocar con el *rate limit*
del backend y mostrar *"demasiadas solicitudes"* en vez del error real —
enseñando algo falso. **Revisar el límite en el código antes de guionizar la
escena.** En INADEH son 5 por minuto y por IP, el mismo número que el bloqueo de
cuenta, así que la secuencia completa es irreproducible: se resolvió mostrando el
estado final con el mensaje real y dejando que la voz explique la regla.

---

## 5. Lo que nunca se hace

- Mostrar la pantalla cruda, a sangre, sin escenario.
- Dejar visible una contraseña, ni en claro ni en puntitos reveladores.
- Inventar o alterar botones, textos o pantallas que el sistema no tiene.
- Grabar con datos reales. Siempre el seed de demostración.
- Dejar banners, notificaciones del navegador o widgets de chat en cuadro.
- Terminar una escena con la cámara acercada.
- Resaltar cinco cosas a la vez.
- Dejar la imagen congelada porque la voz es más larga: eso se regraba.
- Renderizar sin **contrastar el montaje contra la lista de efectos del guion**.
  En el 2.1 quedaron fuera cinco efectos pedidos (un temblor, un halo, un
  contador, unas teclas dibujadas y un desenfoque final) simplemente porque no se
  volvió a mirar el guion antes de dar el render.

---

## 6. Orden de trabajo

1. Preparar la PC: `node "${CLAUDE_PLUGIN_ROOT}/scripts/preparar.mjs"`
2. Guardar la sesión: `node "${CLAUDE_PLUGIN_ROOT}/scripts/sesion.mjs"`.
   **La persona escribe su contraseña en la ventana que se abre.** Nunca se pide
   por chat ni se escribe en un archivo del proyecto; queda en `.sesion/`, fuera de git.
3. Inspeccionar la página para obtener **los selectores reales**:
   `node "${CLAUDE_PLUGIN_ROOT}/scripts/inspeccionar.mjs"`. No inventar selectores.
4. Escribir el guion por escenas y **mostrarlo para aprobación**.
5. Grabar una escena de muestra y validarla **antes** de grabar las demás.
6. Grabar el resto. Generar la voz. Ensamblar (ajusta las tomas a la voz y monta
   el escenario) y leer la tabla: la columna `congelado` y los avisos.
7. Mirar cuadros del MP4: la entrada de la ventana, cada fundido y el final.
8. Solo si el guion pide pizarra, títulos cinéticos u otros efectos: ensamblar con
   `--sin-escenario`, montar en HyperFrames, `npm run check` → `snapshot` → mirar
   los frames, y renderizar.

---

## 7. Lo irrepetible: planearlo antes

Algunas tomas **solo se pueden grabar una vez**:

- Un primer acceso que obliga a cambiar la contraseña: después ya no vuelve a
  mostrarse esa pantalla.
- Un bloqueo por intentos fallidos: deja la cuenta inservible un rato.
- Una contraseña temporal que el sistema muestra **una sola vez**.

Para esas: **usar una cuenta desechable creada para la toma**, no la buena. Y
grabarlas con el guion ya cerrado y todo lo demás listo.
