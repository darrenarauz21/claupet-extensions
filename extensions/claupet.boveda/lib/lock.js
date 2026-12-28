"use strict";
// El PIN (o contraseña) y los códigos de recuperación: cada uno sella su propia copia de la llave maestra. Ninguno se
// guarda: uno equivocado simplemente no abre. La copia del PIN va además sellada con la llave del sistema, así que con el
// archivo solo no se puede adivinar un PIN corto. Los códigos no dependen del sistema: abren aunque Windows no entregue
// su llave.
const crypto = require("crypto");
const { promisify } = require("util");
const cipher = require("./cipher");

const scrypt = promisify(crypto.scrypt);
const MIN_LENGTH = 6;
const MAX_LENGTH = 128;
const SALT_BYTES = 32;
// Un PIN es corto: adivinarlo tiene que costar. Un código es azar puro (59 bits) y se prueba contra hasta seis copias.
const COST = { pin: { N: 2 ** 17, r: 8, p: 1 }, code: { N: 2 ** 15, r: 8, p: 1 } };
const MAX_MEMORY = 256 * 1024 * 1024;
const ASSOCIATED = { pin: "claupet.boveda/pin/2", system: "claupet.boveda/pin-system/2", code: "claupet.boveda/code/2",
  hello: "claupet.boveda/hello/1", helloSystem: "claupet.boveda/hello-system/1" };
// Como en Keyward: sin I, L, O, U, 0 ni 1, que se confunden al copiarlos a mano.
const ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
const CODES = { count: 6, groups: 3, characters: 4 };

const b64 = (bytes) => bytes.toString("base64");
const bytes = (text) => Buffer.from(text, "base64");
/** La isla quita los espacios de los lados: el PIN nunca los lleva. */
const clean = (secret) => String(secret ?? "").trim().normalize("NFKC");
const derive = (secret, salt, { N, r, p }) => scrypt(secret, salt, 32, { N, r, p, maxmem: MAX_MEMORY });

/** Lo que devuelve `work`, o null si la llave no era. */
function tried(work) {
  try {
    return work();
  } catch (e) {
    if (e instanceof cipher.IntegrityError) return null;
    throw e;
  }
}

const acceptable = (pin) => clean(pin).length >= MIN_LENGTH && clean(pin).length <= MAX_LENGTH;

async function sealPin(pin, master, system) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const inner = cipher.seal(await derive(clean(pin), salt, COST.pin), master, ASSOCIATED.pin);
  return { ...COST.pin, salt: b64(salt), sealed: b64(cipher.seal(system, inner, ASSOCIATED.system)) };
}

/** La llave maestra, o null si el PIN no es ese. */
async function openPin(stored, pin, system) {
  if (!clean(pin)) return null;
  const inner = cipher.open(system, bytes(stored.sealed), ASSOCIATED.system);
  const key = await derive(clean(pin), bytes(stored.salt), stored);
  return tried(() => cipher.open(key, inner, ASSOCIATED.pin));
}

const helloKey = (signature, salt) => Buffer.from(crypto.hkdfSync("sha256", signature, salt, ASSOCIATED.hello, 32));

/** Una copia de la llave maestra que solo abre la firma de Windows Hello (hello.js), y además con la llave del sistema. */
function sealHello(signature, master, system) {
  const salt = crypto.randomBytes(SALT_BYTES);
  const inner = cipher.seal(helloKey(signature, salt), master, ASSOCIATED.hello);
  return { salt: b64(salt), sealed: b64(cipher.seal(system, inner, ASSOCIATED.helloSystem)) };
}

/** La llave maestra, o null si la firma no es la de antes. */
function openHello(stored, signature, system) {
  const inner = cipher.open(system, bytes(stored.sealed), ASSOCIATED.helloSystem);
  return tried(() => cipher.open(helloKey(signature, bytes(stored.salt)), inner, ASSOCIATED.hello));
}

const newCode = () => Array.from({ length: CODES.groups }, () =>
  Array.from({ length: CODES.characters }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join("")).join("-");

/** Como lo haya escrito la persona: con espacios, sin guiones o en minúsculas. */
const plainCode = (code) => [...String(code ?? "").toUpperCase()].filter((c) => ALPHABET.includes(c)).join("");

/** Un juego nuevo: los códigos, para enseñarlos una vez, y lo que se guarda de cada uno. */
async function newCodes(master) {
  const codes = Array.from({ length: CODES.count }, newCode);
  const sealed = await Promise.all(codes.map(async (code) => {
    const salt = crypto.randomBytes(SALT_BYTES);
    return { ...COST.code, salt: b64(salt), sealed: b64(cipher.seal(await derive(plainCode(code), salt, COST.code), master, ASSOCIATED.code)) };
  }));
  return { codes, sealed };
}

/** La llave maestra y cuál de los guardados era, o null si ninguno. */
async function redeem(stored, code) {
  const typed = plainCode(code);
  if (typed.length !== CODES.groups * CODES.characters) return null;
  for (const [index, one] of stored.entries()) {
    const key = await derive(typed, bytes(one.salt), one);
    const master = tried(() => cipher.open(key, bytes(one.sealed), ASSOCIATED.code));
    if (master) return { index, master };
  }
  return null;
}

module.exports = { COST, MIN_LENGTH, MAX_LENGTH, acceptable, sealPin, openPin, sealHello, openHello, newCodes, redeem };
