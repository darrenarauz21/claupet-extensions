"use strict";
// Abre un sitio en el navegador de la persona. Solo direcciones http y https: nada de lo guardado puede abrir un programa.
const { spawn } = require("child_process");

/** La dirección que se abriría para lo que dice el campo Sitio («banco.example.com»), o null si no es una. */
function address(site) {
  const text = String(site ?? "").trim();
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
    return ["http:", "https:"].includes(url.protocol) && url.hostname ? url.href : null;
  } catch {
    return null;
  }
}

const OPENERS = { win32: ["rundll32.exe", "url.dll,FileProtocolHandler"], darwin: ["open"] };

function open(url) {
  const [program, ...args] = OPENERS[process.platform] ?? ["xdg-open"];
  spawn(program, [...args, url], { detached: true, stdio: "ignore" }).on("error", (e) => console.error(`open: ${e.message}`)).unref();
}

module.exports = { address, open };
