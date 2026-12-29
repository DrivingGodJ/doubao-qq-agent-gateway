import { lstat, readFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

export async function viewImage(paths, index) {
  const file = Number.isSafeInteger(index) && index > 0 && paths?.[index - 1];
  if (!file) throw new Error("图片编号超出当前轮次");
  const meta = await lstat(file);
  if (!meta.isFile() || meta.size > 32 << 20) throw new Error("图片类型或大小不支持");
  let data;
  if (process.platform === "darwin" && meta.size > 1024 * 1024) {
    const dir = await mkdtemp(join(tmpdir(), "doubao-preview-"));
    try {
      const out = join(dir, "preview.jpg");
      await promisify(execFile)("/usr/bin/sips", ["-Z", "1600", "-s", "format", "jpeg", file, "--out", out], { timeout: 15000 });
      data = await readFile(out);
    } finally { await rm(dir, { recursive: true, force: true }); }
  } else data = await readFile(file);
  const mimeType = data.toString("hex", 0, 3) === "ffd8ff" ? "image/jpeg" :
    data.toString("hex", 0, 8) === "89504e470d0a1a0a" ? "image/png" :
    data.toString("ascii", 0, 3) === "GIF" ? "image/gif" :
    data.toString("ascii", 8, 12) === "WEBP" ? "image/webp" : "";
  if (!mimeType || data.length > 5 << 20) throw new Error("请使用不超过 5 MB 的 PNG、JPEG、GIF 或 WebP 预览图");
  return { content: [{ type: "image", mimeType, data: data.toString("base64") }] };
}
