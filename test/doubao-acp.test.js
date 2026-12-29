import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, renameSync, mkdirSync, rmSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { approve } from "../modules/doubao-agent/acp.mjs";
import { Bindings } from "../modules/doubao-agent/bindings.mjs";
import { DoubaoClient } from "../src/doubao/client.js";
import { viewImage } from "../src/doubao/images.js";

function fixture(t) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "gateway-acp-")));
  const cwd = join(root, "工作区");
  mkdirSync(cwd);
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return { root, cwd, ledger: join(root, "data", "bindings.json") };
}

// Runs in a child process through the same stdio transport as the real CLI.
const mockCli = String.raw`
const fs = require("node:fs"), path = require("node:path");
const args = process.argv.slice(2);
const output = o => console.log(JSON.stringify(o));
if (process.env.ONEBOT_ACCESS_TOKEN || process.env.DOUBAO_QQ_TEST || process.env.DB_AGENT_CLI) process.exit(9);
if (args[0] === "auth") console.log("用户 ID：1234");
else if (args[0] === "--version") console.log("2.42.1");
else if (args[0] === "model") output({result:{models:[{id:"seed-2-2-preview",efforts:["low"]}]}});
else if (args[0] === "--list") output({sessions:[{session_id:"42",cwd:path.join(__dirname,"工作区")}]});
else if (args[0] === "--export") {
  const marker = path.join(__dirname,"firstExport");
  if (!fs.existsSync(marker)) { fs.writeFileSync(marker, "busy"); process.exit(1); }
  output([{query:"Someone else's session"}]);
}
else if (args[0] === "delete") fs.writeFileSync(path.join(__dirname,"unexpectedDelete"),"!");
else if (args[0] === "acp") {
  if (args[1] !== "serve" || args[2] !== "-C" || args[3] !== process.cwd()) process.exit(7);
  const sessionId = "mock-session";
  function chunk(text) {
    output({method:"session/update",params:{sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text}}}});
  }
  require("node:readline").createInterface({input:process.stdin}).on("line", line=>{
    const {id,method,params:p} = JSON.parse(line);
    if (method === "initialize") return output({id, result:{protocolVersion:1}});
    if (method === "session/new" || method === "session/load") {
      if (p.cwd !== process.cwd() || p.mcpServers.map(s=>s.name).join(",") !== "qq_gateway,demo,remote") process.exit(8);
      for (const server of p.mcpServers) {
        const roots = server.env.filter(e => e.name.toUpperCase() === "SYSTEMROOT");
        if (server.name === "demo") {
          if (roots.length !== 1 || roots[0].value !== "configured") process.exit(12);
        } else if (process.platform === "win32" && (roots.length !== 1 || roots[0].value !== process.env.SystemRoot)) process.exit(13);
        if (server.env.some(e => /^(ONEBOT_|DOUBAO_QQ_TEST)/i.test(e.name) ||
              (server.name !== "qq_gateway" && /^DOUBAO_QQ_MCP_/i.test(e.name)))) process.exit(14);
      }
      if (method === "session/load") {
        if (p.sessionId !== sessionId) process.exit(10);
        if (fs.existsSync("missing")) return output({id,error:{code:-32002,message:"gone"}});
        chunk("history-must-not-be-replayed");
      }
      const cwd = fs.existsSync("mismatch") ? __dirname : p.cwd;
      return output({id,result:{sessionId,_meta:{cwd},configOptions:[{id:"model",currentValue:"seed-2-2-preview"},{id:"effort",currentValue:"low"}]}});
    }
    if (method === "session/prompt") {
      const text = p.prompt[0].text;
      if (!text.includes("[gateway:") || !text.includes(JSON.stringify(process.cwd())) || !text.includes("unique-extension-instructions")) process.exit(11);
      chunk("reply-"); chunk("ok");
      return output({id,result:{stopReason:"end_turn"}});
    }
    output({id,error:{code:-32601,message:"unexpected method"}});
  });
} else process.exit(12);
`;

