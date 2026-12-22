#!/usr/bin/env node
// editor.mjs — servidor MCP (stdio) para editar el montaje de un tutorial.
//
// Trabaja sobre <proyecto>/edicion.json (formato en
// skills/tutorial/referencia-edicion.md), el mismo archivo que cambia la
// persona desde el editor. Cada cambio pide la `revision` que se leyó: si el
// archivo cambió entre medio, falla en vez de pisar el cambio del otro.
//
// Dos pistas: video (clips, en orden) y voz (voces, vinculadas a un clip o
// libres en un segundo del video).
//
// Sin dependencias: solo Node y los módulos de scripts/lib. Renderizar y
// capturar cuadros necesitan lo que instala preparar.mjs (ffmpeg y Chromium).
//
// Herramientas:
//   timeline_read    escenas, pistas, línea de tiempo, subtítulos y avisos
//   voice_words      palabras de la voz de una escena, con su tiempo
//   clip_update      recortar la toma, ajuste, transición, pausa final
//   clip_split       partir un clip en dos
//   clip_move        cambiar un clip de lugar
//   clip_add         agregar una escena al video (con su voz o sin ella)
//   clip_remove      sacar un clip (con sus voces o dejándolas libres)
//   voice_add        poner la voz de una escena en un clip o en un segundo del video
//   voice_update     recortar la voz, moverla, vincularla o soltarla, subtítulos a mano
//   voice_split      partir una voz en dos
//   voice_remove     sacar una voz
//   replacements_set grafías fonéticas → palabra real en los subtítulos
//   voice_settings   cómo suena la voz (voz, velocidad, tono) del proyecto o de una escena
//   voice_generate   genera la voz de las escenas (Claupet por defecto, o ElevenLabs)
//   render           borrador rápido o video final
//   template_list    plantillas de motion y la marca del proyecto
//   template_add     agrega un clip de plantilla (apertura, capítulo, mensaje, cierre)
//   template_update  cambia la plantilla, la duración o los textos de un clip de plantilla
//   brand_settings   lee o cambia la marca del proyecto (marca.json)
//   frame_capture    un cuadro del video, de una toma o de un clip de plantilla, como imagen
//   film_create      crea un film de producto de ejemplo (film.json)
//   film_check       valida un film y muestra su línea de tiempo
//   film_frames      cuadros de un film, como imágenes
//   film_render      arma el film (salida/film.mp4)
//   commercial_create, commercial_frames, commercial_render
//                    comerciales animados: de venta (checkout, pago, aforo,
//                    agotado) o de una app de agentes de IA
//   audio_providers  qué proveedores de música y efectos están listos
//   music_generate   genera una pista de música (ACE-Step local o remoto, o ElevenLabs)
//   sound_generate   genera un efecto de sonido (ElevenLabs)
//   editor_open      abre la página del editor en el navegador

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { delimiter, isAbsolute, join, relative, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { compactar, guardarEdicion, leerEdicion } from '../scripts/lib/edicion.mjs';
import { abrirProyecto, calcularMontaje, entradaMp4, localDeToma } from '../scripts/lib/montaje.mjs';
import {
  actualizarClip, actualizarPlantilla, actualizarVoz, agregarClip, agregarPlantilla, agregarVoz, fijarReemplazos, moverClip,
  partirClip, partirVoz, quitarClip, quitarVoz,
} from '../scripts/lib/operaciones.mjs';
import { NOMBRE_VALIDO, estadoRender, lanzarRender, palabrasDeEscena, vistaProyecto } from '../scripts/lib/proyecto.mjs';
import { abrirEditor, abrirNavegador, cerrarEditores } from '../scripts/lib/servidor-editor.mjs';
import { ajustesDeEscena, guardarAjustesVoz, regenerarVoces, resumenVoces } from '../scripts/lib/voces.mjs';
import { faltaPara, motorDe } from '../scripts/lib/motor-voz.mjs';
import { archivoDelProyecto, estaDentro, worktreeGit } from '../scripts/lib/seguro.mjs';
import { idiomaDe } from '../scripts/lib/guion.mjs';
import { exigirMarca, guardarMarca, leerMarca } from '../scripts/lib/marca.mjs';
import { abrirMotor } from '../scripts/lib/motion.mjs';
import { IDS_PLANTILLAS, describirPlantillas, plantillaPorId } from '../motion/catalogo.js';
import { cuadrosFilm, filmDeEjemplo, leerFilm, renderFilm, rutasFilm, tablaFilm } from '../scripts/lib/film.mjs';
import { DURACION as DURACION_COMERCIAL, BPM as BPM_COMERCIAL, comercialDeEjemplo, cuadrosComercial, leerComercial, NOMBRES_PELICULAS, renderComercial, rutasComercial } from '../scripts/lib/comercial.mjs';
import { ErrorSonido, PROVEEDORES, estadoSonido, generarSonido } from '../scripts/lib/sonido/index.mjs';

const VERSION = '0.3.0';
const ANCHO_CAPTURA = 960;
const PREPARAR = fileURLToPath(new URL('../scripts/preparar.mjs', import.meta.url));

class ErrorUsuario extends Error {}

// --- Esquemas -----------------------------------------------------------------

const PROYECTO = { type: 'string', description: 'Carpeta del proyecto (la que tiene guion.json), por ejemplo tutoriales/<slug>. Tiene que estar en la carpeta de trabajo de la sesión o, si la sesión es un worktree de git, en la carpeta principal del repositorio, donde se busca una ruta relativa que no esté en la copia.' };
const REVISION = { type: 'integer', minimum: 0, description: 'La "revision" que devolvió timeline_read (o el último cambio). Si el archivo cambió desde entonces, el cambio falla y hay que volver a leer.' };
const ID_CLIP = { type: 'string', description: 'id del clip (pista de video).' };
const ID_VOZ = { type: 'string', description: 'id de la voz (pista de voz).' };
const ESCENA = { type: 'string', description: 'id de la escena del guion.' };
const segundos = (d) => ({ type: 'number', minimum: 0, description: d });
const PLANTILLA = { type: 'string', enum: [...IDS_PLANTILLAS], description: 'id de la plantilla (los campos de cada una los da template_list).' };
const TEXTOS = { type: 'object', description: 'Textos de la plantilla, { campo: texto } en una sola línea cada uno. Los campos y su largo máximo los da template_list.' };
const COLOR_O_NULL = (d) => ({ type: ['string', 'null'], description: d + ' #RRGGBB; null vuelve al valor por defecto.' });
const conProyecto = (props, required) => ({ type: 'object', properties: { project: PROYECTO, ...props }, required: ['project', ...required] });

const HERRAMIENTAS = [
  {
    name: 'timeline_read',
    description: 'Lee el montaje: escenas del guion (duración de toma y de voz), la pista de video (clips en orden, con su tramo de toma y dónde caen en el video), la pista de voz (cada voz con su tramo de audio, si está vinculada a un clip o libre, y dónde suena), los subtítulos que salen y los avisos (voces que se pisan, voz sin audio). Úsala antes de cualquier cambio: da la "revision" que piden las demás.',
    inputSchema: conProyecto({}, []),
  },
  {
    name: 'voice_words',
    description: 'Palabras de la voz de una escena con su tiempo (s desde el inicio del audio). Sirve para elegir dónde cortar una voz (start, end, at de las herramientas voice_*) y para escribir subtítulos a mano.',
    inputSchema: conProyecto({ scene: ESCENA }, ['scene']),
  },
  {
    name: 'clip_update',
    description: 'Cambia un clip de video. Solo se tocan los campos que se pasan. start y end son segundos de la TOMA (video/<escena>.mp4).',
    inputSchema: conProyecto({
      revision: REVISION, id: ID_CLIP,
      start: segundos('Dónde empieza el clip dentro de la toma.'),
      end: { type: ['number', 'null'], minimum: 0, description: 'Dónde termina dentro de la toma; null = hasta el final.' },
      fit: { type: 'boolean', description: 'Ajustar la toma a sus voces vinculadas acortando o alargando sus pausas.' },
      transition: { type: 'string', enum: ['fundido', 'corte'], description: 'Cómo entra este clip.' },
      pause_after: { type: 'number', minimum: 0, maximum: 10, description: 's de imagen después de la última palabra de sus voces vinculadas (0.8 por defecto).' },
    }, ['revision', 'id']),
  },
  {
    name: 'clip_split',
    description: 'Parte un clip de video en dos en un segundo de la TOMA, como una cuchilla: el segundo clip entra con corte, las voces vinculadas que suenan sobre el corte se parten con él y las que empiezan después pasan al clip nuevo.',
    inputSchema: conProyecto({
      revision: REVISION, id: ID_CLIP,
      at: segundos('Segundo de la toma donde se parte; tiene que quedar dentro del clip.'),
      new_id: { type: 'string', description: 'id del clip nuevo; por defecto <id>-b.' },
    }, ['revision', 'id', 'at']),
  },
  {
    name: 'clip_move',
    description: 'Mueve un clip a otra posición de la pista de video (0 = primero). Sus voces vinculadas se mueven con él; las libres se quedan en su segundo.',
    inputSchema: conProyecto({ revision: REVISION, id: ID_CLIP, to_index: { type: 'integer', minimum: 0 } }, ['revision', 'id', 'to_index']),
  },
  {
    name: 'clip_add',
    description: 'Agrega una escena a la pista de video, completa. Con with_voice (por defecto true) agrega también su voz, vinculada.',
    inputSchema: conProyecto({
      revision: REVISION, scene: ESCENA,
      id: { type: 'string', description: 'id del clip; por defecto el de la escena (o con sufijo si ya existe).' },
      index: { type: 'integer', minimum: 0, description: 'Posición; por defecto al final.' },
      with_voice: { type: 'boolean', description: 'Agregar también la voz de la escena, vinculada al clip (true por defecto).' },
    }, ['revision', 'scene']),
  },
  {
    name: 'clip_remove',
    description: 'Saca un clip del video. Sus voces vinculadas se van con él, salvo con keep_voices, que las deja libres donde sonaban. Las tomas y el audio no se borran. No se puede sacar el último clip.',
    inputSchema: conProyecto({ revision: REVISION, id: ID_CLIP, keep_voices: { type: 'boolean' } }, ['revision', 'id']),
  },
  {
    name: 'voice_add',
    description: 'Pone la voz de una escena en la pista de voz. Con clip, queda vinculada a ese clip y "at" son segundos desde el inicio del clip (0.4 por defecto). Sin clip, queda libre y "at" es el segundo del video. start y end recortan el audio.',
    inputSchema: conProyecto({
      revision: REVISION, scene: ESCENA,
      clip: { type: 'string', description: 'id del clip al que se vincula; sin él, la voz queda libre.' },
      at: segundos('Desde el inicio del clip (vinculada) o segundo del video (libre).'),
      start: segundos('Dónde empieza dentro del audio.'),
      end: { type: ['number', 'null'], minimum: 0, description: 'Dónde termina dentro del audio; null = hasta el final.' },
      id: { type: 'string', description: 'id de la voz; por defecto el de la escena (o con sufijo).' },
    }, ['revision', 'scene']),
  },
  {
    name: 'voice_update',
    description: 'Cambia una voz. start y end son segundos del AUDIO (audio/<escena>.mp3): corta en el hueco entre dos palabras (voice_words). at la mueve: segundos desde el inicio de su clip si está vinculada, o segundo del video si está libre. clip la vincula a otro clip o, con null, la deja libre, sin moverla de donde suena (salvo que también pases at). subtitles reemplaza sus subtítulos (s desde el inicio de la voz); null vuelve a los de la voz.',
    inputSchema: conProyecto({
      revision: REVISION, id: ID_VOZ,
      start: segundos('Dónde empieza dentro del audio.'),
      end: { type: ['number', 'null'], minimum: 0, description: 'Dónde termina dentro del audio; null = hasta el final.' },
      at: segundos('Nueva posición (ver arriba).'),
      clip: { type: ['string', 'null'], description: 'id del clip al que se vincula, o null para dejarla libre.' },
      subtitles: {
        type: ['array', 'null'],
        description: 'Subtítulos a mano para esta voz (s desde el inicio de la voz); null vuelve a los generados.',
        items: { type: 'object', properties: { start: { type: 'number' }, end: { type: 'number' }, text: { type: 'string' } }, required: ['start', 'end', 'text'] },
      },
    }, ['revision', 'id']),
  },
  {
    name: 'voice_split',
    description: 'Parte una voz en dos en un segundo de su AUDIO (búscalo con voice_words, entre dos palabras). La segunda parte sigue sonando donde sonaba; después se puede mover con voice_update.',
    inputSchema: conProyecto({
      revision: REVISION, id: ID_VOZ,
      at: segundos('Segundo del audio donde se parte.'),
      new_id: { type: 'string', description: 'id de la voz nueva; por defecto <id>-b.' },
    }, ['revision', 'id', 'at']),
  },
  {
    name: 'voice_remove',
    description: 'Saca una voz del montaje. El audio no se borra.',
    inputSchema: conProyecto({ revision: REVISION, id: ID_VOZ }, ['revision', 'id']),
  },
  {
    name: 'replacements_set',
    description: 'Fija la lista de reemplazos de los subtítulos generados: cómo se dice → cómo se escribe (p. ej. ["bakend", "backend"]). Reemplaza la lista entera.',
    inputSchema: conProyecto({
      revision: REVISION,
      pairs: { type: 'array', items: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 2 } },
    }, ['revision', 'pairs']),
  },
  {
    name: 'voice_settings',
    description: 'Lee o cambia cómo suena la voz, guardado en guion.json: la voz (voice_id: F4 o M1 son la voz de Claupet, femenina y masculina, que es la de por defecto y no tiene costo; otro id es una voz de ElevenLabs), la velocidad (0.7 a 1.2), y, solo con ElevenLabs, la expresión (style, 0 a 1: más alto, más dramática; por encima de 0.4 suena a locutor de tráiler) y la estabilidad (stability, 0 a 1: más alto, más pareja). Sin scene cambia los del proyecto; con scene, los propios de esa escena (reset vuelve a los del proyecto). Sin campos, solo lee. No regenera el audio: eso lo hace voice_generate, o la persona desde el editor.',
    inputSchema: conProyecto({
      scene: { type: 'string', description: 'id de la escena; sin él, los ajustes del proyecto.' },
      voice_id: { type: ['string', 'null'], description: 'F4 o M1 (voz de Claupet) o un id de ElevenLabs; null quita la elección (usa la del proyecto o la de por defecto, Claupet).' },
      speed: { type: 'number', minimum: 0.7, maximum: 1.2 },
      style: { type: 'number', minimum: 0, maximum: 1 },
      stability: { type: 'number', minimum: 0, maximum: 1 },
      reset: { type: 'boolean', description: 'Con scene: quita los ajustes propios de la escena.' },
    }, []),
  },
  {
    name: 'voice_generate',
    description: 'Genera la voz (audio/<escena>.mp3 y su .json con el tiempo de cada palabra) de las escenas pedidas, o de todas las que tienen narración, con los ajustes de voice_settings. Por defecto usa la voz de Claupet: en este equipo y sin costo. Si la escena o el proyecto eligieron una voz de ElevenLabs, usa ElevenLabs y gasta créditos. Reemplaza la voz que hubiera y reubica por palabra los cortes de sus voces en la edición. Tarda unos segundos por escena.',
    inputSchema: conProyecto({
      scenes: { type: 'array', items: { type: 'string' }, description: 'ids de las escenas; sin él, todas las que tienen narración.' },
    }, []),
  },
  {
    name: 'render',
    description: 'Arma el video según la edición. draft=true (por defecto) hace salida/borrador.mp4 en 1280x720, rápido; draft=false hace salida/tutorial.mp4 en 1920x1080. Solo rehace los clips que cambiaron. Devuelve la tabla del montaje y los avisos. Si la persona tiene el editor abierto, ya ve los cambios en vivo: arma el final solo cuando lo pida.',
    inputSchema: conProyecto({
      draft: { type: 'boolean', description: 'Borrador rápido (true) o video final (false).' },
      name: { type: 'string', description: 'Nombre del archivo de salida sin extensión; por defecto "borrador" o "tutorial".' },
    }, []),
  },
  {
    name: 'template_list',
    description: 'Lista las plantillas de motion que se pueden poner en la pista de video (apertura con halo, rejilla en onda, cortina de capítulo, aurora con burbuja, cierre con cortes de marca), con sus campos de texto y su duración, y la marca del proyecto con la que se dibujan (marca.json).',
    inputSchema: conProyecto({}, []),
  },
  {
    name: 'template_add',
    description: 'Agrega un clip de plantilla de motion a la pista de video: una apertura, la portada de un capítulo, un mensaje o un cierre, dibujados con la marca del proyecto. No necesita toma. Si se le vincula una voz más larga, la plantilla se alarga sin congelarse. Transición y pausa final se cambian con clip_update.',
    inputSchema: conProyecto({
      revision: REVISION, template: PLANTILLA, texts: TEXTOS,
      duration: { type: 'number', minimum: 2, maximum: 60, description: 's que dura; por defecto, la duración natural de la plantilla.' },
      id: { type: 'string', description: 'id del clip; por defecto el de la plantilla (o con sufijo si ya existe).' },
      index: { type: 'integer', minimum: 0, description: 'Posición en la pista de video (0 = primero); por defecto al final.' },
    }, ['revision', 'template']),
  },
  {
    name: 'template_update',
    description: 'Cambia un clip de plantilla: otra plantilla (los textos que no son de la nueva se descartan), su duración o sus textos. Los textos se mezclan con los que tiene; "" o null borra uno y vuelve a su valor por defecto.',
    inputSchema: conProyecto({
      revision: REVISION, id: ID_CLIP, template: PLANTILLA, texts: TEXTOS,
      duration: { type: ['number', 'null'], minimum: 2, maximum: 60, description: 's que dura; null vuelve a la duración natural.' },
    }, ['revision', 'id']),
  },
  {
    name: 'brand_settings',
    description: 'Lee o cambia la marca de un tutorial o de un film (marca.json), con la que se dibujan todas las plantillas. Sin campos, solo la lee. Los colores van del principal al último; el logo y la fuente son rutas relativas al proyecto. null en un campo lo vuelve al valor por defecto. Cambiar la marca rehace los clips de plantilla en el próximo render.',
    inputSchema: conProyecto({
      name: { type: ['string', 'null'], description: 'Nombre de la marca (lo usa el cierre).' },
      colors: { type: ['array', 'null'], items: { type: 'string' }, description: 'De 2 a 8 colores #RRGGBB; el primero es el principal.' },
      dark: COLOR_O_NULL('Fondo oscuro.'),
      light: COLOR_O_NULL('Fondo claro.'),
      logo: { type: ['string', 'null'], description: 'Logo: ruta relativa al proyecto (SVG, PNG, JPG o WebP, hasta 5 MB), por ejemplo marca/logo.svg.' },
      font: { type: ['string', 'null'], description: 'Fuente: ruta relativa al proyecto (TTF, OTF, WOFF o WOFF2, hasta 10 MB). Debe tener licencia para incrustarla en video.' },
    }, []),
  },
  {
    name: 'frame_capture',
    description: 'Devuelve un cuadro como imagen PNG. Con "time": un segundo del video armado (el borrador, o el final con source="final"). Con "scene" y "take_time": un segundo de la toma cruda de esa escena, para elegir dónde cortar. Con "clip" y "clip_time": un segundo de un clip de plantilla, dibujado al momento (no hace falta armar el video).',
    inputSchema: conProyecto({
      time: segundos('Segundo del video armado.'),
      source: { type: 'string', enum: ['draft', 'final'], description: 'Qué video armado: el borrador (por defecto) o el final.' },
      scene: { type: 'string', description: 'id de la escena cuya toma cruda se mira.' },
      take_time: segundos('Segundo de la toma cruda.'),
      clip: { type: 'string', description: 'id de un clip de plantilla.' },
      clip_time: segundos('Segundo desde el inicio del clip de plantilla.'),
    }, []),
  },
  {
    name: 'film_create',
    description: 'Crea un film de producto: una pieza de motion hecha solo de plantillas, con la marca del proyecto, música y voces opcionales, sin grabar pantalla. Deja un film.json de ejemplo con las cinco plantillas en la carpeta (no pisa uno que exista). Edita film.json para cambiar escenas, textos, duraciones y audio (formato en skills/film/referencia.md) y la marca con brand_settings.',
    inputSchema: { type: 'object', properties: { project: { type: 'string', description: 'Carpeta del film, por ejemplo films/<slug>; dentro de la carpeta de trabajo.' }, title: { type: 'string', description: 'Título del producto.' } }, required: ['project'] },
  },
  {
    name: 'film_check',
    description: 'Valida film.json y muestra la línea de tiempo del film (escenas, segundos, transiciones, voces y música) y los avisos de la marca.',
    inputSchema: { type: 'object', properties: { project: { type: 'string', description: 'Carpeta del film (la que tiene film.json).' } }, required: ['project'] },
  },
  {
    name: 'film_frames',
    description: 'Dibuja cuadros del film en los segundos pedidos y los devuelve como imágenes, sin armar el video. Úsalo para revisar antes de render.',
    inputSchema: { type: 'object', properties: {
      project: { type: 'string', description: 'Carpeta del film.' },
      times: { type: 'array', items: { type: 'number' }, description: 'Segundos del film (hasta 6).' },
    }, required: ['project', 'times'] },
  },
  {
    name: 'film_render',
    description: 'Arma el film: draft=true (por defecto) hace salida/film-borrador.mp4 en 1280x720, rápido; draft=false hace salida/film.mp4 con el tamaño y los fps de film.json. Solo redibuja las escenas que cambiaron.',
    inputSchema: { type: 'object', properties: {
      project: { type: 'string', description: 'Carpeta del film.' },
      draft: { type: 'boolean', description: 'Borrador rápido (true) o video final (false).' },
    }, required: ['project'] },
  },
  {
    name: 'commercial_create',
    description: `Crea un comercial animado de ${DURACION_COMERCIAL} s. film="venta": un pase o producto pasa por el checkout, se paga, un contador llena el aforo y termina en "Agotado" y la marca. film="agentes", para una app o consola de agentes de IA: una instrucción, los pasos del agente en vivo, tres agentes a la vez, el plan que avanza y la marca. Lo que se ve es simulado. Deja un comercial.json de ejemplo (no pisa uno que exista); edítalo con los campos de skills/comercial/referencia.md. La marca sale de marca.json (brand_settings).`,
    inputSchema: { type: 'object', properties: {
      project: { type: 'string', description: 'Carpeta del comercial, por ejemplo comerciales/<slug>; dentro de la carpeta de trabajo.' },
      film: { type: 'string', enum: NOMBRES_PELICULAS, description: 'La película: venta (por defecto) o agentes.' },
      event: { type: 'string', description: 'Solo venta: nombre corto del evento o producto (hasta 14 caracteres).' },
      city: { type: 'string', description: 'Solo venta: ciudad (hasta 16 caracteres).' },
      language: { type: 'string', enum: ['es', 'en'], description: 'Idioma de los textos de la película.' },
    }, required: ['project'] },
  },
  {
    name: 'commercial_frames',
    description: 'Dibuja cuadros del comercial en los segundos pedidos y los devuelve como imágenes. En venta, revisa la apertura (1.5), los dos totales (3.6 y 4.3), el paso al primer asiento (5.2), el contador (8.7), "Agotado" (9.6) y la marca final (12.2). En agentes, la instrucción (1.7), el diff (4.2), los tres agentes (6.1), el plan (8.5) y la marca (12.2).',
    inputSchema: { type: 'object', properties: {
      project: { type: 'string', description: 'Carpeta del comercial.' },
      times: { type: 'array', items: { type: 'number' }, description: `Segundos (hasta 6), de 0 a ${DURACION_COMERCIAL}.` },
    }, required: ['project', 'times'] },
  },
  {
    name: 'commercial_render',
    description: 'Arma el comercial: salida/comercial.html (para abrir en un navegador con WebGL2) y el MP4. draft=true (por defecto): salida/comercial-borrador.mp4 en 960 px a 30 fps; draft=false: salida/comercial.mp4 en 1920 px, 60 fps y 5 muestras por cuadro (tarda varios minutos).',
    inputSchema: { type: 'object', properties: {
      project: { type: 'string', description: 'Carpeta del comercial.' },
      draft: { type: 'boolean', description: 'Borrador rápido (true) o video final (false).' },
      width: { type: 'integer', enum: [640, 960, 1280, 1920, 3840], description: 'Solo el final: ancho en px.' },
      fps: { type: 'integer', enum: [24, 30, 60], description: 'Solo el final: cuadros por segundo.' },
    }, required: ['project'] },
  },
  {
    name: 'audio_providers',
    description: 'Dice qué proveedores de música y efectos están listos: acestep (ACE-Step 1.5, el modelo abierto, en esta máquina o en un servidor propio con clave) y elevenlabs (música y efectos con la clave de ElevenLabs; gasta créditos).',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'music_generate',
    description: `Genera una pista de música y la guarda en <project>/audio/<name>.mp3 (con <name>.json de lo pedido). Para un film, ponla en film.json (audio.musica); para un comercial, en comercial.json (musica), a ${BPM_COMERCIAL} BPM y ${Math.ceil(DURACION_COMERCIAL)} s o más. Pide confirmación antes: ElevenLabs gasta créditos y ACE-Step puede tardar minutos.`,
    inputSchema: { type: 'object', properties: {
      project: { type: 'string', description: 'Carpeta de un tutorial, un film o un comercial.' },
      name: { type: 'string', description: 'Nombre del archivo, sin extensión (letras, números, - y _).' },
      prompt: { type: 'string', description: 'Cómo suena: género, instrumentos, energía, sin marcas ni artistas reales.' },
      duration: { type: 'number', description: 'Segundos (ACE-Step: 10 a 600; ElevenLabs: 3 a 600).' },
      provider: { type: 'string', enum: [...PROVEEDORES.musica], description: 'Por defecto acestep.' },
      bpm: { type: 'integer', minimum: 30, maximum: 300, description: 'Solo ACE-Step.' },
      key: { type: 'string', description: 'Solo ACE-Step: tonalidad, por ejemplo "C Major" o "Am".' },
      time_signature: { type: 'integer', enum: [2, 3, 4, 6], description: 'Solo ACE-Step: compás.' },
      lyrics: { type: 'string', description: 'Solo ACE-Step: letra con [verse], [chorus]...; sin letra es instrumental.' },
      seed: { type: 'integer', minimum: 0, description: 'Solo ACE-Step: semilla para repetir un resultado.' },
      replace: { type: 'boolean', description: 'Reemplazar un archivo con el mismo nombre.' },
    }, required: ['project', 'name', 'prompt', 'duration'] },
  },
  {
    name: 'sound_generate',
    description: 'Genera un efecto de sonido (un clic, un whoosh, una campana de pago) con ElevenLabs y lo guarda en <project>/audio/<name>.mp3. En un film se pone en audio.efectos con su segundo. Gasta créditos: pide confirmación antes.',
    inputSchema: { type: 'object', properties: {
      project: { type: 'string', description: 'Carpeta de un tutorial, un film o un comercial.' },
      name: { type: 'string', description: 'Nombre del archivo, sin extensión.' },
      prompt: { type: 'string', description: 'Qué se oye, en una frase.' },
      duration: { type: 'number', minimum: 0.5, maximum: 30, description: 'Segundos; sin ella, la elige el servicio.' },
      prompt_influence: { type: 'number', minimum: 0, maximum: 1, description: 'Qué tan literal (por defecto 0.3).' },
      loop: { type: 'boolean', description: 'Que se pueda repetir sin cortes.' },
      replace: { type: 'boolean', description: 'Reemplazar un archivo con el mismo nombre.' },
    }, required: ['project', 'name', 'prompt'] },
  },
  {
    name: 'editor_open',
    description: 'Abre el editor visual del montaje en el navegador de la persona (http://127.0.0.1, con un enlace de un solo uso). La página y estas herramientas cambian el mismo edicion.json y cada uno ve en vivo los cambios del otro. Queda abierto mientras dure la sesión.',
    inputSchema: conProyecto({ open_browser: { type: 'boolean', description: 'Abrir el navegador (true por defecto). Con false solo devuelve el enlace.' } }, []),
  },
];

