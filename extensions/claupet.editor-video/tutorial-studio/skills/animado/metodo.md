# Método: video animado narrado

Todo lo que costó descubrir produciendo una serie real de capacitación.
La skill `animado` lee este archivo antes de producir; no es documentación de
consulta, es el contrato.

**Qué produce:** un MP4 de motion graphics con narración, sin grabar pantalla.
Todo se dibuja en HTML + CSS + GSAP y se renderiza con HyperFrames.

**Requisitos:** los instala `scripts/preparar-animado.mjs`. Si ese script imprime
`PATH_FFMPEG=...`, hay que anteponer esa carpeta al PATH en cada render o falla
con "FFmpeg not found".

---

## 1. La regla que ordena todo: la voz es el reloj

**Genere el audio completo PRIMERO**, de una sola pasada, y derive cada corte de
escena de los tiempos reales de la alineación. **Nunca estime duraciones.**

Una sola generación (no una por escena) para que la entonación sea continua y
los tiempos encadenen sin saltos.

```
voice_id: dQ0C8BEdKF2odmELvNee   (David C5)
model_id: eleven_multilingual_v2  ← pasar SIEMPRE explícito
velocidad: 0.9                    (~130 palabras/min)
```

> **Bug conocido:** la config del plugin tiene `ELEVENLABS_MODEL_ID` con el valor
> literal `"David"`, lo que produce `model_not_found`. Pasar `model_id` explícito
> en cada llamada.

Escriba cada escena como un párrafo, separado del siguiente por una línea en blanco:
ElevenLabs respira ahí, y el corte de escena cae sobre esa pausa real.

### Verificar la toma antes de animar

ElevenLabs a veces repite, agrega o salta una palabra, aunque el texto esté bien.
Pasó: *"Hay una píldora que… que viaja sola"*. Nadie lo notó hasta escuchar el video.
Pida dos tomas y verifíquelas:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/verificar-voz.mjs" tomaA.mp3 tomaB.mp3 --transcribir
```

- **ERROR · voz sin palabra.** Hay voz donde la alineación no tiene ninguna palabra: una palabra repetida o agregada.
- **ERROR · palabra sin voz.** Una palabra está alineada sobre silencio: la voz se la saltó.
- **REVISAR · transcripción.** Whisper oyó algo distinto del guion. Whisper también se equivoca: se escucha el recorte en `revision/` antes de decidir.
- **Whisper solo no basta.** En el caso del "que… que" transcribió un solo "que", porque une las repeticiones. Lo encontró la primera prueba.
- **La "transcripción" del conector de ElevenLabs no verifica nada:** devuelve el texto del guion.

La toma se elige así: **primero sin errores**; entre esas, la de mejores pausas
entre párrafos (el script la marca como recomendada). Nunca se elige solo por las pausas.

### Anclar: los tiempos salen de la voz, no se escriben

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/anclar.mjs" --proyecto <carpeta>
```

**Qué hace:**

1. Corta en la mitad de cada pausa entre párrafos y lo guarda en `cortes.json`.
2. Pone en `index.html` el `data-start` y el `data-duration` de cada escena, de la raíz, del audio y de los subtítulos.
3. Escribe en cada escena un bloque entre `// ANCLAS:INICIO` y `// ANCLAS:FIN`, que no se edita a mano.

**Qué trae el bloque:**

- `DUR`: la duración de la escena.
- `PALABRAS`: cada palabra con su tiempo, relativo al inicio de la escena.
- `ancla(frase)` y `anclaFin(frase)`.

Cada animación se ancla a la frase que la nombra y entra **~0.05-0.1 s antes** de
que la voz la diga, nunca después:

```js
/* "y lo ataca" */
tl.to("#e1-tiroides", { … }, ancla("y lo ataca") - 0.06);
tl.to("#e3-regla", { … }, ancla("dos milímetros") - 0.05);
tl.to(salida, { opacity: 0, duration: 0.35 }, DUR - 0.35);
```

- **Una frase que no está en la escena hace fallar la carga.** El check lo muestra como error de runtime, con la frase.
- **Si se regenera la voz o se cambia de toma,** se copian el `.mp3` y su `.json` a `assets/audio/narracion.*` y se vuelve a correr `anclar.mjs`. Todo se reajusta solo. Antes eran decenas de tiempos editados a mano.

---

## 2. Estilo visual aprobado

Confirmado con el cliente después de un rechazo completo. **No improvisar sobre esto.**

