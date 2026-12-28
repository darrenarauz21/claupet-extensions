"use strict";
// Windows Hello: huella, cara o PIN de Windows. No es un simple «sí»: Windows guarda una clave que solo usa después de
// reconocer a la persona, y firma con ella un texto fijo. Esa firma, que siempre es la misma, abre la copia de la llave
// maestra que hizo lock.js. Sin la persona no hay firma, y sin la firma no hay llave.
const { spawn } = require("child_process");

const TIMEOUT_MS = 3 * 60 * 1000;

/** Windows Hello no pudo; `cancelled`: la persona lo cerró. */
class HelloError extends Error {
  constructor(status) {
    super(`Windows Hello: ${status}.`);
    this.cancelled = ["UserCanceled", "UserPrefersPassword"].includes(status);
  }
}

// Lee por stdin la orden, el nombre de la clave y lo que hay que firmar. Contesta «ok», con la firma si la hay, o el
// estado que dio Windows. La ventana de Hello puede salir detrás de Claupet: mientras espera, la trae al frente.
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$order = [Console]::In.ReadLine(); $name = [Console]::In.ReadLine(); $text = [Console]::In.ReadLine()
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Security.Credentials.KeyCredentialManager, Windows.Security.Credentials, ContentType = WindowsRuntime]
[void][Windows.Security.Cryptography.CryptographicBuffer, Windows.Security.Cryptography, ContentType = WindowsRuntime]
$methods = [WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 }
$typed = $methods | Where-Object { $_.IsGenericMethod -and $_.GetParameters()[0].ParameterType.Name -eq ('IAsyncOperation' + [char]96 + '1') } | Select-Object -First 1
$plain = $methods | Where-Object { -not $_.IsGenericMethod } | Select-Object -First 1
function Wait-Operation($operation, $type) {
  $task = if ($type) { $typed.MakeGenericMethod($type).Invoke($null, @($operation)) } else { $plain.Invoke($null, @($operation)) }
  while (-not $task.Wait(200)) { if ($script:front) { [ClaupetFront]::Bring() } }
  if ($type) { $task.Result }
}
function Stop-With($answer) { [Console]::Out.WriteLine($answer); exit 0 }
$manager = [Windows.Security.Credentials.KeyCredentialManager]
$result = [Windows.Security.Credentials.KeyCredentialRetrievalResult]
$script:front = $false
if ($order -eq 'available') { if (Wait-Operation ($manager::IsSupportedAsync()) ([bool])) { Stop-With 'ok' } else { Stop-With 'NotSupported' } }
if ($order -eq 'remove') { Wait-Operation ($manager::DeleteAsync($name)) $null; Stop-With 'ok' }
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class ClaupetFront {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string type, string title);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, IntPtr process);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  static IntPtr brought = IntPtr.Zero;
  public static void Bring() {
    IntPtr window = FindWindow("Credential Dialog Xaml Host", null);
    if (window == IntPtr.Zero || window == brought) return;
    brought = window;
    IntPtr front = GetForegroundWindow();
    if (front == window) return;
    uint mine = GetCurrentThreadId(), theirs = GetWindowThreadProcessId(front, IntPtr.Zero);
    bool joined = theirs != 0 && theirs != mine && AttachThreadInput(mine, theirs, true);
    SetForegroundWindow(window);
    if (joined) AttachThreadInput(mine, theirs, false);
  }
}
'@
$script:front = $true
$operation = if ($order -eq 'create') { $manager::RequestCreateAsync($name, [Windows.Security.Credentials.KeyCredentialCreationOption]::ReplaceExisting) } else { $manager::OpenAsync($name) }
$found = Wait-Operation $operation $result
if ($found.Status -ne 'Success') { Stop-With $found.Status }
$buffer = [Windows.Security.Cryptography.CryptographicBuffer]
$signed = Wait-Operation ($found.Credential.RequestSignAsync($buffer::DecodeFromBase64String($text))) ([Windows.Security.Credentials.KeyCredentialOperationResult])
if ($signed.Status -ne 'Success') { Stop-With $signed.Status }
Stop-With ('ok ' + $buffer::EncodeToBase64String($signed.Result))
`;

/** Corre el script y devuelve lo que contestó. */
function powershell(order, name = "", text = "") {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(SCRIPT, "utf16le").toString("base64");
    const child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded], { windowsHide: true, timeout: TIMEOUT_MS });
    let out = "";
    let problem = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.stderr.on("data", (chunk) => { problem += chunk; });
    child.stdin.on("error", () => {}); // se cerró antes de leer: lo cuenta `close`
    child.once("error", reject);
    child.once("close", () => {
      const answer = out.trim();
      if (!answer) console.error(`hello: ${problem.slice(0, 500)}`);
      if (/^ok\b/.test(answer)) resolve(answer.slice(3));
      else reject(new HelloError(answer || "no answer"));
    });
    child.stdin.end(`${order}\n${name}\n${text}\n`);
  });
}

class Hello {
  constructor(run = powershell, platform = process.platform) {
    this.run = run;
    this.windows = platform === "win32";
    this.ready = false;
  }

  /** Mira si este equipo lo tiene. `ready` queda dicho para quien no puede esperar. */
  async check() {
    if (!this.windows) return;
    try {
      await this.run("available");
      this.ready = true;
    } catch (e) {
      if (!(e instanceof HelloError)) throw e;
      this.ready = false;
    }
  }

  /** Crea la clave `name` y firma `text` (base64) con ella; `sign` firma con la que ya hay. */
  async create(name, text) { return Buffer.from(await this.run("create", name, text), "base64"); }

  async sign(name, text) { return Buffer.from(await this.run("sign", name, text), "base64"); }

  remove(name) { return this.run("remove", name); }
}

module.exports = { Hello, HelloError };