// --- Utilidades ---------------------------------------------------------------

// Carpetas donde puede estar un proyecto:
//   - la de trabajo de la sesión;
//   - si la sesión es un worktree de git (Claupet abre cada sesión en una copia
//     del repositorio), la carpeta principal de ese repositorio: los proyectos
//     están en tutoriales/, que git ignora, así que la copia no los trae;
//   - las que diga TUTORIAL_STUDIO_PROYECTOS (separadas como el PATH).
// Un modelo engañado por un texto de un proyecto no puede apuntar las
// herramientas a otra carpeta.
const WORKTREE = worktreeGit(process.cwd());
const RAICES = [
  process.cwd(),
  ...(WORKTREE ? [WORKTREE.principal] : []),
  ...String(process.env.TUTORIAL_STUDIO_PROYECTOS || '').split(delimiter).filter(Boolean),
];

// Ubica la carpeta de un proyecto (tutorial o film) por el archivo que la define.
function ubicarCarpeta(valor, archivo, queEs) {
  if (!valor || typeof valor !== 'string') throw new ErrorUsuario('Falta "project": la carpeta del proyecto.');
  let raiz = resolve(valor);
  // Una ruta relativa que no está en la copia de la sesión se busca en el mismo
  // lugar de la carpeta principal del repositorio.
  if (!existsSync(join(raiz, archivo)) && WORKTREE && !isAbsolute(valor)) {
    const enPrincipal = resolve(WORKTREE.principal, relative(WORKTREE.raiz, process.cwd()), valor);
    if (existsSync(join(enPrincipal, archivo))) raiz = enPrincipal;
  }
  if (!existsSync(join(raiz, archivo))) throw new ErrorUsuario(`${raiz} no tiene ${archivo}: ${queEs}.`);
  exigirPermitida(raiz);
  return raiz;
}

