"use strict";
// El lector de Claupet: «/leer» lee en voz alta un archivo, un texto o lo copiado, con la voz de Claupet y sin sacar
// nada del equipo (no usa a Claude ni internet). Habla JSON-RPC con Claupet por stdin/stdout (Content-Length, como
// LSP); lo que va a stdout es del protocolo y los mensajes de diagnóstico van a stderr (el registro de la extensión).
const path = require("path");
const lector = require("./lector.js");

let buffer = Buffer.alloc(0);
let nextId = 1;
const pending = new Map();
let appLanguage = "es";
/** La lectura en curso: una nueva (o «/leer parar») la reemplaza y la de antes para al terminar su párrafo (o enseguida, con voice/stop). */
let reading = 0;
/** Si está leyendo algo ahora. */
let active = false;
/** Si esta versión de Claupet corta la voz al momento (voice/stop): si no, «parar» espera a que termine la parte. */
let canStop = false;

function send(message) {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }), "utf8");
  process.stdout.write(`Content-Length: ${body.length}\r\n\r\n`);
  process.stdout.write(body);
}

function call(method, params) {
  const id = nextId++;
  send({ id, method, params });
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}

const es = () => appLanguage === "es";

/** Lee los trozos de a uno; para si empezó otra lectura o si la voz falla. */
async function readAloud(token, parts, language) {
  for (const part of parts) {
    if (token !== reading) return;
    try {
      await call("voice/speak", { text: part, language });
    } catch (e) {
      console.error(`la voz falló: ${e.message || e}`);
      break;
    }
  }
  if (token === reading) active = false;
}

async function command(params) {
  appLanguage = params.language || appLanguage;
  const asked = lector.parse(params.text);
  if (asked.stop) {
    const was = active;
    reading++;
    active = false;
    if (!was) return { reply: es() ? "No estaba leyendo nada." : "I wasn't reading anything." };
    if (canStop) {
      try {
        await call("voice/stop", {});
        return { reply: es() ? "Listo: paré la lectura." : "Okay: I stopped reading." };
      } catch (e) {
        console.error(`voice/stop falló: ${e.message || e}`);
      }
    }
    return { reply: es() ? "Listo: paro al terminar esta parte." : "Okay: I'll stop after this part." };
  }
  let source;
  let raw;
  if (asked.file) {
    raw = lector.readFile(asked.file);
    source = `«${path.basename(asked.file)}»`;
  } else if (asked.text) {
    raw = asked.text;
    source = es() ? "su texto" : "your text";
  } else {
    raw = (await call("clipboard/read", {}))?.text || "";
    source = es() ? "lo copiado" : "your clipboard";
  }
  const { text, truncated } = lector.tidy(raw);
  const parts = lector.pieces(text);
  if (parts.length === 0) {
    return { reply: es() ? `No hay nada que leer en ${source}.` : `There's nothing to read in ${source}.` };
  }
  const token = ++reading;
  active = true;
  const language = asked.language || params.language || appLanguage;
  readAloud(token, parts, language);
  const minutes = lector.minutes(text);
  const more = truncated ? (es() ? " Es muy largo: leo las primeras 200 000 letras." : " It's very long: I'll read the first 200,000 characters.") : "";
  return {
    reply: es()
      ? `Leo ${source} en voz alta: ${parts.length === 1 ? "1 parte" : `${parts.length} partes`}, unos ${minutes} min. Para pararlo, /leer parar.${more}`
      : `Reading ${source} aloud: ${parts.length === 1 ? "1 part" : `${parts.length} parts`}, about ${minutes} min. To stop, /leer parar.${more}`,
  };
}

const handlers = {
  async initialize(params) {
    appLanguage = params.language || appLanguage;
    if (!(params.permissions || []).includes("voice")) console.error("sin el permiso «voice»: no podrá leer en voz alta");
    // Lo que sabe hacer esta versión de Claupet (capabilities); si no lo dice, una versión vieja: sin voice/stop.
    canStop = (params.capabilities?.methods || []).includes("voice/stop");
    return {};
  },
  async "skill/command"(params) {
    if (params.command !== "leer") throw new Error(`Comando desconocido: ${params.command}`);
    return await command(params);
  },
  async shutdown() {
    reading++;
    active = false;
    return null;
  },
};

async function dispatch(message) {
  if (message.method === undefined) {
    const p = pending.get(message.id);
    if (!p) return;
    pending.delete(message.id);
    if (message.error) p.reject(new Error(message.error.message));
    else p.resolve(message.result);
    return;
  }
  if (message.method === "exit") process.exit(0);
  if (message.id === undefined) return;
  const handler = handlers[message.method];
  if (!handler) return send({ id: message.id, error: { code: -32601, message: `Método desconocido: ${message.method}` } });
  try {
    send({ id: message.id, result: (await handler(message.params || {}, message.id)) ?? null });
  } catch (e) {
    send({ id: message.id, error: { code: -32603, message: String(e.message || e) } });
  }
}

process.stdin.on("data", (data) => {
  buffer = Buffer.concat([buffer, data]);
  for (;;) {
    const end = buffer.indexOf("\r\n\r\n");
    if (end < 0) return;
    const match = /Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, end).toString("ascii"));
    if (!match) process.exit(2);
    const length = Number(match[1]);
    if (buffer.length < end + 4 + length) return;
    const body = buffer.subarray(end + 4, end + 4 + length).toString("utf8");
    buffer = buffer.subarray(end + 4 + length);
    dispatch(JSON.parse(body));
  }
});
process.stdin.on("end", () => process.exit(0));
