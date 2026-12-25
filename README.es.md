<div align="center">

# Extensiones de Claupet

**Habilidades, pantallas, voces, asistentes, herramientas MCP y especialistas para Claupet y sus agentes de código. Firmadas, verificadas y a un clic.**

[English](README.md) · **Español**

![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-D97757)
![Firmadas](https://img.shields.io/badge/paquetes-firmados%20ES256-2A1F1A)
![Catálogo](https://img.shields.io/badge/catálogo-verificado-6DB283)
![Cualquier lenguaje](https://img.shields.io/badge/escríbalas%20en-cualquier%20lenguaje-8B5CF6)

[Qué agregan](#qué-agregan) · [Cómo encajan](#cómo-encajan-en-claupet) · [Seguras por diseño](#seguras-por-diseño) · [Haga la suya](#haga-la-suya) · [Consiga Claupet](https://github.com/darrenarauz21/claupet)

</div>

---

[Claupet](https://github.com/darrenarauz21/claupet) es la app de escritorio que le muestra su uso, las sesiones de sus
agentes de código y una mascota junto al reloj, con Claupet Console (Chat, Terminal, Proyectos, Especialistas y
Ajustes) y una API local. Las extensiones lo hacen suyo sin tocar la app: agregan comandos, pantallas, voces,
modelos, herramientas y agentes. Este repositorio es la casa oficial de las extensiones del catálogo de Claupet, y del
catálogo firmado que Claupet lee para listarlas, instalarlas y actualizarlas.

## Qué agregan

- **Habilidades.** Sus propios `/comandos` en el chat de Claupet, la isla y la Terminal, y código que reacciona a los
  avisos, las sesiones, el uso de herramientas o los archivos que suelte en la mascota. Una habilidad puede hacer que
  la mascota hable, se anime y muestre tarjetas en la isla.
- **Pantallas.** Una página HTML propia dentro de Claupet Console: se abre en el cuadro Extensiones o en el espacio
  principal, con su icono y sus colores, y le pide datos a la extensión. La extensión Keyward - Bóveda administra así
  sus contraseñas y claves de API.
- **Herramientas para sus agentes de código.** Servidores MCP (stdio o HTTP) que reciben a la vez todas las sesiones
  de Claupet Terminal, sea cual sea el agente: Claude Code, Codex, Gemini CLI, Copilot CLI u OpenCode.
- **Especialistas** *(experimental)*. Agentes listos, con su rol, sus instrucciones y sus herramientas, a los que sus
  sesiones pueden delegarles trabajo.
- **Voces y habla.** Voces y estilos de voz nuevos para Claupet, su propio motor de voz a texto o de texto a voz, o un
  paquete de sonidos con un sonido distinto para cada aviso: terminó, le espera, pide permiso, límites.
- **Asistentes.** Respuestas de la mascota y la isla con el modelo que prefiera: DeepSeek, Ollama, LM Studio,
  OpenRouter, Groq o cualquier servidor compatible con OpenAI.
- **Mascotas.** Un personaje entero en su escritorio, con sus propias animaciones, en lugar del chibi.

Las voces, el habla y los asistentes ocupan una ranura exclusiva: mientras esa extensión está encendida, el motor que
Claupet trae para esa ranura no se carga, así no chocan dos modelos.

## Cómo encajan en Claupet

- **Un catálogo, un clic.** Las extensiones oficiales están en el catálogo firmado de este repositorio. Abra **Claupet
  Console › Ajustes › Extensiones** para ver qué trae cada una, instalarla, aprobar sus permisos, apagarla,
  actualizarla o desinstalarla. Cada extensión tiene su página con sus ajustes, sus permisos y su registro.
- **También sus propios archivos.** ¿Tiene un `.claupet` de otro lado? Suéltelo sobre la mascota o use **Instalar
  desde archivo…**. Claupet muestra quién lo firmó y qué pide antes de instalarlo.
- **Corren al lado de Claupet, no dentro.** El código corre en su propio proceso (o su propio servidor), con los
  permisos de su usuario de Windows. Claupet controla lo que le pide a la app; si una extensión falla varias veces,
  Claupet la apaga y la ranura vuelve a lo integrado.
- **Escribir una es abierto.** Hágalo en Python, Node, Go, Rust, .NET o cualquier lenguaje: un programa, una
  biblioteca nativa con una pequeña ABI de C o un servidor HTTP. Un `manifest.json` la describe. Vea
  [Haga la suya](#haga-la-suya).

> [!NOTE]
> Por ahora, las extensiones funcionan en **Windows**.

## Seguras por diseño

- **Paquetes oficiales firmados.** Los paquetes del catálogo oficial van firmados (ES256). Claupet muestra quién firmó
  cada paquete, y una extensión oficial lleva la clave oficial de Claupet, que viene dentro de la app.
- **Un catálogo firmado.** Claupet solo confía en el catálogo si su firma coincide con esa clave, nunca vuelve a uno
  más viejo y solo instala un paquete cuyo tamaño y SHA-256 coinciden con lo que dice el catálogo.
- **Usted decide qué puede hacer.** Cada extensión pide las capacidades que necesita (hablar por la mascota, los
  avisos, el micrófono, usar Claude con su plan…) y usted las aprueba. Las claves quedan cifradas en su equipo.
- **Aparte.** Las extensiones corren en su propio proceso, nunca dentro de Claupet.

## Haga la suya

Escríbala en lo que quiera: un programa (Python, Node, Go, Rust, .NET…), una biblioteca nativa con una pequeña ABI
de C, o simplemente un servidor HTTP. Un `manifest.json` dice qué ofrece, y `Claupet --extension-pack` convierte la
carpeta en un `.claupet` que puede instalar.

📖 **[La guía de extensiones](https://github.com/darrenarauz21/claupet/blob/main/docs/extensiones/README.md)** explica
cada ranura, el manifiesto, las pantallas, los permisos, la API de la app y ejemplos completos.

¿Tiene una idea para el catálogo oficial? [Abra un issue](https://github.com/darrenarauz21/claupet-extensions/issues).

## Para quien las publica

### Estructura

```text
extensions/<id>/        el código de cada extensión (manifest.json y sus archivos)
catalog.json            el catálogo firmado (se genera, nunca se edita a mano)
docs/catalog.md         el formato del catálogo
```

Cada versión se publica como una Release de GitHub con la etiqueta `<id>-v<versión>` y un archivo,
`<id>-<versión>.claupet`, firmado con la clave oficial de extensiones de Claupet.

### Publicar una versión

1. Suba `version` en `extensions/<id>/manifest.json`.
2. Empaquétela y fírmela **en su equipo** (la clave privada nunca va a GitHub):
   `Claupet.exe --extension-pack extensions/<id> out/<id>-<versión>.claupet --clave ~/.claupet-firma/claupet-extensiones.pem --firmante Claupet`
3. Cree la Release `<id>-v<versión>` con ese archivo.
4. Vuelva a generar y firmar `catalog.json` con `--extension-catalog` (vea [docs/catalog.md](docs/catalog.md)) y haga commit.

## Licencia

Cada extensión declara su licencia en su manifiesto. Claupet es un proyecto personal y no oficial, sin relación con
Anthropic, DeepSeek, Google ni OpenAI; sus nombres y logos son marcas de sus respectivos dueños.
