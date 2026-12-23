"use strict";
// Pedidos HTTP con los valores de una entrada puestos por el broker. Solo van a los hosts que la entrada permite, por
// https (http solo dentro de este equipo), y no siguen redirecciones: una redirección no se lleva las claves a otro lado.

const TIMEOUT_MS = 30000;
// Lo más que se lee de una respuesta.
const MAX_BODY = 256 * 1024;
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"];
const LOCAL = ["localhost", "127.0.0.1", "[::1]"];
const PLACEHOLDER = /\{\{([A-Za-z_][A-Za-z0-9_]*)\}\}/g;

class HttpError extends Error {}

/** Si `url` es un destino permitido por `hosts` ("api.example.com", "*.example.com", "host:8443"). */
function allowed(url, hosts) {
  const name = url.hostname.toLowerCase();
  return hosts.some((h) => {
    const [pattern, port] = h.split(":");
    if (port && port !== (url.port || (url.protocol === "https:" ? "443" : "80"))) return false;
    return pattern.startsWith("*.") ? name.endsWith(pattern.slice(1)) : name === pattern;
  });
}

/** Comprueba el destino de un pedido y lo devuelve como URL. */
function target(address, hosts) {
  let url;
  try {
    url = new URL(address);
  } catch {
    throw new HttpError("url is not a valid address.");
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL.includes(url.hostname))) {
    throw new HttpError("Only https is allowed (http only for this computer).");
  }
  if (!hosts.length) throw new HttpError("The entry allows no hosts. Add them with vault_update_fields (the person approves).");
  if (!allowed(url, hosts)) throw new HttpError(`${url.host} is not among the entry's hosts: ${hosts.join(", ")}.`);
  if (url.username || url.password) throw new HttpError("Put credentials in headers with {{FIELD}}, not in the url.");
  return url;
}

/** Pone los valores de `fields` donde el texto dice {{CAMPO}}. Anota en `used` los campos que puso. */
function fill(template, fields, used) {
  return String(template).replace(PLACEHOLDER, (all, name) => {
    const field = Object.hasOwn(fields, name) ? fields[name] : null;
    if (!field) throw new HttpError(`The entry has no field ${name}.`);
    if (field.value === "") throw new HttpError(`The field ${name} has no value yet.`);
    used.add(name);
    return field.type === "file" ? Buffer.from(field.value, "base64").toString("utf8") : field.value;
  });
}

/** Hace el pedido y devuelve estado, cabeceras y cuerpo (cortado a MAX_BODY). */
async function send({ url, method, headers, body }) {
  if (!METHODS.includes(method)) throw new HttpError(`method must be one of: ${METHODS.join(", ")}.`);
  let response;
  try {
    response = await fetch(url, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (e) {
    // El mensaje de una cabecera que no sirve la trae entera, con el valor puesto.
    throw new HttpError(`The request failed: ${e.cause?.code ?? (e.name === "TimeoutError" ? "timeout" : "a header or the body is not valid")}`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  return {
    status: response.status,
    headers: Object.fromEntries(response.headers),
    body: bytes.subarray(0, MAX_BODY).toString("utf8"),
    truncated: bytes.length > MAX_BODY,
  };
}

module.exports = { HttpError, target, fill, send };
