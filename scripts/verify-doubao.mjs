// Explicit opt-in integration test: official CLI, synthetic QQ ids and only a
// loopback OneBot double. Never read the user's gateway config or QQ keychain.
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { appendFile, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { DoubaoClient } from "../src/doubao/client.js";
if (!process.argv.includes("--live-cli")) throw new Error("Pass --live-cli to send synthetic messages through your signed-in Doubao CLI.");
const root = await mkdtemp(join(tmpdir(), "doubao-qq-check-"));
const data = join(root, "runtime", "qq-only-data");
const bot = 100000002, owner = 100000001;
const key = randomUUID().replaceAll("-", "");
const marker = "MOCK-" + randomUUID().slice(0, 6);
const sends = [];
async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}
const mock = createServer(async (req, res) => {
  const route = new URL(req.url, "http://localhost").pathname;
  let payload = "";
  for await (const chunk of req) payload += chunk;
  if (route.startsWith("/send_")) sends.push({ route, payload });
  const data = route === "/get_login_info" ? { user_id: bot, nickname: "测试号" }
    : route === "/get_status" ? { online: true, good: true }
    : route === "/get_stranger_info" ? { user_id: owner, nickname: "模拟用户" }
    : route.startsWith("/send_") ? { message_id: 7700 + sends.length } : [];
  res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ status: "ok", retcode: 0, data }));
});
const reserve = createServer();
const hub = await listen(reserve);
reserve.close();
const env = {
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:DOUBAO_QQ_|DB_AGENT_|ONEBOT_)/u.test(name))),
  DOUBAO_QQ_OWNER_QQ_ID: String(owner), DOUBAO_QQ_BOT_QQ_ID: String(bot),
  DOUBAO_QQ_HOST: "127.0.0.1", DOUBAO_QQ_PORT: new URL(hub).port,
  DOUBAO_QQ_RUNTIME_DIR: join(root, "runtime"), DOUBAO_QQ_DATA_DIR: data,
  DOUBAO_QQ_SHARED_DATA_DIR: join(root, "shared"), DOUBAO_QQ_DISABLE_BONJOUR: "1",
  DOUBAO_QQ_DOCKER_PATH: join(root, "no-docker"), DOUBAO_QQ_HA_ENABLED: "0",
  DOUBAO_QQ_HUMAN_PACING: "0", DOUBAO_QQ_API_TOKEN: key, ONEBOT_ACCESS_TOKEN: key,
  DB_AGENT_SESSION_MAP_PATH: join(data, "doubao-session-map.json"),
  ONEBOT_API_BASE: await listen(mock)
};
// Prefer the exact CLI installed by the Windows wizard when present.
if (process.platform === "win32" && process.env.LOCALAPPDATA) {
  const cli = join(process.env.LOCALAPPDATA, "Doubao QQ Gateway", "python", "cli",
    "node_modules", "@bytedance", "doubao-cli", "scripts", "run.cjs");
  if (existsSync(cli)) env.DB_AGENT_CLI = cli;
}
const child = spawn(process.execPath, [fileURLToPath(new URL("../src/server.js", import.meta.url))],
  { env, stdio: ["ignore","inherit","inherit"] });
