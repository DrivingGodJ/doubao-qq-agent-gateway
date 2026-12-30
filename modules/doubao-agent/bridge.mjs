// Local RPC facade. Each active ACP process belongs to one canonical directory
// and one set of tool grants. Rebinding never interrupts another QQ conversation.
import { setTimeout as pause } from "node:timers/promises";
import { createInterface } from "node:readline";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import { realpathSync, mkdirSync, copyFileSync, renameSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Acp, runCli, cli, verifyMode, nativeMode } from "./acp.mjs";
import { composePrompt, fixedInstructions, observeReplay } from "./instructions.mjs";
import { Bindings, digest } from "./bindings.mjs";

const here = dirname(fileURLToPath(import.meta.url));
// The CLI spawns MCP from its own helper. A checkout under Documents
// may prompt for macOS file access and block the handshake.
const helpers = join(dirname(process.env.DB_AGENT_SESSION_MAP_PATH || process.cwd()), "mcp-bin");
mkdirSync(helpers, { recursive: true, mode: 0o700 });
for (const file of ["qq-mcp-stdio.mjs", "remote-mcp.mjs"]) {
  const tmp = join(helpers, randomUUID() + ".tmp");
  copyFileSync(join(here, file), tmp);
  renameSync(tmp, join(helpers, file));
}
const pool = new Map();
const turns = new Map();
const reserved = new Set();
let bindings, info, catalogModels;
let checkedAt = 0;
const write = msg => process.stdout.write(JSON.stringify(msg) + "\n");
function emit(turn, method, body) {
  write({ method, params: { threadId: turn.threadId, turnId: turn.turnId, ...body } });
}

// The CLI synchronizes freshly created histories through a shared service.
// Allow one retry for metadata reads only. Never replay a prompt or a delete.
async function readMetadata(args, json = true) {
  try { return await runCli(args, json); }
  catch (error) {
    if (error.code === "ENOENT") throw error;
    await pause(900);
    return runCli(args, json);
  }
}

async function checkAccount(force = false) {
  if (!force && Date.now() - checkedAt < 60000) return;
  // All concurrent callers share a single login check and binding initialization.
  accountProbe ??= probeAccount().finally(() => { accountProbe = undefined; });
  return accountProbe;
}
let accountProbe;
async function probeAccount() {
  const status = await readMetadata(["auth", "status"], false);
  const uid = /(?:用户\s*ID|User\s*ID)\s*[:：]\s*([\w.-]+)/iu.exec(status)?.[1];
  if (!uid) throw new Error("无法核验当前豆包账号，请先完成登录");
  const account = digest(uid);
  if (!bindings) bindings = new Bindings(process.env.DB_AGENT_SESSION_MAP_PATH ||
    join(dirname(process.cwd()), "doubao-session-map.json"), account);
  if (bindings.account !== account) throw new Error("豆包账号已更换，请切回原账号并重启网关");
  checkedAt = Date.now();
}

let catalogProbe;
function catalog() {
  catalogProbe ??= loadCatalog().finally(() => { catalogProbe = undefined; });
  return catalogProbe;
}

async function loadCatalog() {
  const { models } = await runCli(["model", "list", "--json"]);
  if (!models?.length) throw new Error("豆包尚未提供模型目录");
  catalogModels = models;
  return { source: "live", updatedAt: new Date().toISOString(), data: models.map(m => ({
    model: String(m.id), displayName: m.name, isDefault: m.is_default,
    reasoningCapabilitySource: "doubao-cli", defaultReasoningEffort: m.default_effort || "auto",
    supportedReasoningEfforts: [...new Set(["auto", ...(m.efforts || [])])].map(reasoningEffort => ({ reasoningEffort }))
  })) };
}

function update(turn, event) {
  const type = event?.sessionUpdate;
  if (type === "agent_message_chunk" && event.content?.type === "text") {
    return emit(turn, "item/agentMessage/delta", { delta: event.content.text });
  }
  if (type === "tool_call") {
    const name = String(event.title || "unknown").replace(/^qq_gateway\s*\/\s*/u, "mcp__qq_gateway__");
    turn.attempts.add(name);
    emit(turn, "turn/toolAttempt", { name });
  } else if (["agent_thought_chunk", "tool_call_update", "plan"].includes(type)) {
    emit(turn, "turn/progress", { stage: type === "agent_thought_chunk" ? "thinking" : "response" });
  }
}

