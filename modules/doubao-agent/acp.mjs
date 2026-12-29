import { spawn, execFile } from "node:child_process";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { homedir } from "node:os";
import { lstatSync, realpathSync, existsSync } from "node:fs";
import { join, dirname, resolve, relative, isAbsolute, sep } from "node:path";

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

function insideWorkspace(root, file) {
  if (typeof file !== "string" || !file || file.includes("\0")) return false;
  const target = resolve(root, file);
  const rel = relative(root, target);
  if (!rel || isAbsolute(rel) || rel.split(sep).includes("..")) return false;
  for (let part = target; part !== root; part = dirname(part)) {
    try {
      const stat = lstatSync(part);
      if (stat.isSymbolicLink() || (stat.isFile() && stat.nlink > 1)) return false;
    } catch (error) { if (error.code !== "ENOENT") return false; }
  }
  return realpathSync(root) === root;
}

// ACP may read files natively. Restrict approvals for writes and shell commands
// independently of the QQ tool server's own per-action checks.
export function approve(call, turn) {
  if (!turn || turn.cancelled || !call) return false;
  const title = String(call.title || "");
  const mcp = /^([^/]+?)\s+\/\s+([\w.-]+)$/u.exec(title);
  if (mcp) return turn.services.has(mcp[1]);
  if (turn.mode === "dangerFullAccess") return true;
  if (/^(Read|Glob|Grep|ViewImage|WebSearch|WebFetch|ToolSearch)$/iu.test(title)) return true;
  if (turn.mode !== "workspaceWrite" || !/^(Write|Edit|MultiEdit)$/iu.test(title)) return false;
  const input = call.rawInput || {};
  const files = [input.file_path ?? input.path, ...(call.locations || []).map(loc => loc.path)];
  try { return files.every(file => insideWorkspace(turn.cwd, file)); } catch { return false; }
}

export class Acp {
  constructor(cwd, onUpdate) {
    this.next = 0;
    this.pending = new Map();
    this.process = spawn(program, argv(["acp", "serve", "-C", cwd, "--permission-mode", "default",
      "--model", "seed-2-2-preview", "--effort", "low"]), { ...options, cwd, env: { ...options.env, PWD: cwd } });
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
        const valid = this.turn && params?.sessionId === this.turn.sessionId;
        const allowed = valid && approve(params?.toolCall, this.turn);
        if (valid) onUpdate(this.turn, { sessionUpdate: "tool_call", ...params?.toolCall });
        const option = params?.options?.find(o => o.kind === (allowed ? "allow_once" : "reject_once"));
        this.send({ id, result: { outcome: option ? { outcome: "selected", optionId: option.optionId } : { outcome: "cancelled" } } });
      } else if (method && id != null) {
        this.send({ id, error: { code: -32601, message: "Unsupported client request" } });
      } else if (method === "session/update") {
        // session/load replays past turns. Do not stream any of them.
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
