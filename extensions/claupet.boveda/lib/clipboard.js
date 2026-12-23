"use strict";
// Copia un texto sin que pase por la página. Uno secreto queda fuera del historial de Windows (Win+V) y del portapapeles
// en la nube, y se borra a los segundos pedidos si todavía es lo que está copiado. El programa que copia sigue vivo hasta
// entonces: si la extensión se cierra antes, se queda sin entrada y borra enseguida.
const { spawn, spawnSync } = require("child_process");

const TIMEOUT_MS = 15000;
// Los formatos con los que un programa le pide a Windows no guardar lo copiado.
const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Windows.Forms",
  "$text = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine()))",
  "$secret = [Console]::In.ReadLine() -eq 'secret'",
  "$data = New-Object Windows.Forms.DataObject",
  "$data.SetText($text)",
  "if ($secret) { foreach ($name in 'CanIncludeInClipboardHistory', 'CanUploadToCloudClipboard', 'ExcludeClipboardContentFromMonitorProcessing') { $data.SetData($name, (New-Object IO.MemoryStream(,[byte[]](0,0,0,0)))) } }",
  "[Windows.Forms.Clipboard]::SetDataObject($data, $true, 5, 100)",
  "[Console]::Out.WriteLine('ok')",
  "if ($secret) { if ([Console]::In.ReadLine() -ne 'keep' -and [Windows.Forms.Clipboard]::GetText() -ceq $text) { [Windows.Forms.Clipboard]::Clear() } }",
].join("; ");
// En los demás sistemas, cómo se escribe y cómo se lee.
const UNIX = {
  darwin: { write: ["pbcopy"], read: ["pbpaste"] },
  linux: process.env.WAYLAND_DISPLAY ? { write: ["wl-copy"], read: ["wl-paste", "-n"] }
    : { write: ["xclip", "-selection", "clipboard"], read: ["xclip", "-selection", "clipboard", "-o"] },
};

/** Copia y devuelve cómo terminar: `clear` borra si lo copiado sigue ahí; `release` lo deja como esté. */
function windows(text, secret) {
  return new Promise((resolve, reject) => {
    // Por medio de cmd: Windows termina junto con la extensión al que ella abre, pero no al que abre ese. Así, aunque se
    // cierre de golpe, el que copió se queda sin entrada y borra. El script no lleva comillas dobles.
    const child = spawn("cmd.exe", ["/d", "/s", "/c", `"powershell.exe -NoProfile -NonInteractive -STA -Command "${SCRIPT}""`],
      { windowsHide: true, windowsVerbatimArguments: true });
    const timer = setTimeout(() => child.kill(), TIMEOUT_MS);
    let problem = "";
    child.stderr.on("data", (chunk) => { problem += chunk; });
    child.stdin.on("error", () => {}); // se cerró antes de leer: lo cuenta `exit`
    child.once("error", reject);
    child.once("exit", () => {
      clearTimeout(timer);
      reject(new Error(problem.trim().split(/\r?\n/)[0] || "The clipboard is busy."));
    });
    child.stdout.once("data", () => {
      clearTimeout(timer);
      const gone = new Promise((done) => child.once("exit", done));
      const finish = (order) => async () => {
        child.stdin.end(`${order}\n`);
        await gone;
      };
      resolve({ clear: finish("clear"), release: finish("keep") });
    });
    child.stdin.write(`${Buffer.from(text, "utf8").toString("base64")}\n${secret ? "secret" : "plain"}\n`);
  });
}

async function unix(text, secret, platform) {
  const { write, read } = UNIX[platform] ?? UNIX.linux;
  const put = (input) => {
    const r = spawnSync(write[0], write.slice(1), { input, stdio: ["pipe", "ignore", "ignore"], timeout: TIMEOUT_MS });
    if (r.error) throw r.error;
  };
  put(text);
  return {
    clear: async () => {
      if (secret && spawnSync(read[0], read.slice(1), { encoding: "utf8", timeout: TIMEOUT_MS }).stdout === text) put("");
    },
    release: async () => {},
  };
}

/** Lo que falla sin nadie esperando: se anota y el broker sigue. */
const quiet = (e) => console.error(`clipboard: ${e.message}`);

class Clipboard {
  constructor(copy = (text, secret) => (process.platform === "win32" ? windows(text, secret) : unix(text, secret, process.platform))) {
    this.put = copy;
    this.pending = null;
    this.last = Promise.resolve();
  }

  /** Copia `text`; con `seconds`, es secreto y se borra al pasar. Una copia a la vez: gana la última que se pidió. */
  copy(text, seconds = 0) {
    const mine = this.last.then(() => this.replace(text, seconds));
    this.last = mine.catch(() => {});
    return mine;
  }

  async replace(text, seconds) {
    const mine = { ...(await this.put(text, seconds > 0)), timer: null };
    // Lo de antes ya se reemplazó: su programa termina sin borrar, que lo nuevo puede ser el mismo texto.
    const before = this.pending;
    this.pending = seconds ? mine : null;
    clearTimeout(before?.timer);
    before?.release().catch(quiet);
    if (seconds) mine.timer = setTimeout(() => this.wipe(mine).catch(quiet), seconds * 1000);
    else mine.release().catch(quiet);
  }

  /** Borra ya lo secreto que se copió, si sigue ahí. */
  async wipe(which = this.pending) {
    if (!which || which !== this.pending) return;
    this.pending = null;
    clearTimeout(which.timer);
    await which.clear();
  }
}

module.exports = { Clipboard };
