import {
  STATE_CHANGED_METHOD,
  STATE_SUBSCRIBE_METHOD,
  STATE_UNAVAILABLE_METHOD,
  STATE_WRITE_METHOD,
} from "./protocol.ts";

function stateError({ code, message, revision }) {
  const error = new Error(message);
  error.code = code;
  if (typeof revision === "number") error.revision = revision;
  return error;
}

export function installPageState() {
  const framed = window.parent !== window;
  const documents = new Map();
  const writes = new Map();
  let nextId = 0;
  const unavailable = () => stateError({ code: "unavailable", message: "No T3 page host." });

  function follow(key) {
    key = String(key);
    if (!documents.has(key)) {
      documents.set(key, { listeners: [], reads: [] });
      if (framed) {
        window.parent.postMessage(
          { jsonrpc: "2.0", method: STATE_SUBSCRIBE_METHOD, params: { key } },
          "*",
        );
      }
    }
    return documents.get(key);
  }

  async function write(key, value, options) {
    if (!framed) throw unavailable();
    let params;
    try {
      params = JSON.parse(JSON.stringify(value));
    } catch {
      throw stateError({ code: "invalid", message: "The value is not JSON." });
    }
    if (!("set" in params) && !("merge" in params)) {
      throw stateError({ code: "invalid", message: "The value is not JSON." });
    }
    params.key = String(key);
    if (typeof options?.expectedRevision === "number")
      params.expectedRevision = options.expectedRevision;
    const id = "t3-state-" + ++nextId;
    return new Promise((resolve, reject) => {
      writes.set(id, { resolve, reject });
      window.parent.postMessage({ jsonrpc: "2.0", id, method: STATE_WRITE_METHOD, params }, "*");
    });
  }

  window.t3 ??= {};
  window.t3.state = {
    subscribe(key, listener) {
      const entry = follow(key);
      entry.listeners.push(listener);
      if (entry.current) listener(entry.current.value, entry.current.revision);
      return () => {
        const index = entry.listeners.indexOf(listener);
        if (index !== -1) entry.listeners.splice(index, 1);
      };
    },
    async get(key) {
      if (!framed) throw unavailable();
      const entry = follow(key);
      if (entry.current) return entry.current.value;
      if (entry.error) throw stateError(entry.error);
      return new Promise((resolve, reject) => entry.reads.push({ resolve, reject }));
    },
    set: (key, set, options) => write(key, { set }, options),
    merge: (key, merge, options) => write(key, { merge }, options),
  };

  window.addEventListener("message", ({ source, data }) => {
    if (source !== window.parent || data?.jsonrpc !== "2.0") return;
    const { method, params, id } = data;
    const entry = documents.get(params?.key);
    if (entry && method === STATE_CHANGED_METHOD) {
      if (entry.current && params.revision <= entry.current.revision) return;
      entry.current = params;
      for (const read of entry.reads.splice(0)) read.resolve(params.value);
      for (const listener of entry.listeners.slice()) {
        try {
          listener(params.value, params.revision);
        } catch (error) {
          setTimeout(() => {
            throw error;
          });
        }
      }
    } else if (entry && method === STATE_UNAVAILABLE_METHOD) {
      entry.error = params;
      for (const read of entry.reads.splice(0)) read.reject(stateError(params));
    } else if (writes.has(id)) {
      const request = writes.get(id);
      writes.delete(id);
      if (data.error) request.reject(stateError(data.error));
      else request.resolve(data.result?.revision);
    }
  });
}
