import { copyFileSync, mkdirSync } from "node:fs";
import { createMDX } from "fumadocs-mdx/next";

mkdirSync("public/brand", { recursive: true });
for (const file of ["logo.svg", "logo-dark.svg", "favicon.svg"]) {
  copyFileSync("../../assets/brand/" + file, "public/brand/" + file);
}

export default createMDX()({
  output: "export",
  trailingSlash: true,
  basePath: process.env.NEXT_PUBLIC_BASE_PATH || "",
  images: { unoptimized: true },
  devIndicators: false,
});
