import { randomUUID, createHash } from "node:crypto";
import { mkdirSync, lstatSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const digest = value => createHash("sha256").update(value).digest("hex");

function atomicWrite(path, value) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const temp = path + "." + randomUUID() + ".tmp";
  writeFileSync(temp, JSON.stringify(value) + "\n", { flag: "wx", mode: 0o600 });
  renameSync(temp, path);
}

function read(path) {
  try { return JSON.parse(readFileSync(path, "utf8")); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

export class Bindings {
  constructor(path, account) {
    this.path = path;
    this.account = account;
    this.copy = join(dirname(path), "recovery", "acp-bindings.json");
    // Treat inconsistent copies as a failed transaction, never guess by cwd.
    const main = read(path);
    const copy = read(this.copy);
    if (main && copy && JSON.stringify(main) !== JSON.stringify(copy)) throw new Error("豆包会话绑定副本不一致，已暂停自动续接");
    this.entries = new Map(Object.entries(main ?? copy ?? {}));
    if (main || copy) this.flush();
  }
  flush() {
    const state = Object.fromEntries(this.entries);
    atomicWrite(this.copy, state);
    atomicWrite(this.path, state);
  }
  new(id, cwd, ephemeral) {
    if (this.entries.has(id)) throw new Error("重复的网关会话 ID");
    const canonical = realpathSync(cwd);
    if (lstatSync(cwd).isSymbolicLink()) throw new Error("工作区不能是符号链接");
    const entry = { id, account: this.account, cwd: canonical, path: resolve(cwd),
      marker: randomUUID(), ephemeral, sessionId: null, createdAt: new Date().toISOString() };
    this.entries.set(id, entry);
    this.flush();
    return entry;
  }
  get(id, cwd) {
    const record = this.entries.get(id);
    if (!record || record.id !== id) throw new Error("没有找到指定的豆包会话绑定，已保留待处理消息");
    if (record.account !== this.account) throw new Error("豆包账号和原会话不匹配，请切回原账号");
    const path = resolve(cwd || record.path);
    if (record.path !== path && path !== record.cwd) throw new Error("会话对应的工作目录不匹配");
    if (realpathSync(dirname(path)) !== dirname(record.cwd)) throw new Error("工作区根目录已变更");
    try {
      if (lstatSync(path).isSymbolicLink()) throw new Error("工作区不能是符号链接");
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      mkdirSync(path, { mode: 0o700 });
    }
    if (realpathSync(path) !== record.cwd) throw new Error("豆包会话工作目录校验失败");
    return record;
  }
  forget(id) {
    this.entries.delete(id);
    this.flush();
  }
}