function envList(dict) {
  const env = Object.entries(dict || {}).map(([name, value]) => ({ name, value: String(value) }));
  // Doubao's stdio launcher starts with a clean environment. Node on Windows
  // needs SystemRoot even for the initial MCP handshake.
  if (process.platform === "win32" && process.env.SystemRoot &&
      !env.some(({ name }) => name.toUpperCase() === "SYSTEMROOT")) {
    env.push({ name: "SystemRoot", value: process.env.SystemRoot });
  }
  return env;
}
function servers(request, record) {
  const env = {
    DOUBAO_QQ_MCP_ENDPOINT: process.env.DOUBAO_QQ_MCP_ENDPOINT,
    DOUBAO_QQ_MCP_SECRET: process.env.DOUBAO_QQ_MCP_SECRET,
    DOUBAO_QQ_MCP_SOURCE_ONLY: request.sourceReadOnly ? "1" : "0",
    DOUBAO_QQ_EXTENSIONS: request.extensions ? "manage" : "",
    DOUBAO_QQ_IMAGE_ONLY: record.ephemeral ? "1" : "0"
  };
  const list = [{ name: "qq_gateway", command: process.execPath,
    args: [join(helpers, "qq-mcp-stdio.mjs"), record.id], env: envList(env) }];
  for (const [name, spec] of Object.entries(request.extensions?.servers || {})) {
    if (name === "qq_gateway" || record.ephemeral || request.sourceReadOnly) continue;
    if (spec.type === "stdio") list.push({ name, command: spec.command, args: spec.args || [], env: envList(spec.env) });
    else list.push({ name, command: process.execPath, args: [join(helpers, "remote-mcp.mjs")],
      env: envList({ REMOTE_MCP_SPEC: JSON.stringify({ type: spec.type, url: spec.url, headers: spec.headers }) }) });
  }
  return list;
}

function retire(id) {
  const engine = pool.get(id);
  pool.delete(id);
  engine?.acp.close();
}
function trim() {
  const idle = [...pool.entries()].filter(([id]) => !turns.has(id)).sort((a,b) => a[1].last - b[1].last);
  while (idle.length && (idle.length > 3 || idle[0][1].last < Date.now() - 15 * 60000)) retire(idle.shift()[0]);
}
setInterval(trim, 60000).unref();

// An already connected Doubao process can still answer after deletion, but
// none of those replies are saved. A missing list entry (pagination, network,
// sync lag) is only a reason to re-load, never proof that we should replace it.
async function isListed(acp, record) {
  try {
    const page = await acp.request("session/list", { cwd: record.cwd }, 10000);
    return page?.sessions?.some(item => item.sessionId === record.sessionId && item.cwd === record.cwd);
  } catch { return false; }
}