function exigirPermitida(raiz) {
  const permitida = RAICES.some((r) => { try { return estaDentro(r, raiz); } catch { return false; } });
  if (!permitida) {
    const donde = WORKTREE ? `${process.cwd()} ni de la carpeta principal del repositorio (${WORKTREE.principal})` : process.cwd();
    throw new ErrorUsuario(`${raiz} está fuera de la carpeta de trabajo (${donde}). Para editar proyectos de otra carpeta, agrégala a la variable TUTORIAL_STUDIO_PROYECTOS.`);
  }
}

const carpeta = (a) => ubicarCarpeta(a.project, 'guion.json', 'no es un proyecto de /tutorial');
const carpetaFilm = (a) => ubicarCarpeta(a.project, 'film.json', 'no es un film (créalo con film_create)');
const carpetaComercial = (a) => ubicarCarpeta(a.project, 'comercial.json', 'no es un comercial (créalo con commercial_create)');
// La marca y el audio valen para un tutorial, un film o un comercial.
function carpetaDeTrabajo(a) {
  const raiz = resolve(String(a.project || ''));
  if (existsSync(join(raiz, 'film.json'))) return carpetaFilm(a);
  if (existsSync(join(raiz, 'comercial.json'))) return carpetaComercial(a);
  return carpeta(a);
}
const carpetaConMarca = carpetaDeTrabajo;

