import { spawn, spawnSync } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { mkdir } from "node:fs/promises";
import { viewImage } from "./images.js";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { handleQqMcpTool } from "../qq/mcp-actions.js";
import { TurnDispatch, readMcpRequest } from "../qq/turn-dispatch.js";
import { prepareLiveConversationPrompt } from "../qq/live-conversation.js";
import { TurnDiagnostics } from "./turn-diagnostics.js";

// Supervise the Doubao ACP bridge and provide the QQ tool endpoint.
export class DoubaoResumeError extends Error {
  constructor(threadId, cause) {
    super(`Unable to resume persistent Doubao session ${threadId}: ${cause?.message || cause}`);
    this.name = "DoubaoResumeError";
    this.code = "THREAD_RESUME_FAILED";
    this.threadId = threadId;
    this.cause = cause;
  }
}

export class DoubaoTurnCancelledError extends Error {
  constructor() {
    super("Doubao turn was cancelled");
    this.name = "DoubaoTurnCancelledError";
    this.code = "CANCELLED";
  }
}

const MODULE_ROOT = fileURLToPath(new URL("../../modules/doubao-agent/", import.meta.url));

const DEFAULT_BRIDGE = path.join(MODULE_ROOT, "bridge.mjs");

const isWindows = process.platform === "win32";
const windowsEnvironment = ["SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "USERPROFILE",
  "LOCALAPPDATA", "APPDATA", "TEMP", "TMP", "HOMEDRIVE", "HOMEPATH", "PROGRAMFILES", "PROGRAMDATA"];
const IDEMPOTENT_CONTROL_METHODS = new Set([
  "thread/resume",
  "model/list",
  "thread/loaded/list",
  "engine/status",
]);

const activeBridgeChildren = new Set();
let parentExitHookRegistered = false;

function terminateBridgeTree(child, signal = "SIGTERM", { force = false, sync = false } = {}) {
  if (!child) return;
  const pid = Number.isInteger(child.pid) && child.pid > 0 ? child.pid : null;
  if (!isWindows) {
    if (pid !== null) {
      try {
        process.kill(-pid, signal);
        return;
      } catch {
        // Process group may already be gone or child was not detached; fall back below.
      }
    }
    if (child.exitCode == null && !child.killed) {
      try { child.kill?.(signal); } catch { /* ignore */ }
    }
    return;
  }

  if (force && pid !== null) {
    try {
      if (sync) {
        spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
          stdio: "ignore",
          windowsHide: true,
          timeout: 1500,
        });
        return;
      }
      const killer = spawn("taskkill", ["/PID", String(pid), "/T", "/F"], {
        stdio: "ignore",
        windowsHide: true,
      });
      killer.on("error", () => {
        if (child.exitCode == null && !child.killed) {
          try { child.kill?.("SIGKILL"); } catch { /* ignore */ }
        }
      });
      killer.unref?.();
      return;
    } catch {
      // Fall back to direct child termination below.
    }
  }
  if (child.exitCode == null && !child.killed) {
    try { child.kill?.(signal); } catch { /* ignore */ }
  }
}

function trackBridgeChildForExit(child) {
  if (!child || !(Number.isInteger(child.pid) && child.pid > 0)) return;
  activeBridgeChildren.add(child);
  const cleanup = () => activeBridgeChildren.delete(child);
  child.once?.("exit", cleanup);
  child.once?.("close", cleanup);
  if (!parentExitHookRegistered) {
    parentExitHookRegistered = true;
    process.on("exit", () => {
      for (const liveChild of activeBridgeChildren) {
        terminateBridgeTree(liveChild, "SIGTERM", { force: isWindows, sync: true });
      }
    });
  }
}

function isBridgeTimeoutError(error) {
  return error?.code === "DOUBAO_BRIDGE_TIMEOUT" || /\btimed out\b/i.test(String(error?.message || ""));
}

/**
 * 网关早期持久化的会话里可能还留着旧模型命名（如 gpt-5.x / o3）。
 * 识别到不兼容旧名称就丢掉，交给 CLI 用默认模型。
 */
const UNSUPPORTED_LEGACY_MODEL_PATTERN = /^(gpt-|o[0-9])/i;

function normalizeModel(model, catalog) {
  const value = typeof model === "string" ? model.trim() : "";
  if (!value || value === "N/A") return null;
  return UNSUPPORTED_LEGACY_MODEL_PATTERN.test(value) && !catalog?.has(value) ? null : value;
}

// Unknown tools are deliberately not replay-safe, including Bash and subagents.
const REPLAY_SAFE_TOOLS = new Set([
  "Read", "ViewImage", "Glob", "Grep", "WebFetch", "WebSearch", "ToolSearch",
  ...["read_messages", "read_context_messages", "read_source_messages", "read_forward_messages", "read_link", "read_gif_frames",
    "view_qq_image", "read_attachment", "read_qzone_feeds", "read_qzone_feed_images", "inspect_sticker",
    "list_reactions", "get_group_management", "read_home_devices",
    "wait_for_messages", "end_conversation"].map((name) => `mcp__qq_gateway__${name}`)
]);

function replaySafeTool(name) {
  return REPLAY_SAFE_TOOLS.has(String(name));
}

