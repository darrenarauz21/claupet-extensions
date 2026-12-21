"use strict";
// Prueba si una clave sirve, sin hacer nada con ella: una lectura inofensiva en las API, iniciar sesión y salir en
// las bases de datos y el correo, y entrar y salir por SSH. Sin dependencias: Postgres, MySQL y SMTP hablan su
// protocolo aquí mismo; SSH usa el `ssh` del sistema.
const crypto = require("crypto");
const net = require("net");
const tls = require("tls");
const http = require("./http");
const { run } = require("./run");

const TIMEOUT_MS = 15000;
const USER_AGENT = "claupet-boveda";

class ProbeError extends Error {}

// Las API: una lectura que solo responde bien con una clave válida.
const APIS = {
  openai: { url: "https://api.openai.com/v1/models", headers: (k) => ({ Authorization: `Bearer ${k}` }) },
  anthropic: { url: "https://api.anthropic.com/v1/models", headers: (k) => ({ "x-api-key": k, "anthropic-version": "2023-06-01" }) },
  github: {
    url: "https://api.github.com/user",
    headers: (k) => ({ Authorization: `Bearer ${k}`, Accept: "application/vnd.github+json", "User-Agent": USER_AGENT }),
    detail: (body) => (body.login ? `user ${body.login}` : ""),
  },
  stripe: {
    url: "https://api.stripe.com/v1/balance",
    headers: (k) => ({ Authorization: `Basic ${Buffer.from(`${k}:`).toString("base64")}` }),
    detail: (body) => (body.livemode === undefined ? "" : body.livemode ? "live mode" : "test mode"),
  },
};

async function api(kind, key) {
  const spec = APIS[kind];
  const r = await http.send({ url: spec.url, method: "GET", headers: spec.headers(key) });
  let body = {};
  try { body = JSON.parse(r.body); } catch { /* una respuesta que no es JSON solo cuenta por su estado */ }
  return { ok: r.status >= 200 && r.status < 300, detail: r.status < 300 ? spec.detail?.(body) || `HTTP ${r.status}` : `HTTP ${r.status}` };
}

/** Un socket que se lee por partes: `read(n)` espera n bytes y `line()` una línea. */
function reader(socket) {
  let buffer = Buffer.alloc(0);
  let waiting = null;
  let failure = null;
  const wake = () => waiting?.();
  const onData = (d) => { buffer = Buffer.concat([buffer, d]); wake(); };
  const onEnd = (e) => { failure = e ?? new ProbeError("The server closed the connection."); wake(); };
  const attach = (s) => {
    s.on("data", onData);
    s.on("error", onEnd);
    s.on("close", () => onEnd());
  };
  attach(socket);
  const until = (ready) => new Promise((resolve, reject) => {
    const check = () => {
      const got = ready();
      if (got !== undefined) { waiting = null; resolve(got); } else if (failure) { waiting = null; reject(failure); } else waiting = check;
    };
    check();
  });
  const take = (n) => { const out = buffer.subarray(0, n); buffer = buffer.subarray(n); return out; };
  return {
    read: (n) => until(() => (buffer.length >= n ? take(n) : undefined)),
    line: () => until(() => { const i = buffer.indexOf("\n"); return i < 0 ? undefined : take(i + 1).toString("utf8").trimEnd(); }),
    /** Pasa a TLS sobre la misma conexión. */
    async upgrade(host) {
      socket.removeAllListeners("data");
      socket.removeAllListeners("error");
      socket.removeAllListeners("close");
      const secure = tls.connect({ socket, servername: net.isIP(host) ? undefined : host });
      await new Promise((resolve, reject) => { secure.once("secureConnect", resolve); secure.once("error", reject); });
      buffer = Buffer.alloc(0);
      failure = null;
      attach(secure);
      socket = secure;
      return secure;
    },
    write: (data) => socket.write(data),
    close: () => socket.destroy(),
  };
}

function connect(host, port, secure) {
  return new Promise((resolve, reject) => {
    const options = { host, port, timeout: TIMEOUT_MS, servername: secure && !net.isIP(host) ? host : undefined };
    const socket = secure ? tls.connect(options) : net.connect(options);
    socket.once(secure ? "secureConnect" : "connect", () => resolve(socket));
    socket.once("error", (e) => reject(new ProbeError(`Cannot connect to ${host}:${port} (${e.code ?? e.message}).`)));
    socket.once("timeout", () => socket.destroy(new Error("timeout")));
  });
}