// Comprueba los tipos de los argumentos contra el esquema de la herramienta.
// El cliente no siempre lo hace, y un tipo equivocado no debe llegar al código.
function validarArgs(herramienta, a) {
  if (!a || typeof a !== 'object' || Array.isArray(a)) throw new ErrorUsuario('Los argumentos deben ser un objeto.');
  const props = herramienta.inputSchema.properties || {};
  for (const req of herramienta.inputSchema.required || []) {
    if (a[req] === undefined) throw new ErrorUsuario(`Falta "${req}".`);
  }
  const tipoDe = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
  for (const [k, v] of Object.entries(a)) {
    const esquema = props[k];
    if (!esquema) throw new ErrorUsuario(`"${k}" no es un argumento de ${herramienta.name}.`);
    if (v === undefined) continue;
    const tipos = [].concat(esquema.type);
    const t = tipoDe(v);
    const ok = tipos.includes(t) || (t === 'integer' && tipos.includes('number'));
    if (!ok) throw new ErrorUsuario(`"${k}" debe ser ${tipos.join(' o ')}.`);
    if (typeof v === 'number' && !Number.isFinite(v)) throw new ErrorUsuario(`"${k}" debe ser un número finito.`);
    if (esquema.enum && !esquema.enum.includes(v)) throw new ErrorUsuario(`"${k}" debe ser ${esquema.enum.join(' o ')}.`);
    if (typeof v === 'string' && v.length > 4096) throw new ErrorUsuario(`"${k}" es demasiado largo.`);
    if (t === 'array' && esquema.items && esquema.items.type === 'object') {
      for (const it of v) {
        if (!it || typeof it !== 'object' || Array.isArray(it)) throw new ErrorUsuario(`"${k}" debe ser una lista de objetos.`);
        for (const [ik, iesq] of Object.entries(esquema.items.properties || {})) {
          if (it[ik] !== undefined && typeof it[ik] !== iesq.type) throw new ErrorUsuario(`"${k}[].${ik}" debe ser ${iesq.type}.`);
        }
      }
    }
    if (t === 'array' && esquema.items && esquema.items.type === 'array') {
      for (const it of v) {
        if (!Array.isArray(it) || !it.every((x) => typeof x === 'string')) throw new ErrorUsuario(`"${k}" debe ser una lista de pares de textos.`);
      }
    }
  }
}

