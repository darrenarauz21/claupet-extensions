"use strict";
// El canal local entre el broker y el servidor MCP de cada sesión: una tubería con nombre en Windows y un socket de
// Unix en los demás. Un mensaje JSON por línea. Cada conexión se presenta con el token que el broker deja en sus datos:
// un programa del equipo que no puede leer esa carpeta no puede hablarle.
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const TOKEN_FILE = "broker.token";
const SOCKET_FILE = "broker.sock";
// Los sockets de Unix no aceptan rutas largas (104 bytes en macOS).
const UNIX_PATH_MAX = 100;
// Una línea más larga que esto corta la conexión: ningún pedido de la bóveda la necesita.
const MAX_LINE = 4 * 1024 * 1024;

const idOf = (folder) => crypto.createHash("sha256").update(path.resolve(folder).toLowerCase()).digest("hex").slice(0, 16);

/** Dónde escucha el broker de la carpeta de datos `folder`. */
function endpoint(folder, platform = process.platform) {
  if (platform === "win32") return `\\\\.\\pipe\\claupet-boveda-${idOf(folder)}`;
  const socket = path.join(folder, SOCKET_FILE);
  return Buffer.byteLength(socket) < UNIX_PATH_MAX ? socket : path.join(os.tmpdir(), `claupet-boveda-${idOf(folder)}.sock`);
}

/** Un token nuevo para esta vez que corre el broker, que solo puede leer el usuario. */
function writeToken(folder) {
  const token = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(path.join(folder, TOKEN_FILE), token, { mode: 0o600 });
  return token;
}

const readToken = (folder) => fs.readFileSync(path.join(folder, TOKEN_FILE), "utf8").trim();

function sameToken(given, token) {
  const a = Buffer.from(String(given ?? ""));
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Llama a `onMessage` con cada mensaje que llega por `socket`. Un mensaje roto o enorme corta la conexión. */
function receive(socket, onMessage) {
  let buffer = "";
  socket.setEncoding("utf8");
  socket.on("data", (chunk) => {
    buffer += chunk;
    if (buffer.length > MAX_LINE) return socket.destroy();
    let end;
    while ((end = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, end);
      buffer = buffer.slice(end + 1);
      if (!line.trim()) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        return socket.destroy();
      }
      if (message === null || typeof message !== "object") return socket.destroy();
      onMessage(message);
    }
  });
}

const send = (socket, message) => socket.write(JSON.stringify(message) + "\n");

module.exports = { endpoint, writeToken, readToken, sameToken, receive, send };
