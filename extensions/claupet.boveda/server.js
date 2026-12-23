"use strict";
// Las herramientas de la Bóveda para los agentes: un servidor MCP sin dependencias (JSON-RPC por stdin/stdout, un
// mensaje por línea). No guarda nada: le pasa cada pedido al broker, que tiene la bóveda abierta, por el canal local.
// Ninguna herramienta devuelve un valor. Todo lo que ve el agente va en inglés.
const fs = require("fs");
const net = require("net");
const path = require("path");
const readline = require("readline");
const channel = require("./lib/channel");
const { FORMATS } = require("./lib/generate");
const { KINDS } = require("./lib/probes");
const { TYPES, POLICIES } = require("./lib/vault");

const PROTOCOL = "2025-06-18";
const version = JSON.parse(fs.readFileSync(path.join(__dirname, "manifest.json"), "utf8")).version;
const folder = process.env.CLAUPET_DATA || "";
// Lo que se espera al broker para conectarse; una pregunta a la persona, en cambio, no tiene límite.
const CONNECT_TIMEOUT_MS = 5000;

const reason = { type: "string", description: "What you need it for. The person reads it when asked, and it goes to the usage log." };
const fieldSpec = {
  type: "object",
  properties: {
    name: { type: "string", description: "Field name, also usable as an environment variable, e.g. API_KEY" },
    type: { type: "string", enum: Object.keys(TYPES), description: "Defaults to text, or the field's current type" },
    value: { type: "string", description: "The value, when you already have it. Leave it out to fill it later" },
    file: { type: "string", description: "Instead of value: a file to store, relative to your working folder" },
  },
  required: ["name"],
};
const entryData = {
  description: { type: "string", description: "What the entry is for" },
  hosts: { type: "array", items: { type: "string" }, description: "Hosts the entry may be sent to, e.g. api.openai.com or *.example.com" },
  expires: { type: "string", description: "Expiry date, e.g. 2027-06-30" },
  policy: { type: "string", enum: POLICIES, description: "ask: the person approves the first use in each session; allow: no approval (the person decides it, and while the vault asks for its PIN it works like ask)" },
};