### Fondo y color
- Fondo negro puro con un degradado radial sutil:
  `radial-gradient(1400px 900px at 50% 46%, #0d0d18 0%, #050508 55%, #000000 100%)`
- Acento principal: morado `#a855f7`. Secundarios: cian `#7de7f7`/`#06b6d4`,
  verde `#34d399`/`#10b981`, ámbar `#fbbf24`/`#f59e0b`, rojo `#f87171`,
  azul `#60a5fa`/`#3b82f6`, naranja `#fb923c`/`#e25a1c`.

### Encabezado común de cada escena
```html
<div class="kicker" data-layout-ignore>Concepto 01</div>   <!-- 19px, 0.32em tracking, #6b6b78 -->
<div class="title">
  <span class="w">Palabra</span> <span class="w accent">clave</span>
</div>                                                      <!-- 56-58px, 800 -->
<div class="rule"></div>                                    <!-- barra de acento 100x5 -->
```
```js
gsap.set(".rule", { scaleX: 0 });
gsap.set(".title .w", { y: 26, filter: "blur(10px)" });
tl.to(".title .w", { opacity:1, y:0, filter:"blur(0px)",
     duration:0.45, stagger:0.07, ease:"power3.out" }, 0.3);
tl.to(".rule", { scaleX: 1, duration: 0.4, ease: "power3.out" }, 0.8);
```

### Tarjetas
```css
.card {
  width: 280px; height: 280px; border-radius: 32px;
  background: linear-gradient(150deg, #7de7f7 0%, #06b6d4 100%);
  box-shadow: 0 0 70px rgba(34,211,238,0.45);
  display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 20px;
  opacity: 0;
}
.card .lb { font-size: 30px; font-weight: 800; text-transform: uppercase; color: #08080c; }
```
```js
tl.fromTo(card, {opacity:0, y:44, scale:0.86},
  {opacity:1, y:0, scale:1, duration:0.55, ease:"back.out(1.7)", immediateRender:false}, t);
```

### Logos
- **Tal cual se entregan.** No deformar, rotar, estirar, rediseñar, ni meter
  dentro de formas inventadas.
- Descargarlos de **Simple Icons**: `https://cdn.simpleicons.org/<nombre>/<HEXCOLOR>`
  — SVG vectorial, transparente de origen, en el color de marca.
  Ej.: `nginx/009639`, `redis/FF4438`, `dotnet/512BD4`, `qdrant/DC244C`,
  `apachespark/E25A1C`, `docker/2496ED`, `ubuntu/E95420`.
  Para marcas cuyo logo oficial es negro (Next.js, Ollama), pedirlo blanco: `/nextdotjs/ffffff`.
- Si una marca no está en Simple Icons (SQL Server, logos institucionales), recortar
  el fondo con PIL por flood-fill desde las esquinas, con tolerancia por logo.
  Verificar con `Image.open(x).getpixel((5,5))` — nunca confiar en el cuadriculado
  de transparencia de un visor.
- Un logo sobre tarjeta de degradado vibrante se ve mal. Si el logo es el
  protagonista, usar **tarjeta oscura** (`#0f0f18`) con borde y glow del color de
  la marca, y el nombre **debajo** de la tarjeta, no dentro.

### Lo que NO se hace
- Nada de abrir con una tarjeta de título estática.
- Nada de texto solo, sin animación que lo acompañe.
- Nada de formas inventadas (círculos, orbes, badges) para conceptos abstractos:
  un bloque rectangular con borde de acento a la izquierda.
- Conectores: **líneas rectas**. Diagonales solo si no hay alternativa, y entonces
  rotando un wrapper estático y animando el hijo.

---

## 3. Catálogo de formatos — ninguna escena repite el de la anterior

| | Formato | Cómo se ve |
|---|---|---|
| **A** | Comparación lado a lado | Dos bloques enfrentados; uno se atenúa, el otro se ilumina |
| **B** | Panel con mini-diagrama | Caja con borde sutil, rótulo monoespaciado arriba, diagrama adentro |
| **C** | Ventana de terminal | Chrome oscuro con puntos de semáforo, comando en mono, salida debajo |
| **D** | Mockup de archivo de código | Header con nombre + ícono, números de línea, sintaxis coloreada |
| **E** | Tabla con logos por fila | Header con ícono y título espaciado; filas con logo, nombre mono, specs |
| **F** | Tarjetas con degradado | Tarjeta vibrante, ícono negro, barra de acento debajo |
| **G** | Grilla de estado | Cuadrícula de ítems iguales; el color marca el estado, uno destacado |
| **H** | Escala con marcas | Línea horizontal con divisiones e indicador de posición |

