// ACP 1 only takes stdio servers. Translate framed JSON-RPC for configured
// Streamable HTTP or legacy SSE endpoints without forwarding gateway secrets.
import { createInterface } from "node:readline";
import { Readable } from "node:stream";

const spec = JSON.parse(process.env.REMOTE_MCP_SPEC);
const url = new URL(spec.url);
const headers = new Headers(spec.headers || {});
let protocol, session;
const lifetime = new AbortController();
const output = msg => process.stdout.write(JSON.stringify(msg) + "\n");
async function stream(response, consume) {
  if (!response.ok || !response.body) throw new Error("远程 MCP 连接失败");
  const input = Readable.fromWeb(response.body);
  const lines = createInterface({ input, crlfDelay: Infinity });
  let event = "message", data = [];
  try {
    for await (const line of lines) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
      else if (!line) {
        if (data.length && consume(event, data.join("\n"))) return;
        event = "message";
        data = [];
      }
    }
  } finally { lines.close(); input.destroy(); }
}

let destination;
async function connect() {
  if (spec.type !== "sse") return url;
  const h = new Headers(headers);
  h.set("accept", "text/event-stream");
  const res = await fetch(url, { headers: h, redirect: "error", signal: lifetime.signal });
  return new Promise((resolve, reject) => {
    let connected = false;
    const timer = setTimeout(() => { lifetime.abort(); reject(new Error("远程 SSE 握手超时")); }, 15000);
    stream(res, (event, data) => {
      if (event === "endpoint") {
        const endpoint = new URL(data, url);
        if (endpoint.origin !== url.origin) throw new Error("拒绝跨域 MCP 端点");
        connected = true;
        clearTimeout(timer);
        resolve(endpoint);
      } else if (connected && event === "message") output(JSON.parse(data));
    }).catch(reject).finally(() => {
      clearTimeout(timer);
      if (connected) process.exit(1);
      else reject(new Error("远程 SSE 连接已断开"));
    });
  });
}
async function forward(msg) {
  destination ||= connect();
  const address = await destination;
  const h = new Headers(headers);
  h.set("content-type", "application/json");
  h.set("accept", "application/json, text/event-stream");
  if (session) h.set("mcp-session-id", session);
  if (protocol) h.set("mcp-protocol-version", protocol);
  const abort = new AbortController();
  const cancel = () => abort.abort();
  lifetime.signal.addEventListener("abort", cancel, { once: true });
  const timer = setTimeout(cancel, 120000);
  try {
    const res = await fetch(address, { method: "POST", body: JSON.stringify(msg), headers: h, redirect: "error", signal: abort.signal });
    if (!res.ok) throw new Error("MCP HTTP " + res.status);
    session = res.headers.get("mcp-session-id") || session;
    if (spec.type === "sse" || [202, 204].includes(res.status) || msg.id == null) {
      await res.body?.cancel();
      return;
    }
    const receive = reply => {
      if (msg.method === "initialize" && reply.result?.protocolVersion) protocol = reply.result.protocolVersion;
      output(reply);
      return !reply.method && reply.id === msg.id;
    };
    if (res.headers.get("content-type")?.includes("text/event-stream")) {
      await stream(res, (event,data) => event === "message" && receive(JSON.parse(data)));
    } else receive(await res.json());
  } finally {
    lifetime.signal.removeEventListener("abort", cancel);
    clearTimeout(timer);
  }
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
input.once("close", () => lifetime.abort());
let initialized = Promise.resolve();
input.on("line", line => {
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (msg.method === "server/discover") {
    output({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "Method not found" } });
    return;
  }
  const request = initialized.then(() => forward(msg)).catch(() => {
    if (msg.id != null) output({ jsonrpc: "2.0", id: msg.id, error: { code: -32001, message: "远程 MCP 请求失败，未自动重试" } });
  });
  if (["initialize","notifications/initialized"].includes(msg.method)) initialized = request;
});