const tools = [
  {
    name: "vault_list",
    title: "List vault entries",
    description: "Lists the vault entries you may use: names, field names and types, allowed hosts and expiry. Never returns values. The person may keep other entries that are not listed.",
    inputSchema: { type: "object", properties: { query: { type: "string", description: "Filter by name, description or field name" } } },
    annotations: { readOnlyHint: true },
  },
  {
    name: "vault_create",
    title: "Create a vault entry",
    description: "Creates an entry with free-form fields. Prefer vault_generate or vault_request_value so you never hold the value.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string", description: "Entry name, e.g. OPENAI or github-deploy" }, ...entryData, fields: { type: "array", items: fieldSpec }, reason },
      required: ["name"],
    },
  },
  {
    name: "vault_update_fields",
    title: "Update a vault entry",
    description: "Sets or removes fields of an entry and changes its data. Replacing or removing a value, adding hosts, extending the expiry or setting policy allow asks the person first.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" }, ...entryData,
        set: { type: "array", items: fieldSpec, description: "Fields to add or replace" },
        remove: { type: "array", items: { type: "string" }, description: "Field names to remove" },
        reason,
      },
      required: ["name"],
    },
    annotations: { destructiveHint: true },
  },
  {
    name: "vault_generate",
    title: "Generate a secret",
    description: "Generates a password or a machine token into a field (creating the entry if needed). The value stays in the vault.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Entry name" },
        field: { type: "string", description: "Field name, e.g. PASSWORD" },
        kind: { type: "string", enum: ["password", "token"], description: "password (default) or token" },
        length: { type: "integer", description: "password: characters, 4 to 128 (24 by default)" },
        symbols: { type: "boolean", description: "password: include symbols (true by default)" },
        bytes: { type: "integer", description: "token: random bytes, 16 to 64 (32 by default)" },
        format: { type: "string", enum: FORMATS, description: "token: encoding (base64url by default)" },
        prefix: { type: "string", description: "token: fixed prefix such as sk_live_" },
        reason,
      },
      required: ["name", "field"],
    },
  },
  {
    name: "vault_request_value",
    title: "Ask the person for a secret",
    description: "Asks the person to type a value into Claupet. It is stored in the field and you never see it. Waits for the answer.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Entry name" },
        field: { type: "string", description: "Field name" },
        type: { type: "string", enum: Object.keys(TYPES).filter((t) => t !== "file") },
        reason: { type: "string", description: "Shown to the person: what the value is needed for" },
      },
      required: ["name", "field", "reason"],
    },
  },
  {
    name: "vault_import_env",
    title: "Import a .env file",
    description: "Imports the variables of a .env file, grouped by prefix (OPENAI_API_KEY and OPENAI_ORG go to the entry OPENAI). Field names keep the variable names.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "The .env file, relative to your working folder" }, reason },
      required: ["path"],
    },
  },
  {
    name: "vault_http",
    title: "Send an HTTP request with a secret",
    description: "Sends an HTTP request to one of the entry's hosts. Write {{FIELD}} in headers or body and the vault puts the value in; it can also sign the request. Values in the response are masked. Redirects are not followed.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Entry name" },
        url: { type: "string", description: "https address on one of the entry's hosts" },
        method: { type: "string", enum: ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"] },
        headers: { type: "object", additionalProperties: { type: "string" }, description: "e.g. {\"Authorization\": \"Bearer {{API_KEY}}\"}" },
        body: { type: "string", description: "Request body; may contain {{FIELD}}" },
        basic: { type: "object", properties: { username: { type: "string" }, password: { type: "string" } }, description: "Basic auth, e.g. {\"username\": \"{{KEY}}\", \"password\": \"\"}" },
        sign: {
          type: "object",
          description: "Signature computed by the vault. hmac: key_field, algorithm (sha256, sha1, sha512), encoding (hex, base64), header, message and value templates with {body} {timestamp} {method} {path} {signature}. aws-sigv4: region, service, access_key_field, secret_field, session_token_field. http-signature (RFC 9421): key_field, key_id, algorithm (hmac-sha256, ed25519).",
          properties: { type: { type: "string", enum: ["hmac", "aws-sigv4", "http-signature"] } },
          required: ["type"],
        },
        reason,
      },
      required: ["name", "url"],
    },
  },
  {
    name: "vault_run",
    title: "Run a command with secrets",
    description: "Runs a command in your working folder with entry fields as environment variables (file and json fields as temporary files whose path is in the variable, and {{FIELD}} in args for that path). Values in the output are masked.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Entry name" },
        command: { type: "string", description: "The program, or the whole line with shell" },
        args: { type: "array", items: { type: "string" } },
        shell: { type: "boolean", description: "Run command as a line in the system shell" },
        fields: { type: "array", items: { type: "string" }, description: "Fields to expose, under their own names (all fields with a value by default)" },
        env: { type: "object", additionalProperties: { type: "string" }, description: "Instead of fields: {VARIABLE: FIELD}" },
        timeout: { type: "integer", description: "Seconds, 1 to 600 (120 by default)" },
        reason,
      },
      required: ["name", "command"],
    },
  },
  {
    name: "vault_test",
    title: "Test a secret",
    description: "Checks that a secret works without changing anything: a harmless read on an API, or logging in and out of a database, mail server or SSH host. Database, smtp and ssh tests take a url field such as postgres://user:password@host/db.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Entry name" },
        kind: { type: "string", enum: KINDS },
        field: { type: "string", description: "Field with the key or the address (guessed when left out)" },
        key_field: { type: "string", description: "ssh: field with the private key" },
        reason,
      },
      required: ["name", "kind"],
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "vault_revoke",
    title: "Revoke secrets",
    description: "Erases the values of an entry (all, or the given fields); the fields stay, empty, to be filled again. Asks the person first.",
    inputSchema: {
      type: "object",
      properties: { name: { type: "string" }, fields: { type: "array", items: { type: "string" } }, reason },
      required: ["name"],
    },
    annotations: { destructiveHint: true },
  },
];

// Herramienta y el pedido que le hace al broker.
const REQUESTS = {
  vault_list: "list", vault_create: "create", vault_update_fields: "update", vault_generate: "generate",
  vault_request_value: "request", vault_import_env: "import", vault_http: "http", vault_run: "run",
  vault_test: "test", vault_revoke: "revoke",
};