test("ACP startup coalesces, verifies cwd, filters secrets and resumes without replay", { timeout: 45000 }, async t => {
  const { root, cwd, ledger } = fixture(t);
  const cli = join(root, "fake.cjs");
  writeFileSync(cli, mockCli);
  const create = () => new DoubaoClient({
    cwd: join(root, "hub"),
    model: "seed-2-2-preview", effort: "low", timeoutMs: 5000,
    env: { ...process.env, ONEBOT_ACCESS_TOKEN: "never", DOUBAO_QQ_TEST: "never",
      DB_AGENT_ENV_KEEP: "ONEBOT_ACCESS_TOKEN,DOUBAO_QQ_TEST", DB_AGENT_CLI: cli, DB_AGENT_SESSION_MAP_PATH: ledger },
    extensions: { turn: async () => ({ list: ["demo", "remote"], servers: {
      demo: { type: "stdio", command: "synthetic", env: { SYSTEMROOT: "configured" } },
      remote: { type: "http", url: "https://example.invalid/mcp" }
    },
      instructions: "unique-extension-instructions" }) }
  });
  let agent = create();
  try {
    const [threadId, models] = await Promise.all([agent.startThread({ cwd }), agent.listModels()]);
    assert.equal(models.length, 1);
    const request = { threadId, groupId: "fixture", cwd, prompt: "hi", prefetchQqMessages: false };
    assert.equal((await agent.runTurn(request)).text, "reply-ok");
    const bridge = agent.child;
    await agent.close();
    assert.ok(bridge.exitCode !== null || bridge.signalCode !== null, "close waits for the bridge to exit");
    renameSync(ledger, ledger + ".lost");
    rmSync(cwd, { recursive: true, maxRetries: 5, retryDelay: 100 });
    agent = create();
    await agent.resumeThread(threadId, { cwd });
    assert.equal(JSON.parse(readFileSync(ledger))[threadId].sessionId, "mock-session");
    assert.equal((await agent.runTurn(request)).text, "reply-ok");
    writeFileSync(join(cwd, "mismatch"), "");
    await assert.rejects(agent.runTurn({ ...request, refreshClientBeforeTurn: true }), /工作区或会话 ID 不匹配/u);
    writeFileSync(join(cwd, "missing"), "");
    await assert.rejects(agent.runTurn(request), /会话已删除或不可访问/u);
    assert.equal((await agent.deleteThread(threadId, { cwd, deletePersistent: true })).deleted, false);
    assert.throws(() => readFileSync(join(root, "unexpectedDelete")), /ENOENT/);
  } finally { await agent.close(); }
});

test("binding rejects wrong account, changed path and inconsistent backup", t => {
  const { cwd, root, ledger } = fixture(t);
  const bindings = new Bindings(ledger, "demo");
  bindings.new("thread", cwd, false);
  assert.throws(() => new Bindings(ledger, "other").get("thread", cwd), /账号/u);
  assert.throws(() => bindings.get("thread", root), /工作目录/u);
  renameSync(cwd, cwd + "-saved");
  symlinkSync(cwd + "-saved", cwd, "junction");
  assert.throws(() => bindings.get("thread", cwd), /符号链接/u);
  writeFileSync(ledger, "{}");
  assert.throws(() => new Bindings(ledger, "demo"), /副本不一致/u);
});

test("ACP approvals permit scoped edits and reads, reject cross-workspace writes and unassigned services", t => {
  const { cwd, root } = fixture(t);
  const turn = { mode: "workspaceWrite", cwd, services: new Set(["qq_gateway", "assigned"]) };
  const edit = path => ({ title: "Write", rawInput: { file_path: path } });
  symlinkSync(root, join(cwd, "link"), "junction");
  assert.equal(approve(edit("notes/todo.md"), turn), true);
  assert.equal(approve(edit("../outside"), turn), false);
  assert.equal(approve(edit("link/outside"), turn), false);
  assert.equal(approve({ ...edit("inside"), locations: [{ path: "../outside" }] }, turn), false);
  assert.equal(approve({ title: "Read", rawInput: { path: "../other" } }, turn), true);
  assert.equal(approve({ title: "Bash" }, turn), false);
  assert.equal(approve(edit("inside"), { ...turn, mode: "readOnly" }), false);
  assert.equal(approve({ title: "assigned / lookup" }, turn), true);
  assert.equal(approve({ title: "scanned / lookup" }, { ...turn, mode: "dangerFullAccess" }), false);
  assert.equal(approve({ title: "qq_gateway / send_message" }, { ...turn, cancelled: true }), false);
});

test("the image tool only accepts one-based current turn indexes", async t => {
  const { cwd } = fixture(t);
  const path = join(cwd, "fixture.gif");
  writeFileSync(path, Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"));
  for (const n of [0, 2, "1", path]) await assert.rejects(viewImage([path], n), /编号/u);
  assert.equal((await viewImage([path], 1)).content[0].mimeType, "image/gif");
});
