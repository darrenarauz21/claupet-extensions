"use strict";
// Corre un programa con valores de la bóveda en su entorno. Los campos file y json van como archivo temporal (la
// variable lleva su ruta), que solo puede leer el usuario y se borra al terminar. En los argumentos, {{NOMBRE}} pone la
// ruta de uno de esos archivos; un valor no va nunca en los argumentos, que otros programas del equipo pueden ver.
const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const TIMEOUT = { default: 120, max: 600 }; // segundos
// Lo que se guarda de cada salida: el final, que es donde suelen estar los errores.
const MAX_OUTPUT = 128 * 1024;
const AS_FILE = ["file", "json"];
const PLACEHOLDER = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g;

class RunError extends Error {}

/** Guarda la salida hasta MAX_OUTPUT bytes, quedándose con lo último. */
function collector() {
  let chunks = [];
  let size = 0;
  let cut = false;
  return {
    add(chunk) {
      chunks.push(chunk);
      size += chunk.length;
      while (size > MAX_OUTPUT && chunks.length > 1) {
        size -= chunks.shift().length;
        cut = true;
      }
    },
    text() {
      const all = Buffer.concat(chunks);
      return { text: all.subarray(Math.max(0, all.length - MAX_OUTPUT)).toString("utf8"), cut: cut || all.length > MAX_OUTPUT };
    },
  };
}

/** Escribe los campos que van como archivo en una carpeta temporal propia; devuelve su ruta por variable y cómo borrarlos. */
function materialize(variables) {
  const files = Object.entries(variables).filter(([, f]) => AS_FILE.includes(f.type));
  if (!files.length) return { env: {}, cleanup: () => {} };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "claupet-boveda-"));
  fs.chmodSync(dir, 0o700);
  const env = {};
  for (const [name, f] of files) {
    const file = path.join(dir, `${name}-${crypto.randomBytes(4).toString("hex")}`);
    fs.writeFileSync(file, f.type === "file" ? Buffer.from(f.value, "base64") : f.value, { mode: 0o600 });
    env[name] = file;
  }
  return { env, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

/** Que el pedido se pueda correr. De `variables` solo mira los tipos. */
function check({ command, args = [], shell = false, variables }) {
  if (typeof command !== "string" || !command.trim()) throw new RunError("command is required.");
  if (!Array.isArray(args) || args.some((a) => typeof a !== "string")) throw new RunError("args must be a list of texts.");
  if (shell && args.length) throw new RunError("With shell, put the whole line in command and leave args out.");
  for (const a of args) {
    for (const [, name] of a.matchAll(PLACEHOLDER)) {
      if (!Object.hasOwn(variables, name) || !AS_FILE.includes(variables[name].type)) throw new RunError(`{{${name}}} in args only works for file and json fields: read the others from the environment.`);
    }
  }
}

/**
 * Corre `command` con `args` (sin consola de por medio; con `shell`, `command` es una línea para la consola del
 * sistema) en `cwd`, con `variables` ({NOMBRE: {type, value}}) en el entorno.
 */
async function run({ command, args = [], shell = false, cwd, variables, timeout }) {
  check({ command, args, shell, variables });
  const seconds = Number.isInteger(timeout) ? Math.min(TIMEOUT.max, Math.max(1, timeout)) : TIMEOUT.default;
  const { env: paths, cleanup } = materialize(variables);
  const env = { ...process.env, ...paths };
  const finalArgs = args.map((a) => a.replace(PLACEHOLDER, (all, name) => paths[name]));
  for (const [name, f] of Object.entries(variables)) if (!AS_FILE.includes(f.type)) env[name] = f.value;
  return new Promise((resolve, reject) => {
    const out = collector();
    const err = collector();
    let timedOut = false;
    let child;
    try {
      child = spawn(command, finalArgs, { cwd, env, shell, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    } catch (e) {
      cleanup();
      // El mensaje puede traer el valor de una variable que no sirve.
      return reject(new RunError(`Cannot run ${command}: ${e.code ?? "it could not start"}`));
    }
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, seconds * 1000);
    child.stdout.on("data", out.add);
    child.stderr.on("data", err.add);
    child.on("error", (e) => {
      clearTimeout(timer);
      cleanup();
      reject(new RunError(e.code === "ENOENT" ? `${command} was not found.` : `Cannot run ${command}: ${e.message}`));
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      cleanup();
      const stdout = out.text();
      const stderr = err.text();
      resolve({ code, signal, timedOut, stdout: stdout.text, stderr: stderr.text, truncated: stdout.cut || stderr.cut });
    });
  });
}

module.exports = { RunError, check, run };