function leer(a) {
  try { return leerEdicion(carpeta(a)); }
  catch (e) { throw e instanceof ErrorUsuario ? e : new ErrorUsuario(e.message); }
}

// El montaje calculado (dónde empieza cada clip): lo piden las operaciones que
// mueven una voz entre "vinculada" y "libre" sin que cambie de lugar.
function montajeDe(a) {
  try { return calcularMontaje(abrirProyecto(carpeta(a))); }
  catch (e) { throw e instanceof ErrorUsuario ? e : new ErrorUsuario(e.message); }
}
const iniciosDe = (m) => Object.fromEntries(m.clips.map((f) => [f.id, f.inicio]));

// Aplica un cambio sobre la edición compacta y la guarda con control de revisión.
// Los errores de lib/operaciones.mjs y de la validación llegan al agente tal cual.
function cambiar(a, fn) {
  if (!Number.isInteger(a.revision)) throw new ErrorUsuario('Falta "revision": léela con timeline_read.');
  const { guion, rutas, edicion } = leer(a);
  const ed = structuredClone(compactar(edicion));
  try {
    const nota = fn(ed, guion) || '';
    const nueva = guardarEdicion(rutas, ed, guion, { revisionEsperada: a.revision });
    const pistas = `${nueva.clips.length} clips (${nueva.clips.map((c) => c.id).join(', ')}) · ${nueva.voces.length} voces (${nueva.voces.map((v) => v.id).join(', ') || 'ninguna'})`;
    const encabezado = nueva.sinCambios ? `Sin cambios: revisión ${nueva.revision}` : `OK revisión ${nueva.revision}`;
    return `${encabezado} · ${pistas}${nota ? '\n' + nota : ''}`;
  } catch (e) {
    throw new ErrorUsuario(e.message);
  }
}

const escenasDe = (guion) => guion.escenas.map((e) => e.id);

// --- Acciones -----------------------------------------------------------------

function timelineRead(a) {
  const raiz = carpeta(a);
  try { return JSON.stringify(vistaProyecto(raiz, { detalle: false }), null, 1); }
  catch (e) { throw new ErrorUsuario(e.message); }
}

function voiceWords(a) {
  const { guion, rutas } = leer(a);
  if (!guion.escenas.some((e) => e.id === a.scene)) throw new ErrorUsuario(`"${a.scene}" no es una escena del guion.`);
  let lista;
  try { lista = palabrasDeEscena(rutas, a.scene); } catch (e) { throw new ErrorUsuario(e.message); }
  const lineas = lista.map((p) => `${p.ini.toFixed(2)}-${p.fin.toFixed(2)} ${p.texto}`);
  return `Voz de ${a.scene} (${lineas.length} palabras; s desde el inicio del audio):\n${lineas.join('\n')}`;
}

const clipUpdate = (a) => cambiar(a, (ed) => actualizarClip(ed, a.id, {
  entrada: a.start, salida: a.end, ajuste: a.fit, transicion: a.transition, pausa_final: a.pause_after,
}));

function clipSplit(a) {
  // Dónde cae el corte dentro del clip, en el video: decide qué voces pasan al clip nuevo.
  // Sin tomas o sin ffmpeg no se puede medir: el clip se parte igual y sus voces quedan en la primera parte.
  let m = null;
  try { m = montajeDe(a); } catch { m = null; }
  const f = m ? m.clips.find((x) => x.id === a.id) : null;
  const local = f ? localDeToma(f, a.at) : undefined;
  // Las voces vinculadas que suenan sobre el corte se parten con el clip.
  const voces = local === undefined ? [] : m.voces
    .filter((x) => x.voz.clip === a.id && x.existe && x.voz.en < local - 0.05 && x.voz.en + x.da > local + 0.05)
    .map((x) => ({ id: x.id, en: Math.round((x.ai + local - x.voz.en) * 1000) / 1000 }));
  return cambiar(a, (ed) => partirClip(ed, a.id, a.at, { local, nuevoId: a.new_id, voces }).nota);
}

