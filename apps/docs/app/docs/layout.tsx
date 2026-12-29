import type { ReactNode } from "react";
import { DocsLayout } from "fumadocs-ui/layouts/docs";
import { source } from "../../lib/source";
import { Brand, repository } from "../brand";

export default function Layout({ children }: { children: ReactNode }) {
  return <DocsLayout tree={source.pageTree} nav={{ title: <Brand/>, url: "/" }} githubUrl={repository}>
    {children}
  </DocsLayout>;
}