async function connect(turn, r, servers) {
  // Follow the account default for an unpinned model and resolve Auto effort
  // against that particular model. A resumed session can have stale settings.
  const automatic = !r.model || r.model === "auto";
  if ((!catalogModels || !catalogModels.length) && (automatic || !r.effort || r.effort === "auto")) {
    await catalog().catch(() => {});
  }
  const selected = catalogModels?.find(m => automatic ? m.is_default : String(m.id) === r.model);
  const model = selected ? String(selected.id) : automatic ? null : r.model;
  const effort = r.effort && r.effort !== "auto" ? r.effort : selected?.default_effort;
  const key = digest(JSON.stringify([servers, r.extensions?.revision, model, effort]));
  const id = turn.threadId;
  const record = bindings.get(id, r.cwd);
  const old = pool.get(id);
  if (old && !r.refreshClientBeforeTurn && old.key === key && !old.acp.closed && await isListed(old.acp, record)) {
    old.last = Date.now();
    return old.acp;
  }
  if (turn.cancelled) throw new Error("cancelled");
  retire(id);
  const acp = new Acp(record.cwd, update);
  pool.set(id, { acp, key, last: Date.now() });
  try {
    await acp.ready;
    const params = { cwd: record.cwd, mcpServers: servers };
    let session, rebuild = false;
    if (record.sessionId) {
      const current = fixedInstructions(r, record);
      acp.observeLoad = event => {
        if (event?.sessionId === record.sessionId) observeReplay(acp.fixed, current, record, event.update);
      };
      try {
        session = await acp.request("session/load", { ...params, sessionId: record.sessionId }, 60000);
      } catch (error) {
        // Only a definitive response to a pre-prompt load can rebuild. Never
        // replay an ambiguous session/prompt or turn a login error into a reset.
        if (error.code !== -32002 || !/session not found|session (?:has been )?deleted|会话(?:不存在|已删除)/iu.test(error.message))
          throw error;
        rebuild = true;
      } finally { acp.observeLoad = null; }
    }
    if (rebuild) {
      await checkAccount(true);
      bindings.get(id, r.cwd);
      if (turn.cancelled) throw new Error("cancelled");
      acp.fixed = {};
    }
    if (!record.sessionId || rebuild) session = await acp.request("session/new", params, 60000);
    if (!session._meta?.cwd || realpathSync(session._meta.cwd) !== record.cwd ||
        (!rebuild && record.sessionId && session.sessionId && record.sessionId !== session.sessionId) ||
        (rebuild && record.sessionId === session.sessionId))
      throw new Error("豆包返回的工作区或会话 ID 不匹配，已停止发送");
    if (!record.sessionId || rebuild) {
      if (!session.sessionId) throw new Error("豆包未返回会话 ID");
      if (rebuild) {
        record.marker = randomUUID();
        record.rebuiltAt = new Date().toISOString();
        record.restorePending = true;
        delete record.fixed;
      }
      record.sessionId = session.sessionId;
      bindings.flush();
      if (rebuild) emit(turn, "turn/rebuilt", {});
    }
    if (session.modes?.currentModeId && session.modes.currentModeId !== nativeMode &&
        session.modes.availableModes?.some(m => m.id === nativeMode)) {
      await acp.request("session/set_mode", { sessionId: record.sessionId, modeId: nativeMode });
      const result = await acp.request("session/set_config_option",
        { sessionId: record.sessionId, configId: "_permissions", value: "always_allow" });
      session = { ...session, modes: null, configOptions: result.configOptions };
    }
    verifyMode(session);
    let config = session.configOptions || [];
    for (const [configId, value] of [["model", model], ["effort", effort]]) {
      if (!value || value === "auto") continue;
      const current = config.find(c => c.id === configId);
      if (current?.currentValue === value) continue;
      if (current && !current.options?.some(o => o.value === value)) throw new Error("当前豆包账号不支持 " + configId + "=" + value);
      const result = await acp.request("session/set_config_option", { sessionId: record.sessionId, configId, value });
      config = result.configOptions || config;
      const applied = config.find(c => c.id === configId);
      if (applied && applied.currentValue !== value) throw new Error("豆包未应用所选 " + configId);
      verifyMode({ ...session, configOptions: config });
    }
    return acp;
  } catch (error) {
    retire(id);
    throw error;
  }
}

async function prompt(turn, r) {
  try {
    await checkAccount();
    const record = bindings.get(turn.threadId, r.cwd);
    const tools = servers(r, record);
    const acp = await connect(turn, r, tools);
    if (turn.cancelled) throw new Error("cancelled");
    turn.sessionId = record.sessionId;
    acp.turn = turn;
    const fixed = acp.fixed;
    const input = composePrompt(r, record, fixed);
    // A failed/cancelled change must not make a previous version look current.
    if (input.changed && !record.ephemeral) {
      // An interrupted change might already be in the CLI transcript. Keep
      // the names so the next turn explicitly revokes removed instructions.
      record.fixed = Object.fromEntries(Object.keys(input.hashes).map(name => [name, "pending"]));
      bindings.flush();
    }
    const result = await acp.request("session/prompt", { sessionId: record.sessionId,
      prompt: [{ type: "text", text: input.text }] }, 0);
    if (result.stopReason === "cancelled") turn.cancelled = true;
    if (result.stopReason !== "end_turn" && !turn.cancelled) throw new Error("豆包提前结束本轮：" + result.stopReason);
    if ((input.changed || record.restorePending) && !turn.cancelled && fixed === acp.fixed && !record.ephemeral) {
      delete record.restorePending;
      acp.fixed = input.hashes;
      record.fixed = input.hashes;
      bindings.flush();
    } else if (turn.cancelled) acp.fixed = {};
    return { status: turn.cancelled ? "interrupted" : "completed" };
  } catch (error) {
    retire(turn.threadId);
    if (turn.cancelled) return { status: "interrupted" };
    return { error: { message: error.message, code: error.code } };
  } finally {
    const acp = pool.get(turn.threadId)?.acp;
    if (acp) {
      acp.turn = null;
      pool.get(turn.threadId).last = Date.now();
    }
    turns.delete(turn.threadId);
    trim();
  }
}

