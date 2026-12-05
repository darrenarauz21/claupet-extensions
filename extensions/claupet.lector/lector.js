"use strict";
// Lo que el lector sabe hacer sin Claupet (para probarlo con node --test): entender el pedido, sacar el texto de un
// archivo (texto, Markdown, HTML, CSV, JSON o Word) y partirlo en trozos cortos para leerlos de a uno.
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");

/** Los 31 idiomas de la voz de Claupet (Supertonic 3). */
const LANGUAGES = ["en", "ko", "ja", "ar", "bg", "cs", "da", "de", "el", "es", "et", "fi", "fr", "hi", "hr", "hu",
  "id", "it", "lt", "lv", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "tr", "uk", "vi"];

/** Lo que se lee como texto, sin más. */
const PLAIN = new Set([".txt", ".text", ".log", ".csv", ".tsv", ".json", ".xml", ".ini", ".yaml", ".yml"]);
const MARKDOWN = new Set([".md", ".markdown", ".mdown"]);
const HTML = new Set([".html", ".htm", ".xhtml"]);
const WORD = new Set([".docx"]);

/** Hasta cuánto se lee de un archivo (unas 4 horas de voz): lo de más se avisa y no se lee. */
const MAX_CHARS = 200_000;
const MAX_FILE = 20 * 1024 * 1024;
/** Lo que se le pasa a la voz de una vez: un párrafo, para que «/leer parar» no tarde. */
const PIECE = 600;
/** Caracteres que se leen por minuto, para avisar cuánto va a tardar. */
const PER_MINUTE = 850;

/**
 * Lo que se pidió: parar, leer lo copiado, un archivo o un texto; con [xx] delante, en ese idioma.
 * Devuelve { stop } o { language, file, text } (file: la ruta, si es un archivo que existe).
 */
function parse(input) {
  let text = (input || "").trim();
  if (/^(parar|para|detener|stop|basta)$/i.test(text)) return { stop: true };
  let language = null;
  const tag = /^\[([a-z]{2}(?:[-_][a-z]{2,4})?)\]\s*/i.exec(text);
  if (tag) {
    language = tag[1].toLowerCase().split(/[-_]/)[0];
    if (!LANGUAGES.includes(language)) {
      throw new Error(`La voz de Claupet no habla «${tag[1]}». Habla: ${LANGUAGES.join(", ")}.`);
    }
    text = text.slice(tag[0].length).trim();
  }
  const candidate = unquote(text);
  if (candidate && looksLikePath(candidate)) {
    const file = expand(candidate);
    if (fs.existsSync(file) && fs.statSync(file).isFile()) return { language, file, text: "" };
  }
  return { language, file: null, text };
}

function unquote(text) {
  const t = text.trim();
  return (t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")) ? t.slice(1, -1).trim() : t;
}

/** Una ruta de una sola línea: con unidad o raíz (C:\, /, ~) y sin saltos. */
function looksLikePath(text) {
  return !/[\r\n]/.test(text) && /^(~[\\/]|[a-zA-Z]:[\\/]|\\\\|\/)/.test(text) && text.length < 1024;
}

function expand(file) {
  return file.startsWith("~") ? path.join(os.homedir(), file.slice(1)) : file;
}

/** El texto de un archivo, listo para leer en voz alta; error si no sabe leerlo. */
function readFile(file) {
  const ext = path.extname(file).toLowerCase();
  const size = fs.statSync(file).size;
  if (size > MAX_FILE) throw new Error(`«${path.basename(file)}» pesa más de 20 MB: es demasiado para leerlo en voz alta.`);
  if (WORD.has(ext)) return fromWord(fs.readFileSync(file));
  if (ext === ".pdf") throw new Error("Los PDF todavía no: abra el PDF, copie el texto y escriba /leer.");
  const raw = text(fs.readFileSync(file));
  if (MARKDOWN.has(ext)) return fromMarkdown(raw);
  if (HTML.has(ext)) return fromHtml(raw);
  if (PLAIN.has(ext) || ext === "") return raw;
  throw new Error(`No sé leer archivos «${ext}». Sé leer texto, Markdown, HTML, CSV, JSON y Word (.docx).`);
}

/** UTF-8 (sin la marca del principio); si no es UTF-8 válido, Windows-1252, que es lo más común en archivos viejos. */
function text(bytes) {
  const utf8 = bytes.toString("utf8").replace(/^\uFEFF/, "");
  return utf8.includes("\uFFFD") ? new TextDecoder("windows-1252").decode(bytes) : utf8;
}

/** Markdown sin sus marcas: los bloques de código no se leen (letra por letra no se entienden). */
function fromMarkdown(md) {
  return md
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[ \t]*$/gm, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>\n]+>/g, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^\s*([-*+]|\d+[.)])\s+/gm, "")
    .replace(/^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/gm, "")
    .replace(/\|/g, " ")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(\*|_)(.+?)\1/g, "$2")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*([-*_]\s*){3,}$/gm, "");
}

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", aacute: "á", eacute: "é", iacute: "í",
  oacute: "ó", uacute: "ú", ntilde: "ñ", Aacute: "Á", Eacute: "É", Iacute: "Í", Oacute: "Ó", Uacute: "Ú", Ntilde: "Ñ",
  uuml: "ü", Uuml: "Ü", iexcl: "¡", iquest: "¿", laquo: "«", raquo: "»", hellip: "…", mdash: "—", ndash: "–",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©", deg: "°", euro: "€" };

