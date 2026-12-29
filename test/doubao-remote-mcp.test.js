import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { fileURLToPath } from "node:url";

const helper = fileURLToPath(new URL("../modules/doubao-agent/remote-mcp.mjs", import.meta.url));

async function relay(t, type, handle) {
  const server = createServer(handle);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const url = "http://127.0.0.1:" + server.address().port + "/mcp";
  const child = spawn(process.execPath, [helper], {
    env: { REMOTE_MCP_SPEC: JSON.stringify({ type, url, headers: { "x-fixture": "provided" } }) },
    stdio: ["pipe", "pipe", "inherit"]
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  t.after(() => {
    child.kill();
    server.closeAllConnections();
    server.close();
  });
  return async (id, method) => {
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params: {} }) + "\n");
    const { value } = await lines.next();
    const message = JSON.parse(value);
    assert.equal(message.id, id);
    return message;
  };
}

async function body(req) {
  let text = "";
  for await (const chunk of req) text += chunk;
  return JSON.parse(text);
}

test("Streamable HTTP keeps the negotiated protocol and MCP session, reads open SSE responses", { timeout: 8000 }, async t => {
  const calls = [];
  const send = await relay(t, "http", async (req, res) => {
    const { id, method } = await body(req);
    calls.push({ method, headers: req.headers });
    if (method === "initialize") {
      res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "fixture-session" });
      res.end(JSON.stringify({ jsonrpc: "2.0", id, result: { protocolVersion: "2025-06-18" } }));
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write("event: message\ndata: " + JSON.stringify({ jsonrpc: "2.0", id, result: { tools: [] } }) + "\n\n");
  });
  assert.equal((await send(1, "server/discover")).error.code, -32601);
  assert.ok((await send(2, "initialize")).result);
  assert.deepEqual((await send(3, "tools/list")).result, { tools: [] });
  assert.deepEqual((await send(4, "tools/list")).result, { tools: [] });
  assert.equal(calls.length, 3);
  assert.equal(calls[1].headers["mcp-session-id"], "fixture-session");
  assert.equal(calls[1].headers["mcp-protocol-version"], "2025-06-18");
  assert.equal(calls[1].headers["x-fixture"], "provided");
});

test("legacy SSE routes messages to the same origin announced by the server", { timeout: 8000 }, async t => {
  let stream;
  const send = await relay(t, "sse", async (req, res) => {
    if (req.method === "GET") {
      stream = res;
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write("event: endpoint\ndata: /messages?session=fixture\n\n");
      return;
    }
    const { id } = await body(req);
    res.writeHead(202).end();
    stream.write("event: message\ndata: " + JSON.stringify({ jsonrpc: "2.0", id, result: { url: req.url } }) + "\n\n");
  });
  assert.deepEqual((await send(1, "initialize")).result, { url: "/messages?session=fixture" });
});

test("SSE does not forward configured headers to a cross-origin endpoint", { timeout: 8000 }, async t => {
  let connections = 0;
  const send = await relay(t, "sse", (req, res) => {
    connections++;
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write("event: endpoint\ndata: http://127.0.0.1:1/elsewhere\n\n");
  });
  assert.equal((await send(1, "initialize")).error.code, -32001);
  assert.equal(connections, 1);
});
