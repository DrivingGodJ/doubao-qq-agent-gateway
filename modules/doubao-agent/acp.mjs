import { spawn, execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { existsSync } from "node:fs";
import { join } from "node:path";

const win = process.platform === "win32";
const local = join(homedir(), ".local", "bin", "doubao");
const windowsRunner = join(process.env.APPDATA || "", "npm", "node_modules", "@bytedance", "doubao-cli", "scripts", "run.cjs");
export const cli = process.env.DB_AGENT_CLI || (win && existsSync(windowsRunner) ? windowsRunner
  : existsSync(local) ? local : "doubao");
const nodeScript = /\.(?:c?js|mjs)$/iu.test(cli);
const program = nodeScript ? process.execPath : cli;
const argv = args => nodeScript ? [cli, ...args] : args;
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:DOUBAO_QQ_|DB_AGENT_)/iu.test(key)));
const options = { windowsHide: true, env: { ...env, PWD: process.cwd() } };

export async function runCli(args, json = true) {
  let output;
  try {
    output = (await promisify(execFile)(program, argv(args), { ...options, timeout: 20000, maxBuffer: 16 << 20 })).stdout;
  } catch (e) {
    throw Object.assign(new Error(e.code === "ENOENT" ? "请安装官方命令行 @bytedance/doubao-cli" :
      "豆包 CLI 执行失败，请检查登录状态、网络及版本（" + args[0] + "）"), { code: e.code });
  }
  if (!json) return output;
  const parsed = JSON.parse(output);
  if (parsed.subtype === "error") throw new Error("豆包 CLI 请求未成功");
  return parsed.result ?? parsed;
}

// Native ACP calls Always allow "bypass_permissions". This is the permission
// selector, not the separate unrestricted filesystem/network (-y) flag.
export const nativeMode = "bypass_permissions";

export function verifyMode(session) {
  const mode = session.modes?.currentModeId;
  const policy = session.configOptions?.find(c => c.id === "_permissions")?.currentValue;
  if ((mode && mode !== nativeMode) || (policy && policy !== "always_allow") || (!mode && !policy))
    throw new Error("豆包 CLI 未确认原生免审批模式，请检查 CLI 版本和账号设置。");
}

export class Acp {
  constructor(cwd, onUpdate) {
    this.next = 0;
    this.pending = new Map();
    this.fixed = {};
    this.process = spawn(program, argv(["acp", "serve", "-C", cwd, "--permission-mode", nativeMode]),
      { ...options, cwd, env: { ...options.env, PWD: cwd } });
    this.process.stderr.resume();
    this.process.on("error", e => this.close(e));
    this.process.on("exit", () => this.close());
    this.process.stdin.on("error", e => this.close(e));
    const lines = createInterface({ input: this.process.stdout, crlfDelay: Infinity });
    lines.on("line", line => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      const { id, method, params } = msg;
      if (method === "session/request_permission" && id != null) {
        // The normal CLI path never requests confirmation. Do not suspend a QQ
        // turn waiting for UI input if a future tool requires manual consent.
        this.send({ id, result: { outcome: { outcome: "cancelled" } } });
      } else if (method && id != null) {
        this.send({ id, error: { code: -32601, message: "Unsupported client request" } });
      } else if (method === "session/update") {
        // Replayed history can establish that the fixed instructions survived.
        // Never forward replayed deltas to the QQ turn.
        this.observeLoad?.(params);
        if (params?.update?.sessionUpdate === "context_compacted") this.fixed = {};
        if (this.turn && !this.turn.cancelled && params?.sessionId === this.turn.sessionId) onUpdate(this.turn, params.update);
      } else if (!method && this.pending.has(id)) {
        const entry = this.pending.get(id);
        this.pending.delete(id);
        clearTimeout(entry.timer);
        if (msg.error) entry.reject(Object.assign(new Error(msg.error.message), { code: msg.error.code }));
        else entry.resolve(msg.result);
      }
    });
    this.ready = this.request("initialize", { protocolVersion: 1, clientCapabilities: {},
      clientInfo: { name: "doubao-qq-gateway", version: "0.4.3" } });
  }
  send(payload) {
    if (!this.closed) this.process.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...payload }) + "\n");
  }
  request(method, params, timeout = 30000) {
    if (this.closed) return Promise.reject(new Error("豆包 ACP 已断开"));
    return new Promise((resolve, reject) => {
      const id = ++this.next;
      const timer = timeout && setTimeout(() => this.close(new Error(method + " 等待超时")), timeout);
      this.pending.set(id, { resolve, reject, timer });
      this.send({ id, method, params });
    });
  }
  close(error = new Error("豆包 ACP 已断开，待处理消息保留")) {
    if (this.closed) return;
    this.closed = true;
    for (const item of this.pending.values()) { clearTimeout(item.timer); item.reject(error); }
    this.pending.clear();
    this.process.stdin.end();
    this.process.kill();
    setTimeout(() => {
      if (this.process.exitCode == null && !this.process.signalCode) this.process.kill("SIGKILL");
    }, 3000).unref();
  }
}
