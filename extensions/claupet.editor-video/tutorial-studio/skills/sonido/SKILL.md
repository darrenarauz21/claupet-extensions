---
name: sonido
description: Genera música y efectos de sonido para films, comerciales y tutoriales, con ACE-Step 1.5 (modelo abierto, en esta máquina o en un servidor propio con clave) o con ElevenLabs (música y efectos, gasta créditos). También instala y arranca ACE-Step localmente. Úsalo cuando pidan "ponle música", "genera un beat", "un efecto de clic", "sonido de pago", "música con IA", "instala ACE-Step".
argument-hint: "[qué sonido] [duración] [proyecto]"
---

# Música y efectos

Cada audio se guarda en `<proyecto>/audio/<nombre>.mp3` junto a `<nombre>.json`, con qué se pidió, a qué proveedor y la semilla, para poder rehacerlo.

| Proveedor | Sirve para | Dónde corre | Costo |
|---|---|---|---|
| `acestep` | música (con o sin letra) | esta máquina o un servidor propio | gratis; necesita GPU para ir rápido |
| `elevenlabs` | música y efectos | la nube de ElevenLabs | créditos del plan de la persona |

ACE-Step es el proyecto oficial `github.com/ace-step/ACE-Step-1.5` (licencia MIT). Sitios con nombres parecidos, como ace-step.co, son servicios de terceros sin relación con el proyecto y sin API: no se usan.

## Herramientas

Con el servidor MCP `editor`: `audio_providers`, `music_generate` y `sound_generate`. Sin él:

```bash
node "${CLAUDE_PLUGIN_ROOT}/scripts/sonido.mjs" estado
node "${CLAUDE_PLUGIN_ROOT}/scripts/sonido.mjs" musica --proyecto <carpeta> --nombre tema --descripcion "..." --duracion 30 [--bpm 125]
node "${CLAUDE_PLUGIN_ROOT}/scripts/sonido.mjs" efecto --proyecto <carpeta> --nombre clic --descripcion "..." --duracion 1
```

## ACE-Step en esta máquina

1. Requisitos: `git` y `uv` (https://docs.astral.sh/uv/). Mejor con GPU (NVIDIA, AMD o Apple; según el proyecto, los modelos chicos corren con menos de 4 GB de VRAM). Ocupa varios GB entre Python, paquetes y modelos.
2. Instalar (una vez; pide permiso antes, baja mucho): `node sonido.mjs preparar-acestep`. Clona la versión fijada en `~/.tutorial-studio/ace-step-1.5` y corre `uv sync`.
3. Arrancar el servidor (en una terminal que quede abierta): `node sonido.mjs iniciar-acestep`. Escucha solo en `127.0.0.1:8001`. La primera vez baja los modelos.
4. Comprobar con `audio_providers`.

## ACE-Step en un servidor propio

En los ajustes de la extensión: **Servidor de ACE-Step** (`https://...`) y **Clave del servidor** (la que se pasó a `acestep-api --api-key` o en `ACESTEP_API_KEY`). Con clave, la dirección tiene que ser https salvo que sea esta misma máquina. Fuera de Claupet, las mismas variables: `ACESTEP_API_URL` y `ACESTEP_API_KEY`.

## Cómo pedir

- **Describe el sonido, no referencias:** género, instrumentos, energía, ambiente. Sin nombres de artistas, canciones ni marcas.
- **Música para un comercial:** 125 BPM y 13 s o más (la película dura 12.5 s), sin letra, y ponla en `comercial.json` → `"musica"`.
- **Música para un film:** la duración del film (`film_check` la da) más un par de segundos; va en `film.json` → `audio.musica`. Baja sola bajo las voces.
- **Efectos para un film:** cortos (0.5 a 3 s) y en `film.json` → `audio.efectos` con su segundo: un clic al aparecer un botón, un whoosh en una cortina, una campana al cerrar.
- **Pide confirmación** antes de generar con ElevenLabs (gasta créditos) y avisa que ACE-Step puede tardar minutos sin GPU.
- **Escucha antes de entregar:** arma el borrador y revisa que la música no tape la voz ni corte de golpe.
- **Derechos:** la música de ACE-Step es del modelo abierto; la de ElevenLabs sigue los términos del plan de la persona para uso comercial. Dilo si la pieza se va a publicar.