/** Una dirección con usuario y clave: postgres://usuario:clave@host:5432/base. */
function parseUrl(value, protocols) {
  let url;
  try { url = new URL(value); } catch { throw new ProbeError("The field is not an address."); }
  const scheme = url.protocol.slice(0, -1);
  if (!protocols.includes(scheme)) throw new ProbeError(`The address must start with ${protocols.map((p) => p + "://").join(" or ")}.`);
  return {
    scheme, host: url.hostname.replace(/^\[|\]$/g, ""), port: url.port ? Number(url.port) : undefined,
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password),
    database: decodeURIComponent(url.pathname.slice(1)), params: url.searchParams,
  };
}

// ---- SMTP ----

async function smtpReply(r) {
  let line;
  const lines = [];
  do { line = await r.line(); lines.push(line); } while (/^\d{3}-/.test(line));
  return { code: Number(line.slice(0, 3)), text: lines.join("\n") };
}

async function smtp(value) {
  const u = parseUrl(value, ["smtp", "smtps"]);
  const port = u.port ?? (u.scheme === "smtps" ? 465 : 587);
  const r = reader(await connect(u.host, port, u.scheme === "smtps"));
  try {
    const expect = async (code) => {
      const reply = await smtpReply(r);
      if (reply.code !== code) throw new ProbeError(`SMTP: ${reply.text.split("\n").pop()}`);
      return reply.text;
    };
    await expect(220);
    r.write(`EHLO ${USER_AGENT}\r\n`);
    let features = await expect(250);
    if (u.scheme === "smtp" && /STARTTLS/i.test(features)) {
      r.write("STARTTLS\r\n");
      await expect(220);
      await r.upgrade(u.host);
      r.secure = true;
      r.write(`EHLO ${USER_AGENT}\r\n`);
      features = await expect(250);
    }
    if (!u.user) return { ok: true, detail: "server answers (no user to log in)" };
    if (u.scheme === "smtp" && !r.secure) throw new ProbeError("SMTP: the server offers no TLS; the password is not sent in the clear.");
    r.write(`AUTH PLAIN ${Buffer.from(`\0${u.user}\0${u.password}`).toString("base64")}\r\n`);
    const reply = await smtpReply(r);
    r.write("QUIT\r\n");
    return { ok: reply.code === 235, detail: reply.code === 235 ? "logged in" : reply.text.split("\n").pop() };
  } finally {
    r.close();
  }
}

// ---- Postgres ----

function pgMessage(type, body) {
  const head = Buffer.alloc(type ? 5 : 4);
  if (type) head.write(type);
  head.writeInt32BE(body.length + 4, type ? 1 : 0);
  return Buffer.concat([head, body]);
}
const cstr = (s) => Buffer.from(s + "\0", "utf8");

async function pgRead(r) {
  const head = await r.read(5);
  return { type: String.fromCharCode(head[0]), body: await r.read(head.readInt32BE(1) - 4) };
}

function pgError(body) {
  const fields = {};
  for (const part of body.toString("utf8").split("\0")) if (part) fields[part[0]] = part.slice(1);
  return fields.M ?? "error";
}

function scram(password) {
  const nonce = crypto.randomBytes(18).toString("base64");
  const first = `n=,r=${nonce}`;
  return {
    first: `n,,${first}`,
    final(serverFirst) {
      const attrs = Object.fromEntries(serverFirst.split(",").map((p) => [p[0], p.slice(2)]));
      if (!attrs.r?.startsWith(nonce)) throw new ProbeError("Postgres: the server nonce is wrong.");
      const salted = crypto.pbkdf2Sync(password.normalize("NFKC"), Buffer.from(attrs.s, "base64"), Number(attrs.i), 32, "sha256");
      const clientKey = crypto.createHmac("sha256", salted).update("Client Key").digest();
      const storedKey = crypto.createHash("sha256").update(clientKey).digest();
      const withoutProof = `c=biws,r=${attrs.r}`;
      const message = `${first},${serverFirst},${withoutProof}`;
      const signature = crypto.createHmac("sha256", storedKey).update(message).digest();
      const proof = Buffer.from(clientKey.map((b, i) => b ^ signature[i])).toString("base64");
      const serverKey = crypto.createHmac("sha256", salted).update("Server Key").digest();
      this.expected = crypto.createHmac("sha256", serverKey).update(message).digest("base64");
      return `${withoutProof},p=${proof}`;
    },
  };
}

