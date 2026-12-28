import { open, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { obj, str } from "@earendil-works/pi-schema";

const parameters = obj({ path: str() });

export async function snapshotFiles(root: string, paths: string[]): Promise<AgentTool<typeof parameters>[]> {
  if (!paths.length) return [];
  const workspace = await realpath(root);
  const files = new Map<string, string>();
  for (const path of paths) {
    const target = await realpath(resolve(workspace, path));
    if (/[\\/]\.env$/i.test(target) || /[\\/]\.dots[\\/]auth\.json$/i.test(target)) {
      throw new Error("Cannot share dots.code credentials.");
    }
    const name = relative(workspace, target);
    if (isAbsolute(name) || name.split(sep)[0] === ".." || name.includes(":")) {
      throw new Error("File outside workspace.");
    }
    const file = await open(target, "r");
    try {
      const stat = await file.stat();
      if (!stat.isFile() || stat.size > 65536) throw new Error("Expected a file up to 64 KiB.");
      const bytes = Buffer.alloc(65537);
      const { bytesRead } = await file.read(bytes);
      const data = bytes.subarray(0, bytesRead);
      if (bytesRead > 65536 || data.includes(0)) throw new Error("Expected UTF-8 text up to 64 KiB.");
      files.set(name.split(sep).join("/"), new TextDecoder("utf8", { fatal: true, ignoreBOM: true }).decode(data));
    } finally {
      await file.close();
    }
  }
  return [{
    name: "read_file", label: "Read file", parameters,
    description: "Read an approved UTF-8 snapshot. Allowed paths: " + JSON.stringify([...files.keys()]),
    async execute(_, { path }) {
      const text = files.get(path);
      if (text === undefined) throw new Error("File unavailable. Use an approved path.");
      return { content: [{ type: "text", text }], details: { path } };
    },
  }];
}