function replaySafeTurn(active, released, toolAttempts) {
  return released === true && Array.isArray(toolAttempts)
    && toolAttempts.every((name) => typeof name === "string" && replaySafeTool(name))
    && active.toolTracking && !active.sideEffectsPossible
    && !active.qqToolContext?.failed && !active.qqToolContext?.ended
    && !active.qqToolContext?.actionCount && !active.mcpActions?.length;
}

export class DoubaoClient {
  constructor({
    python,
    bridgePath = process.env.DOUBAO_QQ_DB_BRIDGE || DEFAULT_BRIDGE,
    cwd,
    model,
    effort,
    systemPrompt = "",
    extensions = null,
    timeoutMs = 10 * 60 * 1000,
    idleTimeoutMs = 3 * 60 * 1000,
    recoveryDelayMs = 15_000,
    env = process.env,
    onTurnEvent = () => {},
    onModelsUpdated = () => {},
  } = {}) {
    this.python = python || process.env.DOUBAO_QQ_DB_PYTHON || (isWindows ? "python.exe" : "python3");
    this.bridgePath = bridgePath;
    this.extensions = extensions;
    this.cwd = cwd || process.cwd();
    this.model = model;
    this.effort = effort;
    this.systemPrompt = String(systemPrompt || "").trim();
    this.timeoutMs = timeoutMs;
    this.idleTimeoutMs = idleTimeoutMs;
    this.recoveryDelayMs = recoveryDelayMs;
    this.recoveries = new Map();
    this.env = env;
    this.onTurnEvent = onTurnEvent;
    this.onModelsUpdated = onModelsUpdated;
    this.diagnostics = new TurnDiagnostics();
    this.child = null;
    this.startPromise = null;
    this.buffer = "";
    this.stderr = "";
    this.nextRequestId = 1;
    this.lastRequestMethod = null;
    this.pendingRequests = new Map();
    this.dispatch = new TurnDispatch(() => new DoubaoTurnCancelledError());
    this.activeByThread = new Map();
    this.activeByTurn = new Map();
    this.activeByGroup = new Map();
    this.initialized = false;
    this.mcpSecret = randomBytes(32).toString("hex");
    this.mcpGateway = null;
    this.mcpEndpoint = null;
    this.supportsQqMcp = true;
    this.supportsSystemPrompt = true;
  }

