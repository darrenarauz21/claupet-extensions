"use strict";
// Lee un respaldo de Keyward (.klbk): ["KLBK0001"][sal:32][vueltas:4, menor primero][lo sellado], con la llave sacada de la
// frase de paso (PBKDF2-SHA512). Las carpetas no vienen: Keyward no las guarda en el respaldo.
const crypto = require("crypto");
const { promisify } = require("util");
const cipher = require("./cipher");
const totp = require("./totp");

const pbkdf2 = promisify(crypto.pbkdf2);
const MAGIC = Buffer.from("KLBK0001", "ascii");
const SALT_BYTES = 32;
const HEADER = MAGIC.length + SALT_BYTES + 4;
const ROUNDS = { min: 10_000, max: 5_000_000 };
// El nombre de antes de Keyward: sella todos sus respaldos y no puede cambiar.
const ASSOCIATED = "keylocker.backup.v1";
const MAX_BYTES = 64 * 1024 * 1024;
// Unas notas más largas entran como un campo propio.
const MAX_NOTES = 4000;
// CredentialKind, DeploymentEnvironment y ExpiryMode de Keyward.
const KINDS = ["login", "api", "note"];
const ENVIRONMENTS = [null, ["Desarrollo", "Development"], ["Pruebas", "Staging"], ["Producción", "Production"]];
const EXPIRES_ON = 1;

const isBackup = (bytes) => bytes.length > HEADER && bytes.subarray(0, MAGIC.length).equals(MAGIC);

/** Las entradas del respaldo, o null si la frase no lo abre. */
async function open(bytes, phrase) {
  const rounds = bytes.readInt32LE(MAGIC.length + SALT_BYTES);
  if (rounds < ROUNDS.min || rounds > ROUNDS.max) return null;
  const key = await pbkdf2(String(phrase ?? ""), bytes.subarray(MAGIC.length, MAGIC.length + SALT_BYTES), rounds, 32, "sha512");
  try {
    return JSON.parse(cipher.open(key, bytes.subarray(HEADER), ASSOCIATED).toString("utf8")).entries ?? [];
  } catch (e) {
    if (e instanceof cipher.IntegrityError) return null;
    throw e;
  } finally {
    key.fill(0);
  }
}

/** Una entrada de Keyward como la llena el formulario de la Bóveda (vault.write). `say` elige el idioma de las etiquetas. */
function form(entry, say) {
  const s = entry.secret ?? {};
  const kind = KINDS[s.kind ?? 0] ?? "login";
  const custom = (s.customFields ?? []).filter((f) => f?.name?.trim() && f.value).map((f) => ({ label: f.name.trim().slice(0, 80), value: f.value, secret: !!f.isProtected }));
  const extra = (label, value, secret = false) => { if (value) custom.push({ label, value, secret }); };
  const long = kind !== "note" && (s.notes ?? "").length > MAX_NOTES;
  if (kind !== "login") extra(say("Usuario", "User"), s.username);
  if (kind !== "login") extra(say("Sitio", "Site"), s.url);
  if (ENVIRONMENTS[s.environment ?? 0]) extra(say("Ambiente", "Environment"), say(...ENVIRONMENTS[s.environment]));
  extra(say("Permisos", "Scopes"), s.scopes);
  const code = kind === "login" && totp.parse(s.totpSecret) ? s.totpSecret : "";
  if (!code) extra(say("Clave de los códigos de un solo uso", "One-time code key"), s.totpSecret, true);
  if (long) extra(say("Notas", "Notes"), s.notes);
  if (kind === "note") extra(say("Contraseña", "Password"), s.password, true);
  return {
    kind, title: String(s.title || s.username || s.url || say("Sin título", "Untitled")).trim().slice(0, 80),
    username: s.username, site: s.url, code, secret: kind === "note" ? s.notes || "" : s.password || "", notes: kind === "note" || long ? "" : s.notes || "",
    expires: kind === "api" && s.expiry?.mode === EXPIRES_ON ? s.expiry.expiresOn?.slice(0, 10) : null,
    policy: "none", custom,
  };
}

module.exports = { MAX_BYTES, isBackup, open, form };