async function deleteHistory(record) {
  if (!record.sessionId) return true;
  // The CLI only accepts a numeric history id. Never delete by cwd or title.
  await checkAccount(true);
  const recent = await readMetadata(["--list", "--limit", "100", "--json"]);
  const matches = [];
  for (const item of recent.sessions || []) {
    if (!/^\d+$/u.test(item.session_id) || ![record.cwd, record.path].includes(item.cwd)) continue;
    const history = await readMetadata(["--export", item.session_id]);
    if (history[0]?.query?.includes("[gateway:" + record.marker + "]")) matches.push(item.session_id);
  }
  if (matches.length !== 1) return false;
  await runCli(["delete", matches[0], "--yes"], false);
  return true;
}

async function rpc(method, r) {
  const id = r.threadId;
  switch (method) {
    case "initialize": {
      await checkAccount(true);
      info = { cli, version: (await runCli(["--version"], false)).trim(), account: { loggedIn: true } };
      return info;
    }
    case "engine/status": return info;
    case "model/list": {
      const models = await catalog();
      info.account.modelCount = models.data.length;
      return models;
    }
    case "skills/list": {
      const { skills = [] } = await runCli(["skill", "list", "--json"]);
      return skills.map(item => ({ name: String(item.name), source: String(item.source),
        category: String(item.category || ""), available: Boolean(item.available) }));
    }
    case "thread/loaded/list": return { data: [...reserved] };
    case "thread/start": {
      const key = id || randomUUID();
      bindings.new(key, r.cwd, Boolean(r.ephemeral));
      reserved.add(key);
      return { thread: { id: key } };
    }
    case "thread/resume": {
      bindings.get(id, r.cwd);
      reserved.add(id);
      return { thread: { id } };
    }
    case "turn/start": {
      if (turns.has(id)) throw new Error("该会话仍在运行");
      bindings.get(id, r.cwd);
      const turn = { threadId: id, turnId: randomUUID(), attempts: new Set() };
      turns.set(id, turn);
      // Return the handle before any MCP or delta may reach the client.
      turn.done = new Promise(resolve => setImmediate(resolve)).then(() => prompt(turn, r)).then(result => {
        if (result.error) emit(turn, "error", { error: result.error, released: true, toolAttempts: [...turn.attempts] });
        else emit(turn, "turn/completed", { turn: { id: turn.turnId, status: result.status } });
      });
      return { turn: { id: turn.turnId, toolTracking: true } };
    }
    case "turn/interrupt": {
      const turn = turns.get(id);
      if (!turn || turn.turnId !== r.turnId) return { ok: false };
      turn.cancelled = true;
      const acp = pool.get(id)?.acp;
      if (turn.sessionId) acp?.send({ method: "session/cancel", params: { sessionId: turn.sessionId } });
      else retire(id);
      const force = setTimeout(() => retire(id), 9000);
      await turn.done;
      clearTimeout(force);
      return { ok: true, toolAttempts: [...turn.attempts] };
    }
    case "thread/delete": {
      if (turns.has(id)) throw new Error("请先结束当前轮次");
      const record = bindings.get(id, r.cwd);
      retire(id);
      reserved.delete(id);
      const deleted = (r.deletePersistent || record.ephemeral) && await deleteHistory(record);
      if (deleted) bindings.forget(id);
      return { deleted };
    }
    case "shutdown": stop(); return {};
    default: throw new Error("不支持的请求 " + method);
  }
}
function stop() { for (const id of pool.keys()) retire(id); }
const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
lines.on("line", line => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  rpc(m.method, m.params || {}).then(result => write({ id: m.id, result }),
    error => write({ id: m.id, error: { message: String(error.message || error) } }));
});
lines.once("close", stop);
process.once("SIGTERM", () => { stop(); process.exit(0); });