  // Never forward OneBot, Home Assistant or hub credentials to the CLI.
  childEnv() {
    const extra = String(this.env.DB_AGENT_ENV_KEEP || "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
    const whitelist = new Set([
      "PATH", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "TMPDIR",
      "LANG", "LC_ALL", "LC_CTYPE", "__CF_USER_TEXT_ENCODING", "TZ", "PWD",
      "DB_AGENT_CLI", "DB_AGENT_ENV_KEEP", "DB_AGENT_NODE_DIR", "DB_AGENT_FULL_ACCESS_ROOTS",
      "DB_AGENT_SESSION_MAP_PATH",
      ...(isWindows ? windowsEnvironment : []),
      ...extra
    ]);
    const cleaned = {};
    for (const [key, value] of Object.entries(this.env)) {
      const name = isWindows ? key.toUpperCase() : key;
      if (whitelist.has(name) && !/^(?:ONEBOT_|DOUBAO_QQ_)/iu.test(name)) cleaned[name] = value;
    }
    const nodeDir = this.env.DB_AGENT_NODE_DIR || path.dirname(process.execPath);
    const existing = cleaned.PATH || (isWindows ? "" : "/usr/bin:/bin:/usr/sbin:/sbin");
    const parts = existing.split(path.delimiter).filter(Boolean);
    for (const dir of isWindows ? [nodeDir] : [nodeDir, "/opt/homebrew/bin", "/usr/local/bin"]) {
      if (!parts.includes(dir)) parts.unshift(dir);
    }
    cleaned.PATH = parts.join(path.delimiter);
    if (this.mcpEndpoint) {
      cleaned.DOUBAO_QQ_MCP_ENDPOINT = this.mcpEndpoint;
      cleaned.DOUBAO_QQ_MCP_SECRET = this.mcpSecret;
    }
    return cleaned;
  }

  async ensureMcpGateway() {
    if (this.mcpGateway) return;
    const server = createServer(async (request, response) => {
      const supplied = Buffer.from(String(request.headers["x-qq-mcp-secret"] || ""));
      const expected = Buffer.from(this.mcpSecret);
      if (request.method !== "POST" || request.url !== "/call" || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
        response.writeHead(403).end();
        return;
      }
      try {
        const input = await readMcpRequest(request);
        const active = this.activeByThread.get(String(input.threadId || ""));
        // Claim the risk before dispatch, even if the request later times out or
        // its result is lost. A missing receipt must never mean "safe to replay".
        if (active && !active.cancelRequested && !replaySafeTool(`mcp__qq_gateway__${input.name}`)) {
          active.sideEffectsPossible = true;
        }
        let result;
        if (!active || active.cancelRequested) {
          result = { isError: true, content: [{ type: "text", text: "当前 Doubao 会话没有可用的 QQ 轮次。" }] };
        } else if (input.name === "view_qq_image") {
          result = await viewImage(active.imagePaths, input.arguments?.index);
        } else if (active.qqToolContext?.liveMode || (active.extensions &&
          ["list_extensions", "manage_extensions", "read_extension_skill"].includes(input.name))) {
          this.reportProgress(active, "tool", input.name);
          const run = async () => {
            if (!["read_extension_skill", "list_extensions", "manage_extensions"].includes(input.name))
              return active.qqToolContext.liveTool(input.name, input.arguments || {}, active);
            try {
              if (!this.extensions || active.cancelRequested || active.qqToolContext?.canRead?.() === false)
                throw new Error("扩展服务不可用");
              const result = await this.extensions.tool(active.extensions, input.name, input.arguments || {});
              return { content: [{ type: "text", text: JSON.stringify(result) }] };
            } catch (error) {
              return { isError: true, content: [{ type: "text", text: error.code ? "扩展读写失败，请检查路径和权限" : error.message }] };
            }
          };
          active.mcpChain = active.mcpChain.then(run, run);
          result = await active.mcpChain;
        } else if (["read_forward_messages", "read_link", "read_gif_frames", "read_attachment"].includes(input.name) && active.qqToolContext?.messageReader) {
          this.reportProgress(active, "tool", input.name);
          result = active.qqToolContext.sourceReadCalled
            ? await active.qqToolContext.messageReader.callTool(input.name, input.arguments || {}, {
                shouldStop: () => active.cancelRequested || active.qqToolContext?.canRead?.() === false
              })
            : { isError: true, content: [{ type: "text", text: "请先调用 read_source_messages 读取本轮唯一通知来源。" }] };
        } else {
          if (active) this.reportProgress(active, "tool", input.name);
          result = handleQqMcpTool({ name: input.name, args: input.arguments, context: active.qqToolContext, queued: active.mcpActions });
        }
        if (active && !active.qqToolContext?.liveMode && !result.isError && input.name === "send_message") {
          const queuedMessage = active.mcpActions.find((action) => action.kind === "message");
          if (queuedMessage) active.onDelta?.(queuedMessage.text, queuedMessage.text);
        }
        if (active && !active.cancelRequested) {
          this.reportProgress(active, "waiting_model");
          this.touchTurn(active);
        }
        const payload = JSON.stringify(result);
        if (!response.destroyed && !response.writableEnded) response.writeHead(200, { "content-type": "application/json" }).end(payload);
      } catch (error) {
        if (response.headersSent && !response.writableEnded) response.destroy();
        if (!response.destroyed && !response.writableEnded && !response.headersSent) response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({
          isError: true, content: [{ type: "text", text: String(error.message || error) }]
        }));
      }
    });
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      if (this.dispatch.closed) throw new DoubaoTurnCancelledError();
      this.mcpGateway = server;
      this.mcpEndpoint = `http://127.0.0.1:${server.address().port}/call`;
    } catch (error) {
      server.close();
      throw error;
    }
  }

  attachChildListeners(child) {
    if (!child) return;
    const onStreamError = (streamName) => (error) => {
      if (this.child !== child) return;
      console.warn(
        `Doubao bridge ${streamName} error (lastMethod=${this.lastRequestMethod || "none"}): ${error?.message || error}`
      );
      this.handleProcessFailure(makeBridgeDisconnectedError(error, this.lastRequestMethod), child);
    };
    child.stdin?.on?.("error", onStreamError("stdin"));
    child.stdout?.on?.("error", onStreamError("stdout"));
    child.stderr?.on?.("error", onStreamError("stderr"));
    child.stdout?.setEncoding?.("utf8");
    child.stderr?.setEncoding?.("utf8");
    child.stdout?.on?.("data", (chunk) => {
      if (this.child !== child) return;
      this.handleStdout(chunk);
    });
    child.stderr?.on?.("data", (chunk) => {
      if (this.child !== child) return;
      const message = String(chunk || "");
      this.stderr = (this.stderr + message).slice(-4000);
      const trimmed = message.trim();
      if (trimmed) console.warn(`Doubao bridge: ${trimmed.slice(-2000)}`);
    });
    const onChildExit = (code, signal) => {
      if (this.child !== child) return;
      console.warn(
        `Doubao bridge exited (code=${code ?? "null"}, signal=${signal || "none"}, lastMethod=${this.lastRequestMethod || "none"})`
      );
      this.handleProcessFailure(
        makeBridgeDisconnectedError(
          new Error(
            `Doubao bridge exited${code == null ? "" : ` with ${code}`}${signal ? ` (${signal})` : ""}` +
              (this.stderr ? ` :: ${this.stderr.slice(-500)}` : "")
          ),
          this.lastRequestMethod
        ),
        child
      );
    };
    child.on("error", (error) => {
      if (this.child !== child) return;
      this.handleProcessFailure(makeBridgeDisconnectedError(error, this.lastRequestMethod), child);
    });
    child.on("exit", onChildExit);
    child.on("close", onChildExit);
  }

  isChildAlive(child = this.child) {
    return Boolean(
      child
      && child.exitCode == null
      && child.signalCode == null
      && !child.killed
      && child.stdin
      && child.stdin.writable
      && !child.stdin.destroyed
      && !child.stdin.writableEnded
    );
  }

  async ensureProcess() {
    if (this.dispatch.closed) throw new DoubaoTurnCancelledError();
    if (this.startPromise) return this.startPromise;
    if (this.isChildAlive() && this.initialized) return;
    this.startPromise = this.startProcess();
    try {
      await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  async startProcess() {
    await this.ensureMcpGateway();
    this.buffer = "";
    this.stderr = "";
    this.initialized = false;
    await mkdir(this.cwd, { recursive: true, mode: 0o700 });
    if (this.dispatch.closed) throw new DoubaoTurnCancelledError();
    const child = spawn(process.execPath, [this.bridgePath], {
      cwd: this.cwd,
      env: this.childEnv(),
      stdio: ["pipe", "pipe", "pipe"],
      ...(isWindows ? { windowsHide: true } : { detached: true }),
    });
    trackBridgeChildForExit(child);
    this.child = child;
    this.attachChildListeners(child);
    try {
      const info = await this.request("initialize", { cwd: this.cwd }, 60_000);
      if (this.child !== child) throw makeBridgeDisconnectedError(new Error("Doubao bridge restarted during initialize"), "initialize");
      this.initialized = true;
      this.bridgeInfo = info;
      this.bridgeAccount = info?.account || null;
    } catch (error) {
      if (this.child === child) this.handleProcessFailure(error, child);
      else if (child.exitCode == null && !child.killed) {
        this.killBridgeProcess(child, "SIGTERM", { force: isWindows });
      }
      throw error;
    }
  }

  engineStatus() {
    return {
      engine: "doubao",
      engineReady: Boolean(this.initialized && this.isChildAlive()),
      cliPath: this.bridgeInfo?.cli || this.env.DB_AGENT_CLI || null,
      cliVersion: this.bridgeInfo?.version || null,
      account: this.bridgeAccount || this.bridgeInfo?.account || null,
    };
  }

  async refreshEngineStatus() {
    if (!this.initialized || !this.isChildAlive()) {
      return this.engineStatus();
    }
    try {
      const status = await this.request("engine/status", {}, 5000);
      if (status?.account) this.bridgeAccount = status.account;
      if (status?.cli || status?.version) {
        this.bridgeInfo = {
          ...(this.bridgeInfo || {}),
          cli: status.cli || this.bridgeInfo?.cli,
          version: status.version || this.bridgeInfo?.version,
          account: status.account || this.bridgeInfo?.account,
        };
      }
    } catch {
      // Keep snapshot safe if the bridge exited concurrently.
    }
    return this.engineStatus();
  }

  killBridgeProcess(child, signal = "SIGTERM", options = {}) {
    terminateBridgeTree(child, signal, options);
  }

  async requestWithAutoRestart(method, params, timeoutMs = 120_000, signal) {
    signal?.throwIfAborted();
    await this.ensureProcess();
    signal?.throwIfAborted();
    if (this.dispatch.closed) throw new DoubaoTurnCancelledError();
    const attemptChild = this.child;
    try {
      return await this.request(method, params, timeoutMs);
    } catch (error) {
      const isDisconnect = error?.code === "DOUBAO_BRIDGE_DISCONNECTED";
      const isIdempotentTimeout = IDEMPOTENT_CONTROL_METHODS.has(method) && isBridgeTimeoutError(error);
      // A disconnect after submit is not proof that an action did not run.
      if (!IDEMPOTENT_CONTROL_METHODS.has(method) || (!isDisconnect && !isIdempotentTimeout)) throw error;
      if (isIdempotentTimeout && attemptChild && this.child === attemptChild) {
        this.handleProcessFailure(makeBridgeDisconnectedError(error, method), attemptChild, { force: true });
      }
      await this.ensureProcess();
      return await this.request(method, params, timeoutMs);
    }
  }

  async startThread({
    threadId = null,
    model = this.model,
    effort = this.effort,
    cwd = null,
    ephemeral = false
  } = {}) {
    await mkdir(cwd || this.cwd, { recursive: true, mode: 0o700 });
    const response = await this.requestWithAutoRestart("thread/start", {
      threadId: threadId || undefined,
      cwd: cwd || this.cwd,
      model: normalizeModel(model, this.accountModels),
      effort: effort || null,
      ephemeral: Boolean(ephemeral),
    });
    const createdThreadId = response?.thread?.id;
    if (!createdThreadId) throw new Error("Doubao bridge did not return a thread id");
    return String(createdThreadId);
  }

  setSystemPrompt(value) {
    this.systemPrompt = String(value || "").trim();
  }

  async resumeThread(threadId, {
    model = this.model,
    effort = this.effort,
    cwd = null
  } = {}) {
    try {
      await this.requestWithAutoRestart("thread/resume", {
        threadId,
        cwd: cwd || this.cwd,
        model: normalizeModel(model, this.accountModels),
        effort: effort || null,
      });
    } catch (error) {
      throw new DoubaoResumeError(threadId, error);
    }
    return threadId;
  }

  async runTurn(request) {
    if (this.recoveries.has(String(request.threadId))
      || [...this.recoveries.values()].some((item) => item.groupId === String(request.groupId))) {
      throw new Error("Doubao target already has a queued recovery");
    }
    return this.dispatch.run(request, prepared => this.submitPrepared(prepared));
  }

  async submitPrepared(prepared) {
    try {
      return await this.runSingleTurn(prepared);
    } catch (error) {
      // One continuation inside the original queued job, never a new session or
      // a concurrent writer. All side-effecting/uncertain turns fail closed.
      prepared.recoverySignal?.throwIfAborted();
      const context = prepared.qqToolContext;
      if (!context || !["DOUBAO_IDLE_TIMEOUT", "DOUBAO_TRANSIENT_UPSTREAM"].includes(error.code) || !error.safeToRetry
        || context.failed || context.ended || context.canRead?.() === false) throw error;
      const key = String(prepared.threadId);
      const recovery = { groupId: String(prepared.groupId), controller: new AbortController() };
      this.recoveries.set(key, recovery);
      this.diagnostics.progress(key, "recovering");
      this.onTurnEvent({ type: "agent-recovering", groupId: recovery.groupId, threadId: key, at: new Date().toISOString() });
      try {
        await pause(this.recoveryDelayMs, undefined, { signal: recovery.controller.signal });
        if (context.canRead?.() === false || context.failed || context.ended) throw new DoubaoTurnCancelledError();
        return await this.runSingleTurn({ ...prepared, refreshClientBeforeTurn: true,
          recoverySignal: recovery.controller.signal });
      } catch (nextError) {
        if (recovery.controller.signal.aborted) throw new DoubaoTurnCancelledError();
        throw nextError;
      } finally {
        if (this.recoveries.get(key) === recovery) this.recoveries.delete(key);
      }
    }
  }

  async runSingleTurn({
    groupId, threadId, prompt, imagePaths = [],
    model = this.model, effort = this.effort,
    cwd = null, outputSchema = null, qqToolContext = null, extensionTarget = null, onDelta = null,
    prefetchQqMessages = true, refreshClientBeforeTurn = false, turnTimeoutMs = this.timeoutMs,
    recoverySignal = null,
  }) {
    if (recoverySignal?.aborted) throw new DoubaoTurnCancelledError();
    await this.ensureProcess();
    if (this.activeByThread.has(String(threadId))) {
      throw new Error(`Doubao thread ${threadId} already has a running turn`);
    }
    if (this.activeByGroup.has(String(groupId))) {
      throw new Error(`QQ group ${groupId} already has a running turn`);
    }
    // Avoid spending one model request merely asking for the first page. This
    // calls the same scoped reader and advances exactly the same read cutoff;
    // delivery, cleanup and subsequent autonomous MCP reads stay unchanged.
    if (prefetchQqMessages) prompt = await prepareLiveConversationPrompt(qqToolContext, prompt);
    const extensions = await this.extensions?.turn(qqToolContext?.extensionAccess || !extensionTarget
      ? qqToolContext : { extensionAccess: { target: extensionTarget } });
    if (recoverySignal?.aborted) throw new DoubaoTurnCancelledError();
    this.diagnostics.start(String(threadId), { prompt, model, groupId: String(groupId), imagePaths });
    this.onTurnEvent({ type: "agent-input", threadId: String(threadId), groupId: String(groupId) });
    this.dispatch.begin(threadId);
    const response = await this.requestWithAutoRestart("turn/start", {
      threadId,
      groupId: String(groupId),
      prompt,
      imagePaths,
      model: normalizeModel(model, this.accountModels),
      effort: effort || null,
      cwd,
      outputSchema,
      refreshClientBeforeTurn: Boolean(refreshClientBeforeTurn),
      sourceReadOnly: !qqToolContext?.liveMode && Boolean(qqToolContext?.requireSourceRead),
      extensions: extensions?.manage || extensions?.list.length ? {
        servers: extensions.servers, instructions: extensions.instructions,
        revision: extensions.revision, manage: extensions.manage
      } : null,
      systemPrompt: /^(?:sticker-(?:label|prune)|persona-style)-/u.test(String(threadId)) ? "" : this.systemPrompt,
    }, undefined, recoverySignal).catch((error) => {
      this.dispatch.abort(threadId);
      this.diagnostics.finish(String(threadId), error);
      this.onTurnEvent({ type: "agent-finished", groupId: String(groupId), threadId: String(threadId) });
      throw error;
    });
    const turnId = response?.turn?.id;
    if (!turnId) {
      const error = new Error("Doubao bridge did not return a turn id");
      this.dispatch.abort(threadId);
      this.diagnostics.finish(String(threadId), error);
      this.onTurnEvent({ type: "agent-finished", groupId: String(groupId), threadId: String(threadId) });
      throw error;
    }
    if (recoverySignal?.aborted) {
      this.dispatch.abort(threadId);
      this.diagnostics.finish(String(threadId), recoverySignal.reason);
      this.onTurnEvent({ type: "agent-finished", groupId: String(groupId), threadId: String(threadId) });
      await this.request("turn/interrupt", { threadId, turnId }, 15_000).catch(() => {});
      throw new DoubaoTurnCancelledError();
    }

    return new Promise((resolve, reject) => {
      const active = {
        groupId: String(groupId),
        threadId: String(threadId),
        turnId: String(turnId),
        text: "",
        onDelta,
        resolve,
        reject,
        cancelRequested: false,
        qqToolContext,
        imagePaths: [...imagePaths],
        extensions,
        mcpActions: [],
        mcpChain: Promise.resolve(),
        timeout: null,
        silenceLimitMs: Math.max(1, Number(turnTimeoutMs) || this.timeoutMs),
        progressTimeout: null,
        timeoutInProgress: false,
        toolTracking: response.turn.toolTracking === true,
        sideEffectsPossible: false,
      };
      this.activeByThread.set(active.threadId, active);
      this.activeByTurn.set(active.turnId, active);
      this.activeByGroup.set(active.groupId, active);
      this.touchTurn(active);
      this.dispatch.ready(active, message => this.handleMessage(message));
    });
  }

  touchTurn(active) {
    if (!active || !this.activeByTurn.has(active.turnId) || active.timeoutInProgress) return;
    clearTimeout(active.progressTimeout);
    const normalDelay = Math.max(1, Math.min(
      Number(this.idleTimeoutMs) || 3 * 60 * 1000,
      Number(active.silenceLimitMs) || this.timeoutMs
    ));
    const delay = normalDelay;
    active.progressTimeout = setTimeout(() => {
      const reason = "豆包长时间无进展，已中断本轮，待处理消息仍保留";
      this.timeoutTurn(active, reason)
        .catch((error) => this.finishTurn(active, error));
    }, delay);
    active.progressTimeout.unref?.();
  }

  reportProgress(active, stage, toolName = null) {
    this.diagnostics.progress(active.threadId, stage, toolName);
    this.onTurnEvent({ type: "agent-progress", groupId: active.groupId, threadId: active.threadId, stage });
  }

  async timeoutTurn(active, reason = "Doubao turn timed out") {
    if (!this.activeByTurn.has(active.turnId) || active.timeoutInProgress) return;
    active.timeoutInProgress = true;
    active.timeoutReason = reason;
    clearTimeout(active.progressTimeout);
    clearTimeout(active.timeout);
    active.cancelRequested = true;
    let released = false;
    let toolAttempts = null;
    try {
      // The bridge releases its target lock before acknowledging interrupt.
      // Do not free the local writer first or an immediate retry collides with it.
      const result = await this.request("turn/interrupt", { threadId: active.threadId, turnId: active.turnId }, 30_000);
      released = result?.ok === true && Array.isArray(result.toolAttempts);
      toolAttempts = result?.toolAttempts;
      if (result?.toolAttempts?.some((name) => !replaySafeTool(name))) active.sideEffectsPossible = true;
    } catch {
      // If the bridge cannot confirm cleanup, retire it before allowing another
      // turn. Every target's pending messages and confirmed sends remain durable.
      const child = this.child;
      if (child && this.child === child) {
        this.child = null;
        this.initialized = false;
      }
      const retiredError = makeBridgeDisconnectedError(
        new Error("Doubao bridge retired after turn timeout"),
        this.lastRequestMethod
      );
      const pending = [...this.pendingRequests.values()];
      this.pendingRequests.clear();
      for (const entry of pending) {
        clearTimeout(entry.timeout);
        entry.reject(retiredError);
      }
      for (const other of [...this.activeByTurn.values()]) {
        if (other !== active) this.finishTurn(other, retiredError);
      }
      if (child && child.exitCode == null && !child.killed) {
        await new Promise((resolve) => {
          const force = setTimeout(() => {
            this.killBridgeProcess(child, "SIGKILL", { force: true });
          }, 5000);
          const giveUp = setTimeout(resolve, 10_000);
          force.unref?.();
          giveUp.unref?.();
          child.once("close", () => {
            clearTimeout(force);
            clearTimeout(giveUp);
            resolve();
          });
          this.killBridgeProcess(child, "SIGTERM", { force: isWindows });
        });
      }
    }
    const error = new Error(reason);
    error.code = "DOUBAO_IDLE_TIMEOUT";
    error.safeToRetry = replaySafeTurn(active, released, toolAttempts);
    this.finishTurn(active, error);
  }

  async interruptGroup(groupId) {
    const reserved = this.dispatch.interrupt(groupId);
    const recovery = [...this.recoveries.values()].find((item) => item.groupId === String(groupId));
    recovery?.controller.abort();
    const active = this.activeByGroup.get(String(groupId));
    if (!active) return reserved || Boolean(recovery);
    active.cancelRequested = true;
    clearTimeout(active.timeout);
    clearTimeout(active.progressTimeout);
    try {
      await this.request(
        "turn/interrupt",
        { threadId: active.threadId, turnId: active.turnId },
        15_000
      );
    } catch {
      // 桥没应答就直接收口，避免这轮永远挂着
      this.finishTurn(active, new DoubaoTurnCancelledError());
      return true;
    }
    setTimeout(() => {
      if (!this.activeByTurn.has(active.turnId)) return;
      this.finishTurn(active, new DoubaoTurnCancelledError());
    }, 8000).unref?.();
    return true;
  }

  activeGroups() {
    return [...new Set([...this.activeByGroup.keys(), ...[...this.recoveries.values()].map((item) => item.groupId)])];
  }

  async listModels({ force = false } = {}) {
    const catalog = await this.listModelsCatalog({ force });
    return catalog.data;
  }

  async listModelsCatalog({ force = false } = {}) {
    const response = await this.requestWithAutoRestart("model/list", { force: Boolean(force) }, 35_000);
    const source = typeof response?.source === "string" ? response.source : "live";
    if (source === "live") {
      this.accountModels = new Set((response?.data || []).map((item) => item.model || item.id));
    }
    return {
      data: Array.isArray(response?.data) ? response.data : [],
      source,
      updatedAt: typeof response?.updatedAt === "string" ? response.updatedAt : null,
    };
  }

  async nativeSkills() {
    return this.requestWithAutoRestart("skills/list", {}, 25000);
  }

  async listLoadedThreads() {
    const response = await this.requestWithAutoRestart("thread/loaded/list", {}, 30_000);
    return (response?.data || []).map(String);
  }

  async deleteThread(threadId, { purgeProject = false, cwd = null, ephemeral = false, deletePersistent = false } = {}) {
    const id = String(threadId || "");
    if (!id) throw new Error("Doubao thread id is required");
    if (this.dispatch.hasThread(id) || this.activeByThread.has(id) || this.recoveries.has(id)) throw new Error(`Doubao thread ${id} still has a running turn`);
    return this.requestWithAutoRestart("thread/delete", {
      threadId: id,
      purgeProject: Boolean(purgeProject),
      cwd: cwd || undefined,
      ephemeral: Boolean(ephemeral),
      deletePersistent: Boolean(deletePersistent)
    }, 30_000);
  }

  async close() {
    this.dispatch.close();
    for (const recovery of this.recoveries.values()) recovery.controller.abort();
    for (const active of this.activeByTurn.values()) {
      this.finishTurn(active, new Error("Doubao client is shutting down"));
    }
    if (this.isChildAlive()) {
      try {
        await this.request("shutdown", {}, 5000);
      } catch {
        // 桥没回就硬杀
      }
    }
    const child = this.child;
    this.child = null;
    this.initialized = false;
    if (child?.pid && child.exitCode == null && child.signalCode == null) {
      // The shutdown RPC stops the ACP pool. Windows retains the hub cwd
      // until the bridge exits, even after taskkill has been dispatched.
      await new Promise(resolve => {
        const done = () => {
          clearTimeout(force);
          clearTimeout(limit);
          child.off("exit", done);
          resolve();
        };
        child.once("exit", done);
        const force = setTimeout(() => this.killBridgeProcess(child, "SIGKILL", { force: true }), 1500);
        const limit = setTimeout(done, 5000);
        if (isWindows) child.stdin?.end();
        else this.killBridgeProcess(child);
      });
    }
    // The child can disappear before replying to initialize or turn/start.
    // No pending RPC or partially received local HTTP call may delay quit.
    for (const pending of this.pendingRequests.values()) {
      clearTimeout(pending.timeout);
      pending.reject(new DoubaoTurnCancelledError());
    }
    this.pendingRequests.clear();
    const server = this.mcpGateway;
    if (server) await new Promise(resolve => {
      server.close(resolve);
      server.closeAllConnections?.();
    });
    this.mcpGateway = null;
    this.mcpEndpoint = null;
  }

  request(method, params, timeoutMs = 120_000) {
    return new Promise((resolve, reject) => {
      const child = this.child;
      if (!this.isChildAlive(child)) {
        reject(makeBridgeDisconnectedError(new Error("Doubao bridge is not running"), method));
        return;
      }
      this.lastRequestMethod = method;
      const id = String(this.nextRequestId++);
      const timeout = setTimeout(() => {
        this.pendingRequests.delete(id);
        const error = new Error(`Doubao bridge request timed out: ${method}`);
        error.code = "DOUBAO_BRIDGE_TIMEOUT";
        reject(error);
      }, timeoutMs);
      this.pendingRequests.set(id, { resolve, reject, timeout });
      const payload = `${JSON.stringify({ jsonrpc: "2.0", id: Number(id), method, params })}\n`;
      const failWrite = (error) => {
        const disconnected = makeBridgeDisconnectedError(error, method);
        this.handleProcessFailure(disconnected, child);
        if (this.pendingRequests.has(id)) {
          this.pendingRequests.delete(id);
          clearTimeout(timeout);
          reject(disconnected);
        }
      };
      try {
        child.stdin.write(payload, (writeError) => {
          if (writeError) failWrite(writeError);
        });
      } catch (error) {
        failWrite(error);
      }
    });
  }

  handleStdout(chunk) {
    this.buffer += chunk;
    for (;;) {
      const newline = this.buffer.indexOf("\n");
      if (newline < 0) return;
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      this.handleMessage(message);
    }
  }

  handleMessage(message) {
    if (this.dispatch.defer(message)) return;
    if (message.id != null && message.method == null) {
      const pending = this.pendingRequests.get(String(message.id));
      if (pending) {
        this.pendingRequests.delete(String(message.id));
        clearTimeout(pending.timeout);
        if (message.error) pending.reject(new Error(message.error.message || "Doubao bridge request failed"));
        else pending.resolve(message.result);
      }
      return;
    }

    if (message.method === "item/agentMessage/delta") {
      const params = message.params || {};
      const active = this.activeByTurn.get(String(params.turnId || ""));
      if (!active || String(params.threadId || "") !== active.threadId) return;
      const delta = String(params.delta || "");
      if (!delta) return;
      this.reportProgress(active, "text");
      this.touchTurn(active);
      active.text += delta;
      if (!active.qqToolContext?.liveMode && !(active.mcpActions || []).some((action) => action.kind === "message")) active.onDelta?.(delta, active.text);
      return;
    }

    if (message.method === "models/updated") {
      try {
        this.onModelsUpdated(message.params || {});
      } catch { /* ignore listener errors */ }
      return;
    }

    if (message.method === "turn/rebuilt") {
      const active = this.activeByTurn.get(String(message.params?.turnId || ""));
      if (active && active.threadId === message.params.threadId) {
        this.touchTurn(active);
        this.onTurnEvent({ type: "agent-session-rebuilt", groupId: active.groupId, threadId: active.threadId,
          message: "原豆包对话已删除，网关已在原工作区自动重建会话。" });
      }
      return;
    }

    if (message.method === "turn/progress") {
      const params = message.params || {};
      const active = this.activeByTurn.get(String(params.turnId || ""));
      if (active && String(params.threadId || "") === active.threadId) {
        this.touchTurn(active);
        this.reportProgress(active, params.stage || "response");
      }
      return;
    }

    if (message.method === "turn/toolAttempt") {
      const params = message.params || {};
      const active = this.activeByTurn.get(String(params.turnId || ""));
      if (active && String(params.threadId || "") === active.threadId) {
        if (!replaySafeTool(params.name)) active.sideEffectsPossible = true;
        if (!active.cancelRequested) {
          this.reportProgress(active, "tool", String(params.name || "Agent 工具"));
          this.touchTurn(active);
        }
      }
      return;
    }

    if (message.method === "turn/completed") {
      const params = message.params || {};
      const turnId = String(params.turn?.id || "");
      const active = this.activeByTurn.get(turnId);
      if (!active || String(params.threadId || "") !== active.threadId) return;
      // Interrupt acknowledgement, not a late completed event, owns timeout
      // cleanup and decides whether a replay is safe.
      if (active.timeoutInProgress) return;
      if (active.cancelRequested || params.turn?.status === "interrupted") {
        this.finishTurn(active, active.timeoutReason ? new Error(active.timeoutReason) : new DoubaoTurnCancelledError());
        return;
      }
      const status = params.turn?.status;
      if (status && status !== "completed") {
        this.finishTurn(active, new Error(`Doubao turn ${status}`));
        return;
      }
      if (active.qqToolContext?.requireRead && !active.qqToolContext.readCalled) {
        this.finishTurn(active, new Error("Doubao did not read the current QQ messages; pending messages were retained"));
        return;
      }
      if (active.qqToolContext?.requireSourceRead && !active.qqToolContext.sourceReadCalled) {
        this.finishTurn(active, new Error("Doubao did not read the subscribed source group through MCP; source messages were retained"));
        return;
      }
      if (active.qqToolContext?.failed) {
        this.finishTurn(active, new Error("A live QQ action failed; pending messages and delivery receipts were retained"));
        return;
      }
      const completedText = extractAgentText(params.turn);
      const queuedMessage = (active.mcpActions || []).find((action) => action.kind === "message");
      const replyText = queuedMessage ? queuedMessage.text : (active.text || completedText);
      const directives = (active.mcpActions || []).map((action) => action.directive).filter((directive) => !replyText.includes(directive));
      this.finishTurn(active, null, {
        text: [replyText, ...directives].filter(Boolean).join("\n").trim(),
        threadId: active.threadId,
        turnId: active.turnId,
      });
      return;
    }

    if (message.method === "error") {
      const params = message.params || {};
      const turnId = String(params.turnId || "");
      const active = turnId
        ? this.activeByTurn.get(turnId)
        : this.activeByThread.get(String(params.threadId || ""));
      if (!active || String(params.threadId || "") !== active.threadId || active.timeoutInProgress) return;
      const error = new Error(active.timeoutReason || params.error?.message || "Doubao bridge error");
      if (!active.cancelRequested && params.error?.code === "DOUBAO_TRANSIENT_UPSTREAM") {
        error.code = params.error.code;
        error.safeToRetry = replaySafeTurn(active, params.released, params.toolAttempts);
      }
      this.finishTurn(active, error);
    }
  }

  finishTurn(active, error = null, value = null) {
    if (!active || !this.activeByTurn.has(active.turnId)) return;
    clearTimeout(active.timeout);
    clearTimeout(active.progressTimeout);
    this.activeByTurn.delete(active.turnId);
    this.activeByThread.delete(active.threadId);
    this.activeByGroup.delete(active.groupId);
    this.diagnostics.finish(active.threadId, error);
    this.onTurnEvent({ type: "agent-finished", groupId: active.groupId, threadId: active.threadId });
    if (error) {
      active.reject(error);
    }
    else active.resolve(value);
  }

  handleProcessFailure(error, child = null, { force = false } = {}) {
    if (child && this.child !== child) return;
    const failedChild = child || this.child;
    this.child = null;
    this.initialized = false;
    if (failedChild) {
      const stillAlive = failedChild.exitCode == null && !failedChild.killed;
      this.killBridgeProcess(failedChild, force ? "SIGKILL" : "SIGTERM", { force: force || (isWindows && stillAlive) });
      if (!force && !isWindows && stillAlive) {
        const escalate = setTimeout(() => {
          this.killBridgeProcess(failedChild, "SIGKILL", { force: true });
        }, 5000);
        escalate.unref?.();
        failedChild.once?.("close", () => clearTimeout(escalate));
      }
    }
    const entries = [...this.pendingRequests.values()];
    this.pendingRequests.clear();
    for (const pending of entries) {
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
    for (const active of [...this.activeByTurn.values()]) this.finishTurn(active, error);
  }
}

function makeBridgeDisconnectedError(cause, method = null) {
  if (cause?.code === "DOUBAO_BRIDGE_DISCONNECTED") return cause;
  const detail = String(cause?.message || cause || "Doubao bridge disconnected");
  const suffix = method ? ` [${method}]` : "";
  const error = new Error(detail.includes("Doubao bridge") ? detail : `Doubao bridge disconnected${suffix}: ${detail}`);
  error.code = "DOUBAO_BRIDGE_DISCONNECTED";
  error.cause = cause;
  return error;
}

function extractAgentText(turn) {
  return (turn?.items || [])
    .filter((item) => item?.type === "agentMessage")
    .map((item) => String(item.text || ""))
    .join("");
}
