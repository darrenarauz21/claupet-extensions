"use strict";
// Firmas que calcula la bóveda, así el agente nunca tiene la clave que firma: HMAC (como los webhooks), AWS Signature
// Version 4 y HTTP Message Signatures (RFC 9421). Cada una devuelve las cabeceras que hay que sumar al pedido.
const crypto = require("crypto");

const HMAC_ALGORITHMS = ["sha256", "sha1", "sha512"];
const ENCODINGS = ["hex", "base64"];

class SignError extends Error {}

const sha256 = (data) => crypto.createHash("sha256").update(data).digest("hex");
const hmac = (key, data, algorithm = "sha256") => crypto.createHmac(algorithm, key).update(data).digest();

/**
 * HMAC de un mensaje armado con {body}, {timestamp}, {method} y {path}; la cabecera lleva `value`, donde {signature}
 * es la firma y {timestamp} el mismo momento. Así sirven Stripe ("t={timestamp},v1={signature}"), Slack o GitHub.
 */
function hmacHeaders(spec, key, request, now) {
  const algorithm = spec.algorithm ?? "sha256";
  const encoding = spec.encoding ?? "hex";
  if (!HMAC_ALGORITHMS.includes(algorithm)) throw new SignError(`sign.algorithm must be one of: ${HMAC_ALGORITHMS.join(", ")}.`);
  if (!ENCODINGS.includes(encoding)) throw new SignError(`sign.encoding must be one of: ${ENCODINGS.join(", ")}.`);
  if (typeof spec.header !== "string" || !spec.header) throw new SignError("sign.header is required.");
  const parts = { body: request.body ?? "", timestamp: String(Math.floor(now.getTime() / 1000)), method: request.method, path: request.url.pathname + request.url.search };
  const put = (template) => String(template).replace(/\{(body|timestamp|method|path|signature)\}/g, (all, k) => parts[k] ?? all);
  parts.signature = hmac(key, put(spec.message ?? "{body}"), algorithm).toString(encoding);
  return { [spec.header]: put(spec.value ?? "{signature}") };
}

const amzDate = (now) => now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
// AWS codifica todo menos letras, cifras y -_.~ (más estricto que encodeURIComponent).
const awsEncode = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());

/** AWS Signature Version 4: firma el método, la ruta, la consulta, las cabeceras dadas y el cuerpo. */
function sigv4Headers(spec, secrets, request, now) {
  if (!spec.region || !spec.service) throw new SignError("sign.region and sign.service are required.");
  const date = amzDate(now);
  const day = date.slice(0, 8);
  const payloadHash = sha256(request.body ?? "");
  const added = { "x-amz-date": date };
  if (spec.service === "s3") added["x-amz-content-sha256"] = payloadHash;
  if (secrets.sessionToken) added["x-amz-security-token"] = secrets.sessionToken;
  const all = { ...Object.fromEntries(Object.entries(request.headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host: request.url.host, ...added };
  const names = Object.keys(all).sort();
  const query = [...request.url.searchParams].map(([k, v]) => [awsEncode(k), awsEncode(v)])
    .sort(([a, x], [b, y]) => (a === b ? (x < y ? -1 : 1) : a < b ? -1 : 1)).map(([k, v]) => `${k}=${v}`).join("&");
  const canonical = [request.method, request.url.pathname || "/", query, ...names.map((n) => `${n}:${all[n]}`), "", names.join(";"), payloadHash].join("\n");
  const scope = `${day}/${spec.region}/${spec.service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", date, scope, sha256(canonical)].join("\n");
  const key = ["aws4_request"].reduce((k, part) => hmac(k, part),
    hmac(hmac(hmac(`AWS4${secrets.secretKey}`, day), spec.region), spec.service));
  const signature = hmac(key, toSign).toString("hex");
  return { ...added, Authorization: `AWS4-HMAC-SHA256 Credential=${secrets.accessKey}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}

const SIGNATURE_ALGORITHMS = ["hmac-sha256", "ed25519"];

/** HTTP Message Signatures (RFC 9421) con @method, @authority, @path y, si hay cuerpo, content-digest. */
function httpSignatureHeaders(spec, key, request, now) {
  const algorithm = spec.algorithm ?? "hmac-sha256";
  if (!SIGNATURE_ALGORITHMS.includes(algorithm)) throw new SignError(`sign.algorithm must be one of: ${SIGNATURE_ALGORITHMS.join(", ")}.`);
  const added = {};
  const components = ["@method", "@authority", "@path"];
  const values = { "@method": request.method, "@authority": request.url.host, "@path": request.url.pathname };
  if (request.body) {
    added["Content-Digest"] = `sha-256=:${crypto.createHash("sha256").update(request.body).digest("base64")}:`;
    components.push("content-digest");
    values["content-digest"] = added["Content-Digest"];
  }
  const keyId = spec.key_id ? `;keyid="${String(spec.key_id).replace(/"/g, "")}"` : "";
  const params = `(${components.map((c) => `"${c}"`).join(" ")});created=${Math.floor(now.getTime() / 1000)}${keyId};alg="${algorithm}"`;
  const base = [...components.map((c) => `"${c}": ${values[c]}`), `"@signature-params": ${params}`].join("\n");
  let signature;
  try {
    signature = algorithm === "ed25519" ? crypto.sign(null, Buffer.from(base), crypto.createPrivateKey(key)) : hmac(key, base);
  } catch (e) {
    throw new SignError(`Cannot sign with that key: ${e.message}`);
  }
  return { ...added, "Signature-Input": `sig1=${params}`, Signature: `sig1=:${signature.toString("base64")}:` };
}

module.exports = { SignError, hmacHeaders, sigv4Headers, httpSignatureHeaders };