const api = async (path, body) => {
  const response = await fetch(hub + "/api/" + path, { method: body ? "POST" : "GET",
    headers: { authorization: "Bearer " + key, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(10000) });
  const json = await response.json();
  if (!response.ok) throw new Error(JSON.stringify(json));
  return json;
};
const session = async () => JSON.parse(await readFile(join(data,"private-sessions.json"),"utf8")).groups[owner];
try {
  for (let i=0; i<80; i++) {
    if (child.exitCode != null) throw new Error("Test hub exited");
    if (await api("health").catch(() => false)) break;
    await delay(200);
  }
  const event = { time: Math.floor(Date.now()/1000), self_id: bot, post_type: "message", message_type: "private",
    sub_type: "friend", message_id: 71234, user_id: owner, sender: { user_id: owner, nickname: "模拟用户" },
    message: [{ type: "text", data: { text: "本轮只用 send_message 发一条纯文字回复，内容仅为 " + marker + "。不要调用其他服务或发送表情。" } }] };
  assert.equal((await api("onebot/event", { ...event, self_id: bot+1 })).status, "ignored");
  async function deliver(expected, count) {
    const inbound = { ...event, message_id: event.message_id + count, time: Math.floor(Date.now()/1000),
      message: [{ type: "text", data: { text: event.message[0].data.text.replace(marker, expected) } }] };
    await api("onebot/event", inbound);
    await api("onebot/event", inbound);
    for (let i=0; i<180; i++) {
      await delay(750);
      const current = await session();
      if (current?.lastError) throw new Error(current.lastError);
      if (sends.length >= count && !current.busy && !current.processing && !current.pendingMessages?.length) {
        assert.equal(sends.length, count);
        assert.ok(sends[count-1].payload.includes(expected));
        console.log("mock outbound", count, sends[count-1].route, "pending", current.pendingMessages.length);
        return current;
      }
    }
    throw new Error("Delivery timed out");
  }
  const current = await deliver(marker, 1);
  const binding = async () => JSON.parse(await readFile(env.DB_AGENT_SESSION_MAP_PATH, "utf8"))[current.threadId];
  const original = await binding();
  assert.ok(original.path.startsWith(root));
  assert.equal(await realpath(original.path), original.cwd);
  assert.ok(original.fixed.rules && original.fixed.extensions);
  const memory = join(original.path, "MEMORY.md");
  const members = join(original.path, "qq-members.json");
  await appendFile(memory, "\n" + marker + "\n");
  await rm(members);
  // Simulate deletion outside the running Hub. Match the canonical test
  // directory, opaque binding AND generated QQ prompt before deleting.
  if (env.DB_AGENT_CLI) process.env.DB_AGENT_CLI = env.DB_AGENT_CLI;
  else delete process.env.DB_AGENT_CLI;
  const { runCli } = await import("../modules/doubao-agent/acp.mjs");
  const sessions = async () => (await runCli(["--list","--limit","100","--json"])).sessions
    .filter(s => s.cwd === original.cwd && /^\d+$/u.test(s.session_id));
  const testSessions = await sessions();
  assert.equal(testSessions.length, 1);
  const id = testSessions[0].session_id;
  const history = await runCli(["--export", id]);
  assert.ok(history[0].query.startsWith("[gateway:" + original.marker + "]") && history[0].query.includes(marker));
  await runCli(["delete", id, "--yes"], false);
  assert.equal((await sessions()).length, 0);
  const second = "MOCK-" + randomUUID().slice(0, 6);
  const after = await deliver(second, 2);
  assert.equal(after.threadId, current.threadId);
  const rebuilt = await binding();
  assert.ok(rebuilt.rebuiltAt && !rebuilt.restorePending);
  assert.notEqual(rebuilt.sessionId, original.sessionId);
  assert.notEqual(rebuilt.marker, original.marker);
  assert.equal(rebuilt.cwd, original.cwd);
  assert.ok((await readFile(memory, "utf8")).includes(marker));
  assert.ok(existsSync(members));
  const fresh = await sessions();
  assert.equal(fresh.length, 1);
  const first = (await runCli(["--export", fresh[0].session_id]))[0].query;
  for (const token of [rebuilt.marker, "<agent_persona>", "[qq-extensions:", "【会话重建】", second])
    assert.ok(first.includes(token), "Fresh Doubao conversation must contain " + token);
  console.log("PASS: external deletion, automatic rebuild, rules, workspace files and delivery");
  const state = await api("state");
  assert.ok(state.ai.availableModels.some(m => m.model !== "auto" && m.isDefault));
  assert.equal(state.ai.cliPermissionMode, "always_allow");
  assert.equal(state.ai.permissionModeOptions, undefined);
  assert.equal(state.ai.contextTokenOptions, undefined);
  const native = await api("extensions/native");
  assert.ok(Array.isArray(native.nativeSkills));
  assert.ok(native.nativeSkills.every(s => !s.path && !s.description));
  console.log("CLI skill count", native.nativeSkills.length);
  const route = "qq/private/" + owner;
  await api("qq/agent/cancel", { targetType: "private", targetId: String(owner) });
  for (let i=0; ;i++) {
    try { await api(route+"/delete", {confirmTargetId:String(owner)}); break; }
    catch (error) { if (!/会话还有回复/u.test(error.message) || i >= 40) throw error; await delay(500); }
  }
  assert.equal(await session(), undefined);
  await api("qq/private-chats", {userId:String(owner)});
  assert.equal((await session()).threadId, current.threadId);
  await api(route+"/rebind", {});
  assert.notEqual((await session()).threadId, current.threadId);
  console.log("PASS: private delivery, dedup, removal, explicit re-add and rebind");
} finally {
  if (child.exitCode == null) {
    const exited = once(child,"exit");
    child.kill("SIGTERM");
    await exited;
  }
  mock.close();
  const records = JSON.parse(await readFile(env.DB_AGENT_SESSION_MAP_PATH,"utf8").catch(() => "{}"));
  const agent = new DoubaoClient({ cwd: join(root,"runtime","workspace"), env });
  try {
    for (const [id,record] of Object.entries(records)) {
      assert.ok(record.path.startsWith(root));
      const result = await agent.deleteThread(id, { cwd: record.path, deletePersistent:true });
      if (!result.deleted) throw new Error("Could not verify test history. Preserved " + root);
    }
  } finally { await agent.close(); }
  await rm(root,{ recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
