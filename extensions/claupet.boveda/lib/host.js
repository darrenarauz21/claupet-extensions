"use strict";
// JSON-RPC con Claupet por stdin/stdout, con el encabezado Content-Length (como LSP). Los dos lados piden y responden:
// `handlers` atiende lo que pide Claupet y `call` le pide algo a Claupet (la isla, las sesiones).

const HEADER_END = "\r\n\r\n";

class HostError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function connect(input, output, handlers, onEnd) {
  let buffer = Buffer.alloc(0);
  let nextId = 1;
  const pending = new Map();

  const send = (message) => {
    const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }), "utf8");
    output.write(`Content-Length: ${body.length}${HEADER_END}`);
    output.write(body);
  };

  const call = (method, params) => {
    const id = nextId++;
    send({ id, method, params });
    return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
  };

  async function dispatch(message) {
    if (message.method === undefined) {
      const p = pending.get(message.id);
      if (!p) return;
      pending.delete(message.id);
      if (message.error) p.reject(new HostError(message.error.code, message.error.message));
      else p.resolve(message.result);
      return;
    }
    const handler = handlers[message.method];
    if (message.id === undefined) {
      handler?.(message.params);
      return;
    }
    if (!handler) return send({ id: message.id, error: { code: -32601, message: `Unknown method: ${message.method}` } });
    try {
      send({ id: message.id, result: (await handler(message.params)) ?? null });
    } catch (e) {
      send({ id: message.id, error: { code: -32603, message: String(e.message || e) } });
    }
  }

  input.on("data", (data) => {
    buffer = Buffer.concat([buffer, data]);
    for (;;) {
      const end = buffer.indexOf(HEADER_END);
      if (end < 0) return;
      const match = /Content-Length:\s*(\d+)/i.exec(buffer.subarray(0, end).toString("ascii"));
      if (!match) throw new Error("A message from Claupet has no Content-Length.");
      const start = end + HEADER_END.length;
      const length = Number(match[1]);
      if (buffer.length < start + length) return;
      const body = buffer.subarray(start, start + length).toString("utf8");
      buffer = buffer.subarray(start + length);
      dispatch(JSON.parse(body));
    }
  });
  input.on("end", onEnd);
  return { call };
}

module.exports = { connect, HostError };
