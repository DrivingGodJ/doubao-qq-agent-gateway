import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
import { buildDockerExecInvocation, parseWslDockerContext } from "./docker-command.js";

const docker = promisify(execFile);
const mac = {
  name: "snowluma-doubao",
  label: "local.doubao.qq-agent-gateway.owner",
  owner: "1",
  volumes: ["snowluma-doubao-data", "snowluma-doubao-qq-config", "snowluma-doubao-qq-data"]
};
const windows = {
  name: "doubao-qq-snowluma",
  label: "org.doubao.qq-gateway",
  owner: "windows",
  volumes: ["doubao-qq-snowluma-data", "doubao-qq-snowluma-config", "doubao-qq-snowluma-home"]
};
const destinations = ["/app/data", "/app/.config", "/app/.local/share"];

export function doubaoContainerSpec(dockerContext) {
  return parseWslDockerContext(dockerContext) ? windows : mac;
}

export async function inspectDoubaoContainer({ dockerPath, dockerContext, container }, run = docker) {
  const spec = doubaoContainerSpec(dockerContext);
  if (container !== spec.name) throw new Error("拒绝访问其他版本的 QQ 容器");
  const format = `{{if .Config.Labels}}{{index .Config.Labels "${spec.label}"}}{{end}}:{{.State.Running}}|{{range .Mounts}}{{.Type}}:{{.Name}}:{{.Destination}}|{{end}}`;
  const { command, args, options } = buildDockerExecInvocation({
    dockerPath, dockerContext, args: ["container", "inspect", "-f", format, container]
  });
  const { stdout } = await run(command, args, { ...options, timeout: 5000 });
  const [state, ...mounts] = stdout.trim().split("|");
  const expected = spec.volumes.map((name, i) => `volume:${name}:${destinations[i]}`);
  if (![spec.owner + ":true", spec.owner + ":false"].includes(state) ||
      mounts.pop() !== "" || mounts.length !== expected.length || !expected.every(m => mounts.includes(m))) {
    throw new Error("QQ 容器归属或数据卷挂载与豆包版不符，已拒绝操作");
  }
  return state === spec.owner + ":true";
}

// Share one probe within a burst of OneBot and attachment requests. Never cache failure.
export function createContainerGuard(connection, run) {
  let pending, validUntil = 0;
  return async function verifyContainer() {
    if (Date.now() < validUntil) return;
    pending ??= inspectDoubaoContainer(connection, run).then(running => {
      if (!running) throw new Error("豆包版 QQ 容器未运行");
      validUntil = Date.now() + 2000;
    }).finally(() => { pending = undefined; });
    await pending;
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , dockerPath, dockerContext, container] = process.argv;
  try {
    console.log(await inspectDoubaoContainer({ dockerPath, dockerContext, container }) ? "running" : "stopped");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
