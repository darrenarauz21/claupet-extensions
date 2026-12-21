"use strict";
// Protege la llave de la bóveda con lo que trae cada sistema: DPAPI en Windows, el Llavero en macOS y el Secret
// Service (libsecret, `secret-tool`) en Linux. La llave nunca va en los argumentos de un programa, que otros procesos
// pueden ver: va por stdin.
const { spawnSync } = require("child_process");
const crypto = require("crypto");

const SERVICE = "claupet.boveda";
const LABEL = "Claupet Bóveda";
// El Llavero y el Secret Service pueden pedirle permiso a la persona: se le da tiempo para contestar.
const TIMEOUT_MS = 60000;

/** El sistema no pudo guardar o devolver la llave. */
class KeystoreError extends Error {}

/** Corre un programa con `input` por stdin y devuelve su stdout. */
function run(program, args, input) {
  const r = spawnSync(program, args, { input, encoding: "utf8", timeout: TIMEOUT_MS, windowsHide: true });
  if (r.error) throw new KeystoreError(r.error.code === "ENOENT" ? `${program} is not installed.` : r.error.message);
  if (r.status !== 0) {
    const last = (r.stderr || "").trim().split(/\r?\n/).pop();
    throw new KeystoreError(`${program} failed: ${last || `exit code ${r.status}`}`);
  }
  return r.stdout;
}

// DPAPI del usuario de Windows, con el nombre de la extensión como entropía: otra app del mismo usuario que llame a
// DPAPI sin ella no lo abre.
const DPAPI = (verb) => [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName System.Security",
  "$data = [Convert]::FromBase64String([Console]::In.ReadToEnd().Trim())",
  `$extra = [Text.Encoding]::UTF8.GetBytes('${SERVICE}')`,
  `$out = [Security.Cryptography.ProtectedData]::${verb}($data, $extra, 'CurrentUser')`,
  "[Console]::Out.Write([Convert]::ToBase64String($out))",
].join("; ");
const powershell = (exec, verb, input) =>
  exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", DPAPI(verb)], input).trim();

const dpapi = (exec) => ({
  kind: "dpapi",
  protect: (key) => ({ kind: "dpapi", blob: powershell(exec, "Protect", key.toString("base64")) }),
  unprotect: (d) => Buffer.from(powershell(exec, "Unprotect", d.blob), "base64"),
});

// En el Llavero y el Secret Service la llave queda guardada en el sistema; la bóveda solo anota bajo qué cuenta.
const newAccount = () => crypto.randomBytes(8).toString("hex");

const keychain = (exec) => ({
  kind: "keychain",
  protect(key) {
    const account = newAccount();
    // `security -i` lee las órdenes por stdin: así la llave no queda en la lista de procesos.
    exec("security", ["-i"], `add-generic-password -U -a ${account} -s ${SERVICE} -l "${LABEL}" -w ${key.toString("hex")}\n`);
    return { kind: "keychain", account };
  },
  unprotect: (d) => Buffer.from(exec("security", ["find-generic-password", "-a", d.account, "-s", SERVICE, "-w"]).trim(), "hex"),
});

const secretService = (exec) => ({
  kind: "secret-service",
  protect(key) {
    const account = newAccount();
    exec("secret-tool", ["store", "--label", LABEL, "service", SERVICE, "account", account], key.toString("hex"));
    return { kind: "secret-service", account };
  },
  unprotect: (d) => Buffer.from(exec("secret-tool", ["lookup", "service", SERVICE, "account", d.account]).trim(), "hex"),
});

/** El de este sistema. `exec` corre los programas; las pruebas pasan uno propio. */
function forPlatform(platform = process.platform, exec = run) {
  const store = platform === "win32" ? dpapi(exec) : platform === "darwin" ? keychain(exec) : secretService(exec);
  return {
    kind: store.kind,
    protect: store.protect,
    unprotect(descriptor) {
      if (descriptor?.kind !== store.kind) {
        throw new KeystoreError(`This vault was protected with ${descriptor?.kind ?? "nothing"}, not ${store.kind}.`);
      }
      return store.unprotect(descriptor);
    },
  };
}

module.exports = { KeystoreError, forPlatform };
