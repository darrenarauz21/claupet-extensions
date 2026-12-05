# Lector

`/leer` lee en voz alta, con la voz de Claupet, sin sacar nada del equipo: no usa a Claude ni internet.

| Escriba | Lee |
|---|---|
| `/leer` | Lo copiado |
| `/leer C:\Documentos\informe.docx` | El archivo: texto, Markdown, HTML, CSV, JSON o Word (`.docx`) |
| `/leer Un texto cualquiera` | Ese texto |
| `/leer [fr] Bonjour à tous` | En otro idioma: cualquiera de los 31 de la voz de Claupet (`en`, `fr`, `de`, `it`, `pt`, `ja`…) |
| `/leer parar` | Para enseguida |

- Responde enseguida (cuántas partes y unos cuántos minutos) y lee en segundo plano, de a un párrafo.
- Los bloques de código de un Markdown no se leen. Los PDF todavía no: copie el texto y escriba `/leer`.
- Lee hasta 200 000 letras de un archivo (unas 4 horas).

Necesita [Node.js](https://nodejs.org) (sin dependencias), la voz de Claupet descargada (**Ajustes › Asistente**) y
Claupet 2.7.7 o posterior. Permisos: `voice` (hablar) y `clipboard` (leer lo copiado).

**Pruebas:** `node --test tests` en la raíz de este repositorio.

---

# Reader

`/leer` reads aloud with Claupet's voice, without anything leaving your computer (no Claude, no internet): your
clipboard (`/leer`), a file (`/leer <path>`: text, Markdown, HTML, CSV, JSON or Word), some text (`/leer <text>`), in
any of the voice's 31 languages (`/leer [fr] …`). `/leer parar` stops it right away. It answers right away and reads in the
background, one paragraph at a time. Needs Node.js, Claupet's voice and Claupet 2.7.7 or later.
