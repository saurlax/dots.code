import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { link, lstat, open, readdir, realpath, rename, stat, unlink } from "node:fs/promises";
import { isAbsolute, join, matchesGlob, relative, resolve, sep } from "node:path";
import type { AgentTool } from "@earendil-works/pi-agent-core";
import { obj, opt, str } from "@earendil-works/pi-schema";
import { snapshotFiles } from "./files.js";

export type Access = { roots: string[]; mode: "read" | "write" | "shell"; ptc?: boolean; ptcReadOnly?: boolean };

const blocked = /^(?:\.env(?:\..*)?|\.dots|\.git|\.ssh|node_modules)$/i;
const reserved = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;

function restricted(part: string) {
  return blocked.test(part) || (process.platform === "win32" && (reserved.test(part) || /[. ]$/.test(part)));
}

function result(text: string, path?: string) {
  return { content: [{ type: "text" as const, text }], details: { path } };
}

export async function projectTools(root: string, access: Access) {
  const roots = await Promise.all(access.roots.map(async entry => {
    const dir = await realpath(resolve(root, entry));
    if (dir.split(sep).some(restricted)) throw new Error("Restricted project directory.");
    if (!(await stat(dir)).isDirectory()) throw new Error("Expected a project directory.");
    return dir;
  }));
  if (!roots.length || !["read", "write", "shell"].includes(access.mode)) throw new Error("Invalid project access.");

  async function locate(path: string, create = false) {
    const target = resolve(roots[0], path);
    for (const dir of roots) {
      const name = relative(dir, target);
      if (!name || isAbsolute(name) || name.split(sep)[0] === ".." || name.includes(":")) continue;
      if (await realpath(dir) !== dir) throw new Error("Project root changed.");
      let current = dir;
      for (const part of name.split(sep)) {
        if (restricted(part)) throw new Error("Restricted project path.");
        current = join(current, part);
        const info = await lstat(current).catch(error => {
          if (create && current === target && error.code === "ENOENT") return;
          throw error;
        });
        if (info?.isSymbolicLink() || (info && (current === target
          ? !info.isFile() || info.nlink > 1 : !info.isDirectory()))) {
          throw new Error("Expected a regular project file without links.");
        }
      }
      if (process.platform === "win32" && name.includes("~")) {
        const canonical = await realpath(target).catch(error => {
          if (create && error.code === "ENOENT") return realpath(join(target, ".."));
          throw error;
        });
        if (canonical.split(sep).some(restricted)) throw new Error("Restricted project path.");
      }
      return { dir, target, name: name.split(sep).join("/") };
    }
    throw new Error("Path outside the authorized project directories.");
  }

  async function read(path: string) {
    const { dir, target, name } = await locate(path);
    const [snapshot] = await snapshotFiles(dir, [target]);
    return snapshot.execute("read", { path: name });
  }

  async function* files(dir: string, pattern: string, signal?: AbortSignal): AsyncGenerator<string> {
    async function* walk(folder: string): AsyncGenerator<string> {
      if (await realpath(folder) !== folder) throw new Error("Project directory changed.");
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        signal?.throwIfAborted();
        if (restricted(entry.name) || entry.isSymbolicLink()) continue;
        const path = join(folder, entry.name);
        if (entry.isDirectory()) yield* walk(path);
        else if (entry.isFile() && matchesGlob(relative(dir, path), pattern)) yield path;
      }
    }
    yield* walk(dir);
  }

  async function find(pattern: string, query?: string, signal?: AbortSignal) {
    const matches: string[] = [];
    for (const dir of roots) {
      for await (const path of files(dir, pattern, signal)) {
        if (query === undefined) matches.push(path);
        else {
          const info = await lstat(path);
          if (info.size > 65536 || info.nlink > 1) continue;
          const response = await read(path).catch(error => {
            if (error.code === "ERR_ENCODING_INVALID_ENCODED_DATA" || error.message === "Expected UTF-8 text up to 64 KiB.") return;
            throw error;
          });
          if (!response) continue;
          const content = response.content[0];
          if (content.type !== "text") continue;
          for (const [i, line] of content.text.split(/\r?\n/).entries()) {
            if (line.includes(query)) matches.push(path + ":" + (i + 1) + ": " + line.slice(0, 300));
            if (matches.length === 100) break;
          }
        }
        if (matches.length === 100) return result(matches.join("\n") + "\n[limit reached]");
      }
    }
    return result(matches.join("\n"));
  }

  const tools: AgentTool<any>[] = [
    { name: "read", label: "Read", parameters: obj({ path: str() }),
      description: "Read a UTF-8 project file up to 64 KiB. Paths resolve from the first directory. Allowed roots: " + JSON.stringify(roots.length === 1 ? ["."] : roots),
      execute: (_, { path }) => read(path) },
    { name: "glob", label: "Glob", parameters: obj({ pattern: str() }),
      description: "Find up to 100 project files by relative glob, e.g. **/*.ts.",
      execute: (_, { pattern }, signal) => find(pattern, undefined, signal) },
    { name: "search", label: "Search", parameters: obj({ query: str(), pattern: opt(str()) }),
      description: "Search UTF-8 project files up to 64 KiB for literal text. Optional relative glob. Up to 100 hits.",
      execute: (_, { pattern, query }, signal) => find(pattern ?? "**/*", query, signal) },
  ];
  if (access.mode !== "read") tools.push(
    { name: "write", executionMode: "sequential", label: "Write", parameters: obj({ path: str(), content: str() }),
      description: "Create a new UTF-8 file in an existing project directory. Use edit for existing files.",
      async execute(_, { path, content }, signal) {
        const { target } = await locate(path, true);
        const temporary = target + "." + randomUUID() + ".tmp";
        const file = await open(temporary, "wx");
        try {
          try {
            await file.writeFile(content, { signal });
          } finally {
            await file.close();
          }
          signal?.throwIfAborted();
          await link(temporary, target);
        } finally {
          await unlink(temporary);
        }
        return result("Created " + path, path);
      } },
    { name: "edit", executionMode: "sequential", label: "Edit", parameters: obj({ path: str(), oldText: str(), newText: str() }),
      description: "Replace a unique nonempty literal string in a project file.",
      async execute(_, { path, oldText, newText }, signal) {
        const { target } = await locate(path);
        const content = (await read(path)).content[0];
        if (content.type !== "text" || !oldText || !content.text.includes(oldText) ||
            content.text.indexOf(oldText) !== content.text.lastIndexOf(oldText)) {
          throw new Error("Expected one match for oldText.");
        }
        const temporary = target + "." + randomUUID() + ".tmp";
        const file = await open(temporary, "wx", (await stat(target)).mode);
        try {
          try {
            await file.writeFile(content.text.replace(oldText, () => newText), { signal });
          } finally {
            await file.close();
          }
          signal?.throwIfAborted();
          await rename(temporary, target);
        } catch (error) {
          await unlink(temporary);
          throw error;
        }
        return result("Edited " + path, path);
      } },
  );
  if (access.mode === "shell") tools.push({
    name: "bash", executionMode: "sequential", label: "Shell", parameters: obj({ command: str() }),
    description: "Run a host shell command in the primary directory using " + (process.platform === "win32" ? "cmd.exe" : "/bin/sh"),
    async execute(_, { command }, signal) {
      const timeout = AbortSignal.timeout(30000);
      const stop = signal ? AbortSignal.any([signal, timeout]) : timeout;
      stop.throwIfAborted();
      const windows = process.platform === "win32";
      const child = spawn(command, { shell: true, cwd: roots[0], detached: !windows, windowsHide: true });
      child.stdin.end();
      return new Promise<ReturnType<typeof result>>((resolve, reject) => {
        const chunks: Buffer[] = [];
        let size = 0;
        let stopped = false;
        function terminate() {
          if (stopped || !child.pid) return;
          stopped = true;
          if (windows) {
            const killer = spawn("taskkill.exe", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
            killer.on("error", () => child.kill());
          } else {
            try { process.kill(-child.pid, "SIGKILL"); }
            catch (error: any) { if (error.code !== "ESRCH") reject(error); }
          }
        }
        stop.addEventListener("abort", terminate, { once: true });
        for (const pipe of [child.stdout, child.stderr]) pipe.on("data", chunk => {
          size += chunk.length;
          if (size > 65536) terminate();
          else chunks.push(chunk);
        });
        child.once("error", reject);
        child.once("close", code => {
          stop.removeEventListener("abort", terminate);
          const output = Buffer.concat(chunks).toString();
          if (stopped) reject(new Error((stop.aborted ? "Shell aborted" : "Output limit exceeded") + ". Effects unknown."));
          else if (code !== 0) reject(new Error("Shell exited " + code + ": " + output));
          else resolve(result(output));
        });
      });
    },
  });
  return tools;
}
