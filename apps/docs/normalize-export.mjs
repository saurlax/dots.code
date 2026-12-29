import { copyFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

// Next 16 on Windows exports nested segment files with backslashes where the router expects dots.
if (process.platform === "win32") {
  for (const path of readdirSync("out", { recursive: true })) {
    const index = path.indexOf("__next.");
    if (index < 0 || !path.endsWith(".txt")) continue;
    const flat = path.slice(0, index) + path.slice(index).replaceAll("\\", ".");
    if (flat !== path) copyFileSync(join("out", path), join("out", flat));
  }
}
