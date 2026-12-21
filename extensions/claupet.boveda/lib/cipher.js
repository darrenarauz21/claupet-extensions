"use strict";
// Sella y abre con AES-256-GCM, como Keyward.Core (AesGcmPayloadProtector): [versión:1][nonce:12][cifrado][tag:16].
// Los datos asociados atan lo sellado a su lugar: un bloque copiado de otro archivo no abre.
const crypto = require("crypto");

const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const FORMAT = 1;
const HEADER = 1 + NONCE_BYTES;

/** Lo sellado se cambió, se cortó o la llave no es la suya. */
class IntegrityError extends Error {}

const newKey = () => crypto.randomBytes(KEY_BYTES);

function checkKey(key) {
  if (!Buffer.isBuffer(key) || key.length !== KEY_BYTES) throw new Error("The data key must be 256 bits.");
}

function seal(key, plaintext, associated) {
  checkKey(key);
  const nonce = crypto.randomBytes(NONCE_BYTES);
  const c = crypto.createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
  c.setAAD(Buffer.from(associated, "utf8"));
  const body = Buffer.concat([c.update(plaintext), c.final()]);
  return Buffer.concat([Buffer.from([FORMAT]), nonce, body, c.getAuthTag()]);
}

function open(key, payload, associated) {
  checkKey(key);
  if (payload.length < HEADER + TAG_BYTES) throw new IntegrityError("The vault is truncated.");
  if (payload[0] !== FORMAT) throw new IntegrityError(`Unsupported vault format ${payload[0]}.`);
  const d = crypto.createDecipheriv("aes-256-gcm", key, payload.subarray(1, HEADER), { authTagLength: TAG_BYTES });
  d.setAAD(Buffer.from(associated, "utf8"));
  d.setAuthTag(payload.subarray(payload.length - TAG_BYTES));
  try {
    return Buffer.concat([d.update(payload.subarray(HEADER, payload.length - TAG_BYTES)), d.final()]);
  } catch {
    throw new IntegrityError("The vault failed authentication: it was changed or its key is not this one.");
  }
}

module.exports = { IntegrityError, newKey, seal, open };