async function postgres(value) {
  const u = parseUrl(value, ["postgres", "postgresql"]);
  const mode = u.params.get("sslmode") ?? "prefer";
  const r = reader(await connect(u.host, u.port ?? 5432, false));
  try {
    if (mode !== "disable") {
      const request = Buffer.alloc(8);
      request.writeInt32BE(8, 0);
      request.writeInt32BE(80877103, 4);
      r.write(request);
      const answer = (await r.read(1)).toString();
      if (answer === "S") await r.upgrade(u.host);
      else if (mode === "require") throw new ProbeError("Postgres: the server does not offer TLS and sslmode=require.");
    }
    const user = u.user || "postgres";
    r.write(pgMessage("", Buffer.concat([Buffer.from([0, 3, 0, 0]), cstr("user"), cstr(user), cstr("database"), cstr(u.database || user), Buffer.from([0])])));
    let sasl = null;
    for (;;) {
      const m = await pgRead(r);
      if (m.type === "E") return { ok: false, detail: pgError(m.body) };
      if (m.type === "Z") return { ok: true, detail: "logged in" };
      if (m.type !== "R") continue;
      const code = m.body.readInt32BE(0);
      if (code === 3) r.write(pgMessage("p", cstr(u.password)));
      else if (code === 5) {
        const inner = crypto.createHash("md5").update(u.password + user).digest("hex");
        r.write(pgMessage("p", cstr("md5" + crypto.createHash("md5").update(Buffer.concat([Buffer.from(inner), m.body.subarray(4, 8)])).digest("hex"))));
      } else if (code === 10) {
        if (!m.body.subarray(4).toString().split("\0").includes("SCRAM-SHA-256")) throw new ProbeError("Postgres: no supported login method.");
        sasl = scram(u.password);
        const first = Buffer.from(sasl.first);
        const len = Buffer.alloc(4);
        len.writeInt32BE(first.length);
        r.write(pgMessage("p", Buffer.concat([cstr("SCRAM-SHA-256"), len, first])));
      } else if (code === 11) r.write(pgMessage("p", Buffer.from(sasl.final(m.body.subarray(4).toString()))));
      else if (code === 12) {
        if (m.body.subarray(4).toString() !== `v=${sasl.expected}`) throw new ProbeError("Postgres: the server signature is wrong.");
      } else if (code !== 0) throw new ProbeError(`Postgres: login method ${code} is not supported.`);
    }
  } finally {
    r.close();
  }
}

// ---- MySQL ----

const CLIENT = { LONG_PASSWORD: 1, PROTOCOL_41: 0x200, SSL: 0x800, SECURE_CONNECTION: 0x8000, PLUGIN_AUTH: 0x80000, CONNECT_WITH_DB: 8 };
const sha = (alg, ...parts) => parts.reduce((h, p) => h.update(p), crypto.createHash(alg)).digest();
const xor = (a, b) => Buffer.from(a.map((x, i) => x ^ b[i % b.length]));

function scramble(plugin, password, nonce) {
  if (!password) return Buffer.alloc(0);
  if (plugin === "mysql_native_password") return xor(sha("sha1", password), sha("sha1", nonce, sha("sha1", sha("sha1", password))));
  if (plugin === "caching_sha2_password") return xor(sha("sha256", password), sha("sha256", sha("sha256", sha("sha256", password)), nonce));
  throw new ProbeError(`MySQL: login method ${plugin} is not supported.`);
}