const clipMove = (a) => cambiar(a, (ed) => { moverClip(ed, a.id, a.to_index); });
const clipAdd = (a) => cambiar(a, (ed, guion) => {
  agregarClip(ed, escenasDe(guion), a.scene, { id: a.id, indice: a.index, conVoz: a.with_voice !== false });
});
function clipRemove(a) {
  const inicios = a.keep_voices ? iniciosDe(montajeDe(a)) : undefined;
  return cambiar(a, (ed) => { quitarClip(ed, a.id, { dejarVoces: !!a.keep_voices, inicios }); });
}

const voiceAdd = (a) => cambiar(a, (ed, guion) => {
  agregarVoz(ed, escenasDe(guion), a.scene, { id: a.id, clip: a.clip, en: a.at, entrada: a.start, salida: a.end });
});
function voiceUpdate(a) {
  const inicios = a.clip !== undefined ? iniciosDe(montajeDe(a)) : undefined;
  return cambiar(a, (ed) => actualizarVoz(ed, a.id, {
    entrada: a.start, salida: a.end, en: a.at, clip: a.clip,
    subtitulos: a.subtitles == null ? a.subtitles : a.subtitles.map((s) => ({ ini: s.start, fin: s.end, texto: s.text })),
  }, { inicios }));
}
// --- Plantillas y marca -----------------------------------------------------------

const camposDe = (id) => (plantillaPorId(id) ? plantillaPorId(id).campos.map((c) => c.clave) : undefined);

function templateList(a) {
  const raiz = carpeta(a);
  const { guion } = leer(a);
  const m = leerMarca(raiz);
  return JSON.stringify({
    plantillas: describirPlantillas(idiomaDe(guion)),
    marca: { archivo: m.existe ? 'marca.json' : 'sin marca.json (marca por defecto)', ...m.marca, logo: m.cruda.logo ?? null, fuente: m.cruda.fuente ?? null, errores: m.errores },
  }, null, 1);
}

const templateAdd = (a) => cambiar(a, (ed) => {
  agregarPlantilla(ed, IDS_PLANTILLAS, a.template, { id: a.id, indice: a.index, duracion: a.duration, textos: a.texts });
});

const templateUpdate = (a) => cambiar(a, (ed) => {
  const actual = ed.clips.find((c) => c.id === a.id);
  const destino = a.template ?? (actual && actual.plantilla);
  actualizarPlantilla(ed, a.id, { plantilla: a.template, duracion: a.duration, textos: a.texts }, { plantillas: IDS_PLANTILLAS, campos: camposDe(destino) });
});

function brandSettings(a) {
  const raiz = carpetaConMarca(a);
  const mapa = { name: 'nombre', colors: 'colores', dark: 'oscuro', light: 'claro', logo: 'logo', font: 'fuente' };
  const cambios = {};
  for (const [k, campo] of Object.entries(mapa)) if (a[k] !== undefined) cambios[campo] = a[k];
  let m;
  try { m = Object.keys(cambios).length ? guardarMarca(raiz, cambios) : leerMarca(raiz); }
  catch (e) { throw new ErrorUsuario(e.message); }
  const encabezado = Object.keys(cambios).length ? 'OK marca.json guardado' : (m.existe ? 'marca.json' : 'Sin marca.json: se usa la marca por defecto');
  return `${encabezado}\n` + JSON.stringify({ ...m.marca, logo: m.cruda.logo ?? null, fuente: m.cruda.fuente ?? null, errores: m.errores }, null, 1);
}

const voiceSplit = (a) => cambiar(a, (ed) => partirVoz(ed, a.id, a.at, { nuevoId: a.new_id }).nota);
const voiceRemove = (a) => cambiar(a, (ed) => { quitarVoz(ed, a.id); });
const replacementsSet = (a) => cambiar(a, (ed) => { fijarReemplazos(ed, a.pairs); });

function voiceSettings(a) {
  const { guion, rutas } = leer(a);
  if (a.scene !== undefined && !guion.escenas.some((e) => e.id === a.scene)) throw new ErrorUsuario(`"${a.scene}" no es una escena del guion.`);
  const cambios = {};
  if (a.voice_id !== undefined) cambios.voz = a.voice_id;
  if (a.speed !== undefined) cambios.velocidad = a.speed;
  if (a.style !== undefined) cambios.estilo = a.style;
  if (a.stability !== undefined) cambios.estabilidad = a.stability;
  if (a.reset) cambios.quitar = true;
  if (Object.keys(cambios).length) {
    try { guardarAjustesVoz(rutas, a.scene ?? null, cambios); } catch (e) { throw new ErrorUsuario(e.message); }
  }
  const r = resumenVoces(leerEdicion(rutas.raiz).guion);
  return JSON.stringify(a.scene ? { escena: a.scene, ...r.escenas[a.scene], proyecto: r.proyecto } : r, null, 1);
}

async function voiceGenerate(a) {
  const { guion } = leer(a);
  const raiz = carpeta(a);
  const escenas = a.scenes ?? guion.escenas.filter((e) => e.narracion && e.narracion.trim()).map((e) => e.id);
  if (!Array.isArray(escenas) || !escenas.length) throw new ErrorUsuario('No hay escenas con narración.');
  for (const id of escenas) if (!guion.escenas.some((e) => e.id === id)) throw new ErrorUsuario(`"${id}" no es una escena del guion.`);
  const falta = [...new Set(escenas.map((id) => motorDe(ajustesDeEscena(guion, id).voz)))].map(faltaPara).find(Boolean);
  if (falta) throw new ErrorUsuario(falta);
  const lineas = [];
  const r = await regenerarVoces(raiz, escenas, (p) => { if (p.estado !== 'generando') lineas.push(`${p.escena}: ${p.texto}`); });
  return `${r.hechas} de ${escenas.length} voces generadas${r.errores ? `, ${r.errores} con error` : ''}.\n${lineas.join('\n')}`;
}

// El render corre en otro proceso: puede tardar minutos y este servidor tiene
// que seguir respondiendo mientras tanto.
async function render(a) {
  const raiz = carpeta(a);
  if (a.name !== undefined && !NOMBRE_VALIDO.test(a.name)) throw new ErrorUsuario('"name" debe ser texto simple (letras, números, - y _).');
  const r = await lanzarRender(raiz, { borrador: a.draft !== false, nombre: a.name });
  if (!r.ok) throw new ErrorUsuario(r.texto);
  return r.texto;
}