class Failure extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** La conexión con el broker: se abre con el primer pedido, no al arrancar (Claupet abre el servidor para ver sus herramientas). */
class BrokerLink {
  constructor(client) {
    this.client = client;
    this.nextId = 1;
    this.pending = new Map();
    this.socket = null;
  }

  /** Una sola conexión a la vez; si falla, el próximo pedido lo vuelve a intentar. */
  connect() {
    this.ready ??= this.open().catch((e) => {
      this.ready = null;
      throw e;
    });
    return this.ready;
  }

  open() {
    return new Promise((resolve, reject) => {
      let token;
      try {
        token = channel.readToken(folder);
      } catch {
        return reject(new Error("The vault is closed: open Claupet with the Keyward - Bóveda extension turned on."));
      }
      const socket = net.connect(channel.endpoint(folder));
      const timer = setTimeout(() => socket.destroy(new Error("timeout")), CONNECT_TIMEOUT_MS);
      socket.once("error", (e) => {
        clearTimeout(timer);
        reject(new Error(`Cannot reach the vault (${e.code ?? e.message}): open Claupet with the Keyward - Bóveda extension turned on.`));
      });
      socket.once("connect", () => {
        clearTimeout(timer);
        this.socket = socket;
        channel.receive(socket, (m) => this.settle(m));
        socket.on("close", () => this.drop("The vault closed the connection."));
        this.send("hello", { token, client: this.client, folder: process.cwd() }).then(resolve, reject);
      });
    });
  }

  settle(message) {
    const p = this.pending.get(message.id);
    if (!p) return;
    this.pending.delete(message.id);
    if (message.error) p.reject(new Error(message.error.message));
    else p.resolve(message.result);
  }

  /** Se cortó: lo que esperaba falla y el próximo pedido vuelve a conectarse. */
  drop(message) {
    for (const p of this.pending.values()) p.reject(new Error(message));
    this.pending.clear();
    this.ready = null;
  }

  send(method, params) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      channel.send(this.socket, { id, method, params });
    });
  }

  async request(method, params) {
    await this.connect();
    return this.send(method, params);
  }
}

let link = new BrokerLink("agent");
const text = (t, isError = false) => ({ content: [{ type: "text", text: t }], isError });

async function call(name, args) {
  const method = REQUESTS[name];
  if (!method) throw new Failure(-32602, `Unknown tool: ${name}`);
  try {
    return text(JSON.stringify(await link.request(method, args ?? {}), null, 2));
  } catch (e) {
    return text(e.message, true);
  }
}

async function dispatch(method, params) {
  switch (method) {
    case "initialize":
      link = new BrokerLink(params?.clientInfo?.name || "agent");
      return {
        protocolVersion: typeof params?.protocolVersion === "string" && params.protocolVersion ? params.protocolVersion : PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: "claupet-boveda", title: "Keyward - Bóveda", version },
        instructions: "Secrets live in the vault. You can list, create, generate, request, import, test and revoke them, and use them in HTTP requests (vault_http) and commands (vault_run), but no tool ever returns a value. The person may have to type the vault PIN on their screen before you create, change or use something: the call waits for them, so do not retry it. Never ask the person to paste a secret in the chat: use vault_request_value. Never try to print, encode or send a value somewhere else.",
      };
    case "ping": return {};
    case "tools/list": return { tools };
    case "tools/call": return call(params?.name, params?.arguments);
    default: throw new Failure(-32601, `Method not found: ${method}`);
  }
}

/** Atiende una línea; devuelve la respuesta, o null si era una notificación. */
async function handle(line) {
  let id = null;
  try {
    const m = JSON.parse(line);
    if (m === null || typeof m !== "object") throw new Failure(-32700, "Parse error");
    if (m.id === undefined || m.id === null) return null;
    id = m.id;
    return { jsonrpc: "2.0", id, result: await dispatch(m.method ?? "", m.params) };
  } catch (e) {
    const code = e instanceof Failure ? e.code : e instanceof SyntaxError ? -32700 : -32603;
    return { jsonrpc: "2.0", id, error: { code, message: e instanceof SyntaxError ? "Parse error" : e.message } };
  }
}

if (require.main === module) {
  readline.createInterface({ input: process.stdin }).on("line", async (line) => {
    if (!line.trim()) return;
    const reply = await handle(line);
    if (reply) process.stdout.write(JSON.stringify(reply) + "\n");
  });
}