function decode(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code) => {
    if (code[0] === "#") {
      const n = code[1].toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : all;
    }
    return ENTITIES[code] ?? all;
  });
}

/** HTML sin etiquetas, guiones ni estilos: cada bloque (párrafo, título, fila…) en su línea. */
function fromHtml(html) {
  const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  return decode(body
    .replace(/<(script|style|noscript|template|svg)[\s\S]*?<\/\1>/gi, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote|section|article|header|footer|pre|table|ul|ol)>/gi, "\n\n")
    .replace(/<\/(td|th)>/gi, " ")
    .replace(/<[^>]+>/g, ""))
    .replace(/[ \t]+\n/g, "\n");
}

/** El texto de un .docx: un zip con word/document.xml; cada párrafo de Word en su línea. */
function fromWord(bytes) {
  const xml = unzipEntry(bytes, "word/document.xml");
  if (xml === null) throw new Error("No es un documento de Word válido (le falta word/document.xml).");
  return decode(xml.toString("utf8")
    .replace(/<w:tab\/>/g, " ")
    .replace(/<w:br[^>]*\/>/g, "\n")
    .replace(/<\/w:p>/g, "\n\n")
    .replace(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g, "\u0000$1\u0001")
    .replace(/<[^>]+>/g, "")
    .replace(/\u0000|\u0001/g, ""));
}

/** Un archivo de un zip (guardado o comprimido con deflate), sin dependencias; null si no está. */
function unzipEntry(bytes, name) {
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) return null;
  const count = bytes.readUInt16LE(end + 10);
  let at = bytes.readUInt32LE(end + 16);
  for (let n = 0; n < count && at + 46 <= bytes.length; n++) {
    if (bytes.readUInt32LE(at) !== 0x02014b50) return null;
    const method = bytes.readUInt16LE(at + 10);
    const compressed = bytes.readUInt32LE(at + 20);
    const nameLength = bytes.readUInt16LE(at + 28);
    const extra = bytes.readUInt16LE(at + 30);
    const comment = bytes.readUInt16LE(at + 32);
    const local = bytes.readUInt32LE(at + 42);
    const entry = bytes.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    if (entry === name) {
      if (bytes.readUInt32LE(local) !== 0x04034b50) return null;
      const start = local + 30 + bytes.readUInt16LE(local + 26) + bytes.readUInt16LE(local + 28);
      const data = bytes.subarray(start, start + compressed);
      if (method === 0) return Buffer.from(data);
      if (method === 8) return zlib.inflateRawSync(data);
      return null;
    }
    at += 46 + nameLength + extra + comment;
  }
  return null;
}

/** Sin espacios de más ni líneas vacías repetidas; lo que pase de MAX_CHARS queda afuera (truncated). */
function tidy(raw) {
  let clean = raw.replace(/\r\n?/g, "\n").replace(/[ \t\u00A0]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  const truncated = clean.length > MAX_CHARS;
  if (truncated) clean = clean.slice(0, MAX_CHARS);
  return { text: clean, truncated };
}

/**
 * Los trozos que se leen de a uno: un párrafo, o sus frases juntas hasta PIECE caracteres. Una línea suelta (un título)
 * termina en punto para que la voz haga la pausa.
 */
function pieces(text, max = PIECE) {
  const out = [];
  for (const block of text.split(/\n{2,}/)) {
    const paragraph = block.split("\n").map((line) => line.trim()).filter(Boolean)
      .map((line) => (/[.!?;:…»”)\]]$/.test(line) ? line : line + ".")).join(" ");
    if (!paragraph) continue;
    if (paragraph.length <= max) { out.push(paragraph); continue; }
    let current = "";
    for (const sentence of paragraph.split(/(?<=[.!?…])\s+/)) {
      for (const part of sentence.length > max ? sentence.match(new RegExp(`.{1,${max}}(\\s|$)`, "g")) ?? [sentence] : [sentence]) {
        if (current && current.length + 1 + part.length > max) { out.push(current.trim()); current = ""; }
        current += (current ? " " : "") + part.trim();
      }
    }
    if (current.trim()) out.push(current.trim());
  }
  return out;
}

/** Cuántos minutos va a tardar en leerlo (al menos 1). */
function minutes(text) {
  return Math.max(1, Math.round(text.length / PER_MINUTE));
}

module.exports = { LANGUAGES, PIECE, MAX_CHARS, parse, readFile, fromMarkdown, fromHtml, fromWord, unzipEntry, tidy, pieces, minutes, text };