// Un cuadro de un clip de plantilla, dibujado con el motor de exportación.
async function cuadroDePlantilla(ctx, a) {
  let m;
  try { m = calcularMontaje(ctx); } catch (e) { throw new ErrorUsuario(e.message); }
  const f = m.clips.find((x) => x.id === a.clip);
  if (!f) throw new ErrorUsuario(`No hay un clip "${a.clip}". Los clips son: ${m.clips.map((x) => x.id).join(', ')}`);
  if (!f.plantilla) throw new ErrorUsuario(`"${a.clip}" es un clip de una toma: usa scene y take_time.`);
  const t = a.clip_time ?? 0;
  if (t > f.total) throw new ErrorUsuario(`El segundo ${t} queda fuera: el clip dura ${f.total.toFixed(2)} s.`);
  let marca;
  try { marca = exigirMarca(ctx.rutas.raiz); } catch (e) { throw new ErrorUsuario(e.message); }
  let motor;
  try {
    motor = await abrirMotor();
    const [png] = await motor.cuadros({
      clip: { id: f.id, plantilla: f.plantilla, duracion: f.total, textos: f.clip.textos },
      marca: marca.marca, archivos: marca.archivos, ancho: ANCHO_CAPTURA, alto: Math.round(ANCHO_CAPTURA * 9 / 16),
      tiempos: [t], idioma: idiomaDe(ctx.guion),
    });
    return [
      { type: 'image', data: png.toString('base64'), mimeType: 'image/png' },
      { type: 'text', text: `plantilla ${f.plantilla} (${f.id}) en ${t} s de ${f.total.toFixed(2)} s` },
    ];
  } catch (e) {
    throw e instanceof ErrorUsuario ? e : new ErrorUsuario(e.message);
  } finally {
    if (motor) await motor.cerrar();
  }
}

async function frameCapture(a) {
  const ctx = (() => {
    try { return abrirProyecto(carpeta(a)); } catch (e) { throw e instanceof ErrorUsuario ? e : new ErrorUsuario(e.message); }
  })();
  if (a.clip !== undefined) return cuadroDePlantilla(ctx, a);
  let archivo;
  let t;
  let titulo;
  if (a.scene !== undefined) {
    if (!ctx.guion.escenas.some((e) => e.id === a.scene)) throw new ErrorUsuario(`"${a.scene}" no es una escena del guion.`);
    archivo = join(ctx.rutas.video, a.scene + '.mp4');
    if (!archivoDelProyecto(ctx.rutas.raiz, archivo)) throw new ErrorUsuario(`La escena ${a.scene} no tiene toma grabada.`);
    t = a.take_time ?? 0;
    titulo = `toma ${a.scene} en ${t} s`;
  } else {
    if (a.time === undefined) throw new ErrorUsuario('Pasa "time" (segundo del video armado), "scene" con "take_time" o "clip" con "clip_time".');
    const nombre = a.source === 'final' ? 'tutorial' : 'borrador';
    const estado = estadoRender(ctx.rutas, nombre, ctx.edicion.revision);
    if (!estado.existe) throw new ErrorUsuario(`No hay salida/${nombre}.mp4: corre render${nombre === 'borrador' ? '' : ' con draft=false'}.`);
    archivo = estado.ruta;
    if (!archivoDelProyecto(ctx.rutas.raiz, archivo)) throw new ErrorUsuario(`salida/${nombre}.mp4 no es un archivo común del proyecto.`);
    t = a.time;
    titulo = `${nombre}.mp4 en ${t} s` + (estado.al_dia ? '' : ` (OJO: armado con la revisión ${estado.revision}; la edición va en la ${ctx.edicion.revision})`);
  }
  const dur = ctx.medir(archivo).duracion;
  if (t > dur) throw new ErrorUsuario(`El segundo ${t} queda fuera: el video dura ${dur.toFixed(2)} s.`);
  const r = spawnSync(ctx.ff.bin, ['-hide_banner', '-loglevel', 'error', '-ss', String(Math.min(t, Math.max(0, dur - 0.05))), ...entradaMp4(archivo),
    '-frames:v', '1', '-vf', `scale=${ANCHO_CAPTURA}:-2`, '-f', 'image2pipe', '-c:v', 'png', '-'], { maxBuffer: 32 * 1024 * 1024 });
  if (r.status !== 0 || !r.stdout || !r.stdout.length) throw new ErrorUsuario('No se pudo sacar el cuadro: ' + String(r.stderr || '').trim().slice(-500));
  return [
    { type: 'image', data: r.stdout.toString('base64'), mimeType: 'image/png' },
    { type: 'text', text: titulo },
  ];
}

// --- Film de producto ----------------------------------------------------------------

const MAX_CUADROS_FILM = 6;

function filmCreate(a) {
  if (typeof a.project !== 'string' || !a.project.trim()) throw new ErrorUsuario('Falta "project": la carpeta del film.');
  const raiz = resolve(a.project);
  // La carpeta puede no existir todavía: se revisa la más cercana que sí existe.
  let existente = raiz;
  while (!existsSync(existente)) existente = resolve(existente, '..');
  exigirPermitida(existente);
  const rutas = rutasFilm(raiz);
  if (existsSync(rutas.film)) throw new ErrorUsuario(`${rutas.film} ya existe: edítalo o revísalo con film_check.`);
  mkdirSync(raiz, { recursive: true });
  exigirPermitida(raiz);
  writeFileSync(rutas.film, JSON.stringify(filmDeEjemplo(a.title || 'Mi producto'), null, 2) + '\n', { flag: 'wx' });
  return `OK ${rutas.film}\n` + tablaFilm(leerFilm(raiz).film) + '\nLa marca se cambia con brand_settings (marca.json en la misma carpeta).';
}

function filmCheck(a) {
  const raiz = carpetaFilm(a);
  try {
    const { film } = leerFilm(raiz);
    const marca = leerMarca(raiz);
    return tablaFilm(film) + (marca.errores.length ? '\nMarca con errores:\n  - ' + marca.errores.join('\n  - ') : `\nMarca: ${marca.existe ? 'marca.json' : 'por defecto (sin marca.json)'}`);
  } catch (e) { throw new ErrorUsuario(e.message); }
}

async function filmFrames(a) {
  const raiz = carpetaFilm(a);
  const tiempos = (a.times || []).filter((t) => typeof t === 'number' && Number.isFinite(t) && t >= 0).slice(0, MAX_CUADROS_FILM);
  if (!tiempos.length) throw new ErrorUsuario('Pasa "times": segundos del film.');
  try {
    const cuadros = await cuadrosFilm(raiz, tiempos, { ancho: ANCHO_CAPTURA });
    return cuadros.flatMap((c) => [
      { type: 'image', data: c.png.toString('base64'), mimeType: 'image/png' },
      { type: 'text', text: `${c.t} s · escena ${c.escena}` },
    ]);
  } catch (e) { throw e instanceof ErrorUsuario ? e : new ErrorUsuario(e.message); }
}

async function filmRender(a) {
  const raiz = carpetaFilm(a);
  const pasos = [];
  try {
    const r = await renderFilm(raiz, { borrador: a.draft !== false, avance: (t) => pasos.push(t) });
    return `OK ${r.mp4} · ${r.total.toFixed(2)} s · ${r.tamano} · ${r.fps} fps\n` + pasos.map((p) => '· ' + p).join('\n');
  } catch (e) { throw new ErrorUsuario(e.message); }
}

// --- Comerciales animados ---------------------------------------------------------------

function commercialCreate(a) {
  if (typeof a.project !== 'string' || !a.project.trim()) throw new ErrorUsuario('Falta "project": la carpeta del comercial.');
  if (a.film !== undefined && !NOMBRES_PELICULAS.includes(a.film)) throw new ErrorUsuario(`"film" debe ser ${NOMBRES_PELICULAS.join(' o ')}.`);
  const raiz = resolve(a.project);
  let existente = raiz;
  while (!existsSync(existente)) existente = resolve(existente, '..');
  exigirPermitida(existente);
  const rutas = rutasComercial(raiz);
  if (existsSync(rutas.comercial)) throw new ErrorUsuario(`${rutas.comercial} ya existe: edítalo o míralo con commercial_frames.`);
  mkdirSync(raiz, { recursive: true });
  exigirPermitida(raiz);
  const ejemplo = comercialDeEjemplo({ pelicula: a.film, evento: a.event || undefined, ciudad: a.city || undefined, idioma: a.language || 'es' });
  writeFileSync(rutas.comercial, JSON.stringify(ejemplo, null, 2) + '\n', { flag: 'wx' });
  try { leerComercial(raiz); } catch (e) { throw new ErrorUsuario(e.message); }
  return `OK ${rutas.comercial}\n${JSON.stringify(ejemplo, null, 1)}\nLa marca (nombre, colores, logo) se cambia con brand_settings.`;
}