**Regla de comandos:** en pantalla se muestran, en la voz NO se deletrean.
La voz explica qué hace; la terminal muestra la sintaxis. Nunca dictar
"guión guión no build".

### Formatos de motion de producto (opcionales)

Cinco formatos más, para abrir, separar partes, destacar una pregunta y cerrar.
Son el mismo lenguaje que las plantillas del editor (`motion/plantillas/`): si
la pieza no necesita narración paso a paso, un film de la skill `film` sale
más rápido. Los colores salen de la marca del proyecto (variables CSS
`--c1`…`--c5`, `--oscuro`, `--claro`); los ejemplos usan la paleta neutra.
Todo se ancla a la voz con `ancla()` y lleva `immediateRender:false`.

| | Formato | Cuándo | Fondo |
|---|---|---|---|
| **I** | Barra con halo que escribe | Abrir con la pregunta del video | oscuro |
| **J** | Rejilla en onda que se recoge | Presentar todo lo que hace algo | claro |
| **K** | Cortina de bandas | Cambiar de parte | claro |
| **L** | Burbuja con onda de voz sobre aurora | Una pregunta o una cita | oscuro |
| **M** | Cortes de marca que se aceleran | Cerrar con el logo | claro |

**I. Barra con halo.** El borde es un degradado cónico que gira; el resplandor
es el mismo degradado desenfocado detrás.

```css
@property --ang { syntax: "<angle>"; inherits: false; initial-value: 0deg; }
.barra { position: absolute; left: 50%; top: 50%; width: 1040px; height: 124px;
  margin: -62px 0 0 -520px; border-radius: 62px; background: #15151d; --ang: 0deg; }
.barra::before, .barra::after { content: ""; position: absolute; inset: -3px; border-radius: 65px;
  background: conic-gradient(from var(--ang), var(--c1), var(--c2), var(--c3), var(--c4), var(--c1)); }
.barra::before { padding: 3px; -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor; mask-composite: exclude; }
.barra::after { z-index: -1; filter: blur(30px); opacity: 0.7; }
```
```js
tl.to("#e1-barra", { "--ang": "360deg", duration: DUR, ease: "none" }, 0);   // gira toda la escena: nunca quieta
tl.fromTo("#e1-barra", { scaleX: 0.08 }, { scaleX: 1, duration: 0.9, ease: "elastic.out(1, 0.55)", immediateRender: false }, ancla("pregunta") - 0.08);
tl.fromTo("#e1-barra .letra", { opacity: 0 }, { opacity: 1, duration: 0.01, stagger: 0.045, immediateRender: false }, ancla("pregunta") + 0.3);
```

**J. Rejilla en onda.** Las fichas se generan al escribir la escena (HTML
estático); la onda sale del centro con `stagger.from: "center"`.

```js
const onda = { each: 0.012, from: "center", grid: "auto" };
tl.fromTo(".e2-ficha", { scale: 0 }, { scale: 1, duration: 0.6, ease: "back.out(2)", stagger: onda, immediateRender: false }, ancla("todo"));
tl.to(".e2-ficha", { scale: 1.15, duration: 0.22, yoyo: true, repeat: 1, stagger: { ...onda, each: 0.008 } }, ancla("todo") + 1.4);
tl.to(".e2-ficha", { scale: 0, duration: 0.35, stagger: { each: 0.006, from: "edges", grid: "auto" } }, ancla("un solo lugar") - 0.3);
tl.fromTo("#e2-tarjeta", { scale: 0.12, borderRadius: "50%" }, { scale: 1, borderRadius: "72px", duration: 0.8, ease: "elastic.out(1, 0.6)", immediateRender: false }, ancla("un solo lugar") - 0.05);
```

**K. Cortina.** Las bandas viven en un contenedor rotado y estático (regla de
las diagonales); se anima cada banda.

```js
tl.fromTo(".e3-banda", { scaleY: 0, transformOrigin: "50% 0%" }, { scaleY: 1, duration: 0.55, ease: "expo.out", stagger: 0.04, immediateRender: false }, ancla("segunda parte") - 0.6);
tl.to(".e3-banda", { scaleY: 0, transformOrigin: "50% 100%", duration: 0.6, ease: "expo.inOut", stagger: 0.045 }, ancla("segunda parte") + 0.05);
```

