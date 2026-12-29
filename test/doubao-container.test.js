import test from "node:test";
import assert from "node:assert/strict";
import { inspectDoubaoContainer, createContainerGuard } from "../src/qq/doubao-container.js";
import { OneBotClient } from "../src/qq/onebot-client.js";
import { QqFileManager } from "../src/qq/file-manager.js";

const mac = { dockerContext: "colima-snowluma", dockerPath: "docker", container: "snowluma-doubao" };
const mounts = "1:true|volume:snowluma-doubao-qq-config:/app/.config|volume:snowluma-doubao-qq-data:/app/.local/share|volume:snowluma-doubao-data:/app/data|";
const probe = stdout => async () => ({ stdout: stdout + "\n" });

test("QQ only accepts the exact three volume mappings, in any Docker enumeration order", async () => {
  assert.equal(await inspectDoubaoContainer(mac, probe(mounts)), true);
  assert.equal(await inspectDoubaoContainer(mac, probe(mounts.replace("true", "false"))), false);
  const outputs = [
    mounts.replace("1:true", "0:true"), mounts.replace("volume:", "bind:"),
    mounts.replace("-doubao-", "-"), mounts.replace("/app/data", "/app/other"),
    mounts.split("|").slice(0, 3).join("|") + "|", mounts + "volume:snowluma-data:/other|"
  ];
  for (const output of outputs) await assert.rejects(inspectDoubaoContainer(mac, probe(output)), /挂载/u);
  await assert.rejects(inspectDoubaoContainer({ ...mac, container: "snowluma" }, probe(mounts)), /其他版本/u);
  const windows = { dockerPath: "wsl.exe", dockerContext: "wsl:DoubaoSnowLuma", container: "doubao-qq-snowluma" };
  assert.equal(await inspectDoubaoContainer(windows, async (exe, args) => {
    assert.equal(exe, "wsl.exe");
    assert.deepEqual(args.slice(0, 6), ["-d", "DoubaoSnowLuma", "-u", "root", "--", "docker"]);
    return { stdout: "windows:true|volume:doubao-qq-snowluma-data:/app/data|volume:doubao-qq-snowluma-config:/app/.config|volume:doubao-qq-snowluma-home:/app/.local/share|" };
  }), true);
});

test("mount failure blocks OneBot and staging cleanup before either can write, then retries", async () => {
  let probes = 0, sideEffects = 0;
  const verifyContainer = createContainerGuard(mac, async () => {
    probes++;
    return { stdout: probes < 3 ? mounts.replace("-doubao-data", "-data") : mounts };
  });
  const oneBot = new OneBotClient({ verifyContainer, fetchImpl: () => { sideEffects++; } });
  const files = new QqFileManager({ ...mac, verifyContainer, oneBot, execFileImpl: () => { sideEffects++; } });
  await assert.rejects(oneBot.getLoginInfo(), /挂载/u);
  await assert.rejects(files.init(), /挂载/u);
  assert.equal(sideEffects, 0);
  await Promise.all([verifyContainer(), verifyContainer()]);
  assert.equal(probes, 3);
});
