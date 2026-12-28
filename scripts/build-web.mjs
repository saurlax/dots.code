import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

const root = fileURLToPath(new URL("../", import.meta.url));
const web = join(root, "apps/web");
const target = join(root, "apps/cli/web-assets.json");
const hash = createHash("sha256").update(readFileSync(import.meta.filename)).update(readFileSync(join(root, "pnpm-lock.yaml")));
for (const entry of readdirSync(web, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const file = join(entry.parentPath, entry.name);
  if (!/[\\/](?:\.next|out|node_modules)[\\/]/.test(file)) hash.update(file).update(readFileSync(file));
}
const brand = ["mark.svg", "logo.svg", "favicon.svg"].map(name => {
  const svg = readFileSync(join(root, "assets/brand", name));
  hash.update(svg);
  return ["/" + name, gzipSync(svg).toString("base64")];
});
const version = hash.digest("hex");
if (existsSync(target) && JSON.parse(readFileSync(target, "utf8")).version === version) process.exit(0);

execFileSync(process.execPath, [createRequire(import.meta.url).resolve("next/dist/bin/next"), "build", "apps/web", "--webpack"], {
  cwd: root, stdio: "inherit", env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
});

// Only serve the exported page and build assets. Never resolve a request against the host filesystem.
const out = join(web, "out");
const files = Object.fromEntries(brand);
for (const file of readdirSync(out, { recursive: true })) {
  const url = "/" + file.replaceAll("\\", "/");
  if (url !== "/index.html" && !/^\/_next\/static\/.*\.(js|css)$/.test(url)) continue;
  files[url === "/index.html" ? "/" : url] = gzipSync(readFileSync(join(out, file))).toString("base64");
}
if (!files["/"]) throw new Error("Next.js did not export the Web UI.");
const temp = target + "." + process.pid;
writeFileSync(temp, JSON.stringify({ version, files }));
renameSync(temp, target);