**L. Aurora y burbuja.** La aurora son 3 o 4 cintas anchas con
`filter: blur(60px)` y `mix-blend-mode: screen` que se desplazan con
`backgroundPosition` en yoyo, como el halo ambiente. La burbuja entra con
`elastic.out`; las barras de la onda se animan con `scaleY` en `yoyo`
(`repeat` calculado para que duren lo que la frase, nunca `-1`).

**M. Cortes acelerados.** Cada corte dura un 74 % del anterior y la forma del
centro crece en una sola curva por encima de todos.

```js
let t = ancla("empieza hoy") - 0.1, d = 0.42;
CORTES.forEach((id, i) => { tl.set(id, { autoAlpha: 1 }, t); if (i) tl.set(CORTES[i - 1], { autoAlpha: 0 }, t); t += d; d *= 0.74; });
tl.fromTo("#e5-forma", { scale: 0.4 }, { scale: 1, duration: t - ancla("empieza hoy"), ease: "sine.inOut", immediateRender: false }, ancla("empieza hoy") - 0.1);
tl.fromTo("#e5-logo", { scale: 0 }, { scale: 1, duration: 0.9, ease: "elastic.out(1, 0.5)", immediateRender: false }, t);
```

- El logo de la marca va tal cual (sección Logos); nunca el de otra empresa.
- Estos formatos no reemplazan al halo ambiente: la barra de **I** gira sola,
  pero **J**, **K** y **M** lo necesitan igual en su tramo de espera.

---

## 4. El halo ambiente — obligatorio en cada escena

Sin esto, el check reporta `dead_stretch`: tramos de 3 a 8 segundos donde la
imagen queda congelada mientras la voz sigue hablando. **No silenciarlo con
`data-hold`** — el cliente rechaza explícitamente las imágenes estáticas.

```html
<div class="amb" id="eN-amb" data-layout-allow-overlap data-layout-allow-overflow></div>
```
```css
.amb {
  position: absolute;
  left: 50%; top: 48%;
  width: 1560px; height: 1040px;
  margin-left: -780px; margin-top: -520px;
  border-radius: 50%;
  background: radial-gradient(closest-side, rgba(R,G,B,0.30), rgba(R,G,B,0));
  pointer-events: none;
  z-index: 0;
}
```
```js
tl.fromTo("#eN-amb", { x:-300, y:-110, scale:0.88 },
  { x:300, y:110, scale:1.18, duration: <duracionEscena/4>,
    yoyo:true, repeat:3, ease:"sine.inOut" }, 0);
```

**Dos detalles que costaron una hora:**
1. Con alpha `0.13` el detector de movimiento **no lo registra**. Tiene que ser
   `0.30` y el ciclo `duración/4`.
2. Con `data-layout-ignore` puesto en ese div, el detector **lo ignora por completo**
   y los avisos siguen saliendo. Los atributos correctos son solo
   `data-layout-allow-overlap data-layout-allow-overflow`.

---

## 5. Los cinco bugs que siempre aparecen

### 1. `immediateRender` deja elementos visibles desde el frame 0
Todo elemento que deba empezar oculto necesita un `gsap.set()` explícito al inicio
del script, además de `immediateRender: false` en los tweens que no son el primero.

```js
gsap.set([".link"], { scaleX: 0 });   // sin esto, la línea se ve desde el inicio
```

Esta fue la causa real de las "formas chuecas" que hicieron rechazar el primer video.

### 2. `transform` de CSS sobre un elemento que GSAP también transforma
Dispara `gsap_css_transform_conflict` y renderiza torcido. Rotar un wrapper
estático y animar el hijo.

### 3. Dos tweens solapados sobre el mismo target
Dispara `overlapping_gsap_tweens`. Usar un solo `fromTo` con `repeat`/`repeatDelay`.

### 4. `position: absolute` anida coordenadas
Si el padre es `position: absolute`, las coordenadas del hijo son **relativas al
padre, no al frame**. Un `left: 1370px` dentro de una tarjeta de 360px manda el
elemento fuera de pantalla. El check NO lo detecta — solo se ve mirando los frames.

### 5. `tl.call()` no sobrevive al render
El motor avanza cuadro por cuadro y los callbacks no se disparan de forma
confiable. Para cambiar un texto, poner **dos elementos reales** y cruzarlos
con opacidad.

### Extra: el preview inyecta atributos
El preview en vivo escribe `data-hf-id` en los archivos y rompe las escrituras.
Antes de reescribir escenas en lote: `npx hyperframes preview --stop`.

