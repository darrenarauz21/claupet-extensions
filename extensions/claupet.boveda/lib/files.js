"use strict";
// La carpeta de descargas de la persona y cómo enseñarle un archivo en ella.
const { spawn, spawnSync } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");

const TIMEOUT_MS = 10000;
// Descargas se puede haber movido a otro disco: lo dice el sistema. En base64, por los acentos.
const WINDOWS = "[Console]::Out.Write([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes((New-Object -ComObject Shell.Application).NameSpace('shell:Downloads').Self.Path)))";

function known() {
  const ask = (program, args) => spawnSync(program, args, { encoding: "utf8", timeout: TIMEOUT_MS, windowsHide: true }).stdout ?? "";
  if (process.platform === "win32") return Buffer.from(ask("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS]), "base64").toString("utf8");
  return process.platform === "linux" ? ask("xdg-user-dir", ["DOWNLOAD"]).trim() : "";
}

/** Descargas, o la carpeta de la persona si no hay. */
function downloads() {
  const found = [known(), path.join(os.homedir(), "Downloads")].find((folder) => folder && fs.existsSync(folder));
  return found ?? os.homedir();
}

/** Abre la carpeta de un archivo; en Windows y macOS, con él marcado. */
function show(file) {
  const [program, args, options] = process.platform === "win32" ? ["explorer.exe", [`/select,"${file}"`], { windowsVerbatimArguments: true }]
    : process.platform === "darwin" ? ["open", ["-R", file], {}] : ["xdg-open", [path.dirname(file)], {}];
  spawn(program, args, { detached: true, stdio: "ignore", ...options }).on("error", (e) => console.error(`show: ${e.message}`)).unref();
}

module.exports = { downloads, show };