async function commercialFrames(a) {
  const raiz = carpetaComercial(a);
  const tiempos = (a.times || []).filter((t) => typeof t === 'number' && Number.isFinite(t) && t >= 0 && t <= DURACION_COMERCIAL).slice(0, 6);
  if (!tiempos.length) throw new ErrorUsuario(`Pasa "times": segundos de 0 a ${DURACION_COMERCIAL}.`);
  try {
    const cuadros = await cuadrosComercial(raiz, tiempos, { ancho: 960 });
    return cuadros.flatMap((c) => [
      { type: 'image', data: c.jpg.toString('base64'), mimeType: 'image/jpeg' },
      { type: 'text', text: `${c.t} s` },
    ]);
  } catch (e) { throw new ErrorUsuario(e.message); }
}

async function commercialRender(a) {
  const raiz = carpetaComercial(a);
  try {
    const r = await renderComercial(raiz, { borrador: a.draft !== false, ancho: a.width, fps: a.fps });
    return `OK ${r.mp4} · ${r.cuadros} cuadros · ${r.ancho} px · ${r.fps} fps\nHTML: ${r.html}`;
  } catch (e) { throw new ErrorUsuario(e.message); }
}

// --- Música y efectos ----------------------------------------------------------------

async function audioProviders() {
  const estado = await estadoSonido();
  return estado.map((p) => `${p.disponible ? 'listo' : 'no disponible'} · ${p.proveedor} (${p.sirve_para.join(', ')}): ${p.detalle}`).join('\n')
    + '\nACE-Step en esta máquina: `node <extensión>/tutorial-studio/scripts/sonido.mjs preparar-acestep` y luego `iniciar-acestep`. Un servidor propio: ajustes de la extensión (dirección y clave de ACE-Step).';
}

async function generar(a, tipo) {
  const raiz = carpetaDeTrabajo(a);
  const pedido = tipo === 'musica'
    ? { tipo, proveedor: a.provider || 'acestep', nombre: a.name, descripcion: a.prompt, duracion: a.duration, bpm: a.bpm, tonalidad: a.key, compas: a.time_signature, letra: a.lyrics, semilla: a.seed, reemplazar: !!a.replace }
    : { tipo, proveedor: 'elevenlabs', nombre: a.name, descripcion: a.prompt, duracion: a.duration, influencia: a.prompt_influence, bucle: a.loop, reemplazar: !!a.replace };
  for (const k of Object.keys(pedido)) if (pedido[k] === undefined) delete pedido[k];
  const pasos = [];
  try {
    const r = await generarSonido(raiz, pedido, { avance: (t) => pasos.push(t) });
    return `OK ${r.relativo} (${r.proveedor}, ${Math.round(r.bytes / 1024)} KB)\n` + pasos.map((p) => '· ' + p).join('\n');
  } catch (e) {
    throw new ErrorUsuario(e instanceof ErrorSonido ? e.message : 'No se pudo generar el audio: ' + e.message);
  }
}

// El servidor de la página vive dentro de este proceso: se cierra con la sesión.
async function editorOpen(a) {
  const raiz = carpeta(a);
  let editor;
  try { editor = await abrirEditor(raiz); } catch (e) { throw new ErrorUsuario(e.message); }
  // Un enlace nuevo cada vez: vale una sola vez y por diez minutos.
  const url = editor.enlace();
  const abierto = a.open_browser !== false && abrirNavegador(url);
  return `Editor ${abierto ? 'abierto en el navegador' : 'listo'}: ${url}\nEl enlace sirve una sola vez y por diez minutos; para otra ventana, vuelve a llamar a editor_open. Se cierra al terminar la sesión.`;
}

const ACCIONES = {
  timeline_read: timelineRead,
  voice_words: voiceWords,
  clip_update: clipUpdate,
  clip_split: clipSplit,
  clip_move: clipMove,
  clip_add: clipAdd,
  clip_remove: clipRemove,
  voice_add: voiceAdd,
  voice_update: voiceUpdate,
  voice_split: voiceSplit,
  voice_remove: voiceRemove,
  replacements_set: replacementsSet,
  voice_settings: voiceSettings,
  voice_generate: voiceGenerate,
  render,
  template_list: templateList,
  template_add: templateAdd,
  template_update: templateUpdate,
  brand_settings: brandSettings,
  frame_capture: frameCapture,
  film_create: filmCreate,
  film_check: filmCheck,
  film_frames: filmFrames,
  film_render: filmRender,
  commercial_create: commercialCreate,
  commercial_frames: commercialFrames,
  commercial_render: commercialRender,
  audio_providers: audioProviders,
  music_generate: (a) => generar(a, 'musica'),
  sound_generate: (a) => generar(a, 'efecto'),
  editor_open: editorOpen,
};

// --- JSON-RPC 2.0 sobre stdio, un mensaje por línea (transporte stdio de MCP) ---

const enviar = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const responder = (id, result) => enviar({ jsonrpc: '2.0', id, result });
const fallar = (id, code, message) => enviar({ jsonrpc: '2.0', id, error: { code, message } });

async function atender(msg) {
  const { id, method, params = {} } = msg;
  if (id === undefined || id === null) return; // notificación

  switch (method) {
    case 'initialize':
      return responder(id, {
        protocolVersion: params.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'tutorial-studio-editor', version: VERSION },
      });
    case 'ping':
      return responder(id, {});
    case 'tools/list':
      return responder(id, { tools: HERRAMIENTAS });
    case 'tools/call': {
      const accion = ACCIONES[params.name];
      if (!accion) return fallar(id, -32602, 'Herramienta desconocida: ' + params.name);
      try {
        const args = params.arguments || {};
        validarArgs(HERRAMIENTAS.find((h) => h.name === params.name), args);
        const r = await accion(args);
        return responder(id, { content: Array.isArray(r) ? r : [{ type: 'text', text: r }] });
      } catch (e) {
        // El detalle va a stderr (el registro del servidor), no al modelo.
        if (!(e instanceof ErrorUsuario)) console.error('editor:', e);
        let texto = e instanceof ErrorUsuario ? e.message : 'Error inesperado: ' + (e && e.message ? e.message : String(e));
        // Fuera de Claude Code (p. ej. instalado como extensión) el agente no sabe
        // dónde quedó el plugin: se le da el comando completo.
        if (/preparar\.mjs/.test(texto)) texto += `\nPara preparar el equipo (descarga unos 150 MB una sola vez, pide permiso antes): node "${PREPARAR}"`;
        return responder(id, { content: [{ type: 'text', text: texto }], isError: true });
      }
    }
    default:
      return fallar(id, -32601, 'Método no soportado: ' + method);
  }
}

createInterface({ input: process.stdin }).on('line', (linea) => {
  if (!linea.trim()) return;
  let msg;
  try {
    msg = JSON.parse(linea);
  } catch {
    return fallar(null, -32700, 'JSON inválido');
  }
  atender(msg).catch((e) => console.error('editor:', e));
}).on('close', async () => {
  // Terminó la sesión: el servidor de la página no tiene que quedar corriendo.
  await cerrarEditores();
  process.exit(0);
});