---

## 6. Umbrales del check

```bash
npm run check    # debe quedar en 0 errores
```

- **Contraste WCAG AA.** En fondo oscuro, los grises tienen que ser
  `#8a8a96` o más claros. `#6b6b78` pasa solo en texto grande.
- **Piso de 28 px** para texto de lectura. El chrome de interfaz —kickers,
  "bash", números de línea, nombres de archivo, encabezados de tabla— va con
  `data-layout-ignore` por ser textura. Pero si es contenido que la gente lee,
  se sube a 28, no se marca.
- **Cero `dead_stretch`.** Ver sección 4.
- **Primer frame no vacío.** El frame 0 es la miniatura. Dejar el kicker y el
  título visibles desde el inicio (el título puede entrar "asentándose" desde
  blur en vez de aparecer de cero).

---

## 7. El paso que no se puede saltar

**Un check que pasa no dice cómo se ve.** Después de cada tanda:

```bash
npx hyperframes snapshot --at 20,45,70,105,128,150,175,195,220,248,272,302
```

y **mirar el contact sheet**. De los tres bugs más graves de esta semana,
el check no detectó ninguno: el chip fuera de pantalla, el `tl.call`, y el orden
de las banderas que contradecía a la voz.

---

## 8. Estructura del proyecto

```
mi-video/
├── GUION.md                  # escenas: animación + voz en off palabra por palabra
├── ESTADO.md                 # checkpoint: qué está hecho, qué falta, decisiones
├── cortes.json               # lo escribe anclar.mjs: inicio y duración de cada escena
├── index.html                # montaje: las escenas + <audio>; las duraciones las pone anclar.mjs
├── compositions/
│   ├── escena1.html          # una escena por archivo, con su bloque ANCLAS
│   └── ...
└── assets/
    ├── audio/narracion.mp3   # la toma elegida + narracion.json con la alineación (y "texto" con los párrafos)
    └── logos/
```

El `index.html`:
```html
<div id="root" data-composition-id="main" data-start="0" data-duration="308.18" ...>
  <audio id="narracion" src="assets/audio/narracion.mp3" data-start="0" data-duration="308.18"></audio>
  <div id="escena1" data-composition-id="escena1"
       data-composition-src="compositions/escena1.html"
       data-track-kind="graphics"
       data-start="0" data-duration="24.40" data-width="1920" data-height="1080"></div>
  ...
</div>
```

**Escriba un `ESTADO.md` y manténgalo al día.** Si la sesión se corta, es lo único
que sobrevive.

---

## 9. Orden de trabajo

1. Leer la fuente de verdad (el repo, el documento) y **verificar cada dato**.
   No inventar rutas, puertos ni nombres que no se pudieron confirmar.
2. Escribir `GUION.md` y **mostrarlo para aprobación** antes de producir nada.
3. Generar el audio completo (dos tomas), **verificarlo** con `verificar-voz.mjs`,
   elegir la toma recomendada y correr `anclar.mjs`.
4. Construir **2 o 3 escenas de muestra** con los formatos nuevos y validarlas
   antes de invertir en el resto. Esto ahorra rehacer.
5. Construir el resto. Montar con el audio.
6. `npm run check` hasta 0 errores → `snapshot` → **mirar los frames**.
7. Renderizar (recordar el PATH de ffmpeg) y **escuchar el MP4 completo una vez**.
8. Actualizar `ESTADO.md`.

---

## 10. Reglas de contenido

Válidas siempre:

- Las contraseñas **nunca** aparecen en un guion ni en pantalla.
- Los datos que se muestran son ficticios, nunca datos reales de producción.
- Nada de afirmar rutas, puertos o nombres que no se pudieron verificar en la
  fuente. Si no se pudo confirmar, se redacta para no afirmarlo y se pide el dato.

Por proyecto — **pregúntelas al empezar y anótelas en el `ESTADO.md`**:

- Tratamiento: ¿usted o tú?
- Nombres propios cuya **pronunciación** difiere de su escritura. Se escriben de
  una forma en pantalla y de otra en el texto que va a ElevenLabs.
  Ej. del proyecto INADEH: en pantalla `INADEH BI`, a ElevenLabs `Inade Biai`.
- Estructura fija de cada video. La que se usó en INADEH:
  contenido → "Recuerde" con 3 ideas → anuncio del siguiente video.
- Restricciones del cliente sobre datos, entornos o capturas.
