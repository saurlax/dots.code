import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import type { Command } from "commander";
import type { SettingsManager } from "@earendil-works/pi-coding-agent";

export function packageDir() {
  return join(homedir(), ".dots");
}

// Restrict managed sources to registry names and credential-free Git URLs.
const npm = /^npm:((?:@[\w-][\w.-]*\/)?[a-z0-9][\w.-]*)(?:@[\w~^][\w.+~-]*)?$/i;
const git = /^(?:git:|(?:git:)?https:\/\/)[\w-]+(?:\.[\w-]+)+(?:\/[\w-][\w.-]*){2,}(?:@[\w][\w./-]*)?$/;

function sourcePath(input: string, cwd: string) {
  if (isAbsolute(input)) return resolve(input);
  if (npm.test(input) || (git.test(input) && !input.includes(".."))) return input;
  if (!input.trim() || /^[a-z][\w+.-]*:/i.test(input)) {
    throw new Error("Use npm:name[@version], git:host/owner/repo[@ref], an HTTPS Git URL or a local path.");
  }
  return resolve(cwd, input);
}

function checkSettings(settings: SettingsManager) {
  const [failure] = settings.drainErrors();
  if (failure) throw new Error("Cannot read or save ~/.dots/settings.json.", { cause: failure.error });
}

async function packages() {
  const { DefaultPackageManager, SettingsManager } = await import("@earendil-works/pi-coding-agent");
  const agentDir = packageDir();
  const settingsManager = SettingsManager.create(agentDir, agentDir, { projectTrusted: false });
  checkSettings(settingsManager);
  const manager = new DefaultPackageManager({ cwd: agentDir, agentDir, settingsManager, commandOutput: "capture" });
  const configured = (settingsManager.getGlobalSettings().packages ?? []).map(entry => {
    const source = sourcePath(typeof entry === "string" ? entry : entry.source, agentDir);
    const name = npm.exec(source)?.[1];
    // Pi's user-scope npm lookup can fall back to a global installation.
    const path = name ? join(agentDir, "npm", "node_modules", name) : manager.getInstalledPath(source, "user");
    return { source, path: path && existsSync(path) ? path : undefined };
  });
  return { manager, settingsManager, configured };
}

export async function installedResources() {
  const { manager, configured } = await packages();
  // Only local paths reach resolution. A missing package never triggers a network install.
  const resources = await manager.resolveExtensionSources(configured.flatMap(item => item.path ?? []));
  const enabled = (items: typeof resources.extensions) => items.filter(item => item.enabled).map(item => item.path);
  return {
    additionalExtensionPaths: enabled(resources.extensions),
    additionalSkillPaths: enabled(resources.skills),
    additionalPromptTemplatePaths: enabled(resources.prompts),
    additionalThemePaths: enabled(resources.themes),
  };
}

async function change(action: "install" | "remove", input: string) {
  const cwd = process.cwd();
  const source = sourcePath(input, cwd);
  const { manager, settingsManager, configured } = await packages();
  if (action === "remove" && !configured.some(item => item.source === source)) {
    throw new Error("Package not installed. Use dots list to see registered sources.");
  }
  if (git.test(source) && (process.env.GIT_DIR || process.env.GIT_WORK_TREE)) {
    throw new Error("Unset GIT_DIR and GIT_WORK_TREE before managing Git packages.");
  }
  // Pi passes an explicit prefix to npm, but its subprocess also inherits the CLI working directory.
  await mkdir(packageDir(), { recursive: true, mode: 0o700 });
  process.chdir(packageDir());
  try {
    if (action === "install") await manager.installAndPersist(source);
    else await manager.removeAndPersist(source);
    await settingsManager.flush();
    checkSettings(settingsManager);
  } catch (error) {
    // Captured npm and Git output can contain credential-bearing URLs.
    if (error instanceof Error && /failed with code/.test(error.message)) {
      throw new Error("Package " + action + " failed. Check the package source and local npm or Git configuration.");
    }
    throw error;
  } finally {
    process.chdir(cwd);
  }
  console.log(action === "install" ? "Installed" : "Removed", source);
}

export function registerPackages(program: Command) {
  program.command("install <source>").description("Install and trust a Pi package with host privileges in ~/.dots")
    .action((source: string) => change("install", source));
  program.command("remove <source>").description("Remove a registered dots.code package")
    .action((source: string) => change("remove", source));
  program.command("list").description("List trusted dots.code packages")
    .action(async () => {
      const { configured } = await packages();
      for (const { source, path } of configured) console.log(source + (path ? "" : " (missing)"));
      if (!configured.length) console.log("No packages installed.");
    });
}
