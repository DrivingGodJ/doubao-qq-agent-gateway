import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, renameSync, mkdirSync, rmSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { nativeMode, verifyMode } from "../modules/doubao-agent/acp.mjs";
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
  if (args.slice(4).join(" ") !== "--permission-mode bypass_permissions") process.exit(15);
  const submitted = path.join(__dirname, "submitted.jsonl");
  const sessions = path.join(__dirname, "session");
  let sessionId = fs.existsSync(sessions) ? fs.readFileSync(sessions, "utf8") : "mock-session";
  function chunk(text) {
    output({method:"session/update",params:{sessionId,update:{sessionUpdate:"agent_message_chunk",content:{type:"text",text}}}});
  }
  require("node:readline").createInterface({input:process.stdin}).on("line", line=>{
    const {id,method,params:p} = JSON.parse(line);
    if (method === "initialize") return output({id, result:{protocolVersion:1}});
    if (method === "session/list") {
      const missing = fs.existsSync("missing") || fs.existsSync("list-miss");
      return output({id,result:{sessions:missing ? [] : [{sessionId,cwd:p.cwd}]}});
    }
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
        if (fs.existsSync("missing")) return output({id,error:{code:-32002,message:"Session not found or has been deleted."}});
        if (fs.existsSync("offline")) return output({id,error:{code:-32002,message:"network unavailable"}});
        if (fs.existsSync(submitted) && !fs.existsSync("skip-replay")) {
          for (const text of fs.readFileSync(submitted,"utf8").trim().split("\n").map(line=>JSON.parse(line)))
            output({method:"session/update",params:{sessionId,update:{sessionUpdate:"user_message_chunk",content:{type:"text",text}}}});
        }
        chunk("history-must-not-be-replayed");
      } else {
        if (fs.existsSync(sessions)) sessionId += "-new";
        fs.writeFileSync(sessions,sessionId);
        if (fs.existsSync("missing")) fs.unlinkSync("missing");
      }
      const cwd = fs.existsSync("mismatch") ? __dirname : p.cwd;
      return output({id,result:{sessionId,_meta:{cwd},modes:{currentModeId:"bypass_permissions"},
        configOptions:[{id:"_permissions",currentValue:"always_allow"},{id:"model",currentValue:"seed-2-2-preview"},{id:"effort",currentValue:"low"}]}});
    }
    if (method === "session/prompt") {
      const text = p.prompt[0].text;
      if (!fs.existsSync(submitted) && (!text.includes("[gateway:") || !text.includes(JSON.stringify(process.cwd())))) process.exit(11);
      fs.appendFileSync(submitted, JSON.stringify(text)+"\n");
      if (text.includes("fail-turn")) return output({id,error:{code:-32001,message:"simulated error"}});
      if (text.includes("cancel-turn")) return output({id,result:{stopReason:"cancelled"}});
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
  const events = [];
  const read = () => readFileSync(join(root, "submitted.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  const binding = id => JSON.parse(readFileSync(ledger))[id];
  let revision = "A";
  const create = () => new DoubaoClient({
    systemPrompt: "unique-persona-v1", onTurnEvent: event => events.push(event),
    cwd: join(root, "hub"),
    model: "seed-2-2-preview", effort: "low", timeoutMs: 5000,
    env: { ...process.env, ONEBOT_ACCESS_TOKEN: "never", DOUBAO_QQ_TEST: "never",
      DB_AGENT_ENV_KEEP: "ONEBOT_ACCESS_TOKEN,DOUBAO_QQ_TEST", DB_AGENT_CLI: cli, DB_AGENT_SESSION_MAP_PATH: ledger },
    extensions: { turn: async () => ({ list: ["demo", "remote"], servers: {
      demo: { type: "stdio", command: "synthetic", env: { SYSTEMROOT: "configured" } },
      remote: { type: "http", url: "https://example.invalid/mcp" }
    },
      revision, instructions: "unique-extension-instructions" + revision }) }
  });
  let agent = create();
  try {
    const [threadId, models] = await Promise.all([agent.startThread({ cwd }), agent.listModels()]);
    assert.equal(models.length, 1);
    const request = { threadId, groupId: "fixture", cwd, prompt: "hi", prefetchQqMessages: false };
    assert.equal((await agent.runTurn(request)).text, "reply-ok");
    assert.match(read()[0], /unique-persona-v1/u);
    assert.match(read()[0], /unique-extension-instructionsA/u);
    assert.doesNotMatch(readFileSync(ledger, "utf8"), /unique-persona|unique-extension/u);
    await agent.runTurn(request);
    assert.doesNotMatch(read()[1], /unique-persona|unique-extension/u);
    const bridge = agent.child;
    await agent.close();
    assert.ok(bridge.exitCode !== null || bridge.signalCode !== null, "close waits for the bridge to exit");
    renameSync(ledger, ledger + ".lost");
    rmSync(cwd, { recursive: true, maxRetries: 5, retryDelay: 100 });
    agent = create();
    await agent.resumeThread(threadId, { cwd });
    assert.equal(JSON.parse(readFileSync(ledger))[threadId].sessionId, "mock-session");
    assert.equal((await agent.runTurn(request)).text, "reply-ok");
    assert.doesNotMatch(read().at(-1), /unique-persona|unique-extension|\[gateway:|工作区/u);
    assert.equal(read().at(-1), "【当前轮次】\n\nhi");
    agent.setSystemPrompt("unique-persona-v2");
    await agent.runTurn(request);
    assert.match(read().at(-1), /unique-persona-v2/u);
    assert.doesNotMatch(read().at(-1), /unique-extension/u);
    revision = "B";
    await agent.runTurn(request);
    assert.match(read().at(-1), /unique-extension-instructionsB/u);
    assert.doesNotMatch(read().at(-1), /unique-persona/u);
    writeFileSync(join(cwd, "skip-replay"), "");
    await agent.runTurn({ ...request, refreshClientBeforeTurn: true });
    assert.match(read().at(-1), /unique-persona-v2.*unique-extension-instructionsB/su);
    rmSync(join(cwd, "skip-replay"));
    for (const prompt of ["fail-turn", "cancel-turn"]) {
      agent.setSystemPrompt("new-version-" + prompt.slice(0, 4));
      await assert.rejects(agent.runTurn({ ...request, prompt }));
      await agent.runTurn(request);
      assert.match(read().at(-1), /new-version-/u);
    }
    writeFileSync(join(cwd, "mismatch"), "");
    await assert.rejects(agent.runTurn({ ...request, refreshClientBeforeTurn: true }), /工作区或会话 ID 不匹配/u);
    rmSync(join(cwd, "mismatch"));
    const old = binding(threadId);
    writeFileSync(join(cwd, "offline"), "");
    await assert.rejects(agent.runTurn(request), /network unavailable/u);
    assert.deepEqual(binding(threadId), old);
    rmSync(join(cwd, "offline"));
    await agent.runTurn(request);
    writeFileSync(join(cwd, "list-miss"), "");
    await agent.runTurn(request);
    assert.equal(binding(threadId).sessionId, old.sessionId, "a short list is not proof of deletion");
    rmSync(join(cwd, "list-miss"));
    const before = read().length;
    writeFileSync(join(cwd, "missing"), "");
    await agent.runTurn(request);
    const fresh = binding(threadId);
    assert.equal(read().length, before + 1, "exactly one prompt after external deletion");
    assert.match(read().at(-1), /new-version-.*unique-extension-instructionsB.*【会话重建】/su);
    assert.equal(fresh.sessionId, "mock-session-new");
    assert.notEqual(fresh.marker, old.marker);
    assert.equal(fresh.cwd, old.cwd);
    assert.equal(fresh.restorePending, undefined);
    assert.equal(events.filter(e=>e.type === "agent-session-rebuilt").length, 1);
    await agent.runTurn(request);
    assert.doesNotMatch(read().at(-1), /new-version-|unique-extension|【会话重建】/u);
    await agent.close();
    agent = create();
    await agent.resumeThread(threadId, { cwd });
    writeFileSync(join(cwd, "missing"), "");
    await agent.runTurn(request);
    assert.equal(binding(threadId).sessionId, "mock-session-new-new");
    assert.match(read().at(-1), /unique-persona-v1.*【会话重建】/su);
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

test("only Doubao's native non-interactive mode can serve QQ", () => {
  const modes = { currentModeId: nativeMode };
  const configOptions = [{ id: "_permissions", currentValue: "always_allow" }];
  verifyMode({ modes });
  verifyMode({ configOptions });
  verifyMode({ modes, configOptions });
  assert.throws(() => verifyMode({}), /免审批/u);
  assert.throws(() => verifyMode({ modes: { currentModeId: "default" }, configOptions }), /免审批/u);
  for (const currentValue of ["ask_always", "ask_risky"])
    assert.throws(() => verifyMode({ modes, configOptions: [{ id: "_permissions", currentValue }] }), /免审批/u);
});

test("the image tool only accepts one-based current turn indexes", async t => {
  const { cwd } = fixture(t);
  const path = join(cwd, "fixture.gif");
  writeFileSync(path, Buffer.from("R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==", "base64"));
  for (const n of [0, 2, "1", path]) await assert.rejects(viewImage([path], n), /编号/u);
  assert.equal((await viewImage([path], 1)).content[0].mimeType, "image/gif");
});