async function mysql(value) {
  const u = parseUrl(value, ["mysql"]);
  const r = reader(await connect(u.host, u.port ?? 3306, false));
  let seq = 0;
  const readPacket = async () => {
    const head = await r.read(4);
    seq = head[3] + 1;
    return r.read(head.readUIntLE(0, 3));
  };
  const writePacket = (body) => {
    const head = Buffer.alloc(4);
    head.writeUIntLE(body.length, 0, 3);
    head[3] = seq++;
    r.write(Buffer.concat([head, body]));
  };
  const failed = (p) => ({ ok: false, detail: `MySQL: ${p.subarray(p[3] === 0x23 ? 9 : 3).toString("utf8")}` });
  try {
    const hello = await readPacket();
    if (hello[0] === 0xff) return failed(hello);
    let at = hello.indexOf(0, 1) + 1 + 4;
    let nonce = hello.subarray(at, at + 8);
    at += 9;
    const caps = hello.readUInt16LE(at) | (hello.readUInt16LE(at + 5) << 16);
    const extra = Math.max(13, hello[at + 7] - 8);
    at += 18;
    nonce = Buffer.concat([nonce, hello.subarray(at, at + extra - 1)]);
    at += extra;
    let plugin = hello.subarray(at, hello.indexOf(0, at) < 0 ? undefined : hello.indexOf(0, at)).toString() || "mysql_native_password";
    let flags = CLIENT.LONG_PASSWORD | CLIENT.PROTOCOL_41 | CLIENT.SECURE_CONNECTION | CLIENT.PLUGIN_AUTH | (u.database ? CLIENT.CONNECT_WITH_DB : 0);
    const secure = Boolean(caps & CLIENT.SSL);
    const preamble = (f) => {
      const b = Buffer.alloc(32);
      b.writeUInt32LE(f, 0);
      b.writeUInt32LE(16 * 1024 * 1024, 4);
      b[8] = 45; // utf8mb4
      return b;
    };
    if (secure) {
      flags |= CLIENT.SSL;
      writePacket(preamble(flags));
      await r.upgrade(u.host);
    }
    const auth = scramble(plugin, u.password, nonce);
    writePacket(Buffer.concat([preamble(flags), cstr(u.user), Buffer.from([auth.length]), auth, ...(u.database ? [cstr(u.database)] : []), cstr(plugin)]));
    for (;;) {
      const p = await readPacket();
      if (p[0] === 0x00) return { ok: true, detail: "logged in" };
      if (p[0] === 0xff) return failed(p);
      if (p[0] === 0xfe) {
        const end = p.indexOf(0, 1);
        plugin = p.subarray(1, end).toString();
        nonce = p.subarray(end + 1, p.length - 1);
        writePacket(scramble(plugin, u.password, nonce));
      } else if (p[0] === 0x01 && p[1] === 0x04) {
        if (!secure) throw new ProbeError("MySQL: this login needs TLS and the server does not offer it.");
        writePacket(cstr(u.password));
      }
    }
  } finally {
    r.close();
  }
}

// ---- SSH ----

/** Entra y sale con el `ssh` del sistema y la llave privada como archivo temporal. */
async function ssh(value, key) {
  const u = parseUrl(value, ["ssh"]);
  if (!key) throw new ProbeError("SSH needs key_field: the field with the private key.");
  // OpenSSH no lee una llave sin el salto de línea final.
  const file = Buffer.from(key.endsWith("\n") ? key : key + "\n").toString("base64");
  const r = await run({
    command: "ssh",
    args: ["-i", "{{SSH_KEY}}", "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-o", "StrictHostKeyChecking=accept-new",
      "-o", `ConnectTimeout=${TIMEOUT_MS / 1000}`, "-p", String(u.port ?? 22), `${u.user}@${u.host}`, "exit"],
    variables: { SSH_KEY: { type: "file", value: file } },
    timeout: 2 * TIMEOUT_MS / 1000,
  });
  return { ok: r.code === 0, detail: r.code === 0 ? "logged in" : (r.stderr.trim().split(/\r?\n/).pop() || `exit code ${r.code}`) };
}

const KINDS = ["openai", "anthropic", "github", "stripe", "postgres", "mysql", "smtp", "ssh"];

/** Prueba `value` (la clave o la dirección) como `kind`; `key` es la llave privada de SSH. */
async function probe(kind, value, key) {
  try {
    if (kind in APIS) return await api(kind, value);
    if (kind === "postgres") return await postgres(value);
    if (kind === "mysql") return await mysql(value);
    if (kind === "smtp") return await smtp(value);
    if (kind === "ssh") return await ssh(value, key);
  } catch (e) {
    return { ok: false, detail: e.message };
  }
  throw new ProbeError(`kind must be one of: ${KINDS.join(", ")}.`);
}

module.exports = { KINDS, probe };
