import type { ReactNode } from "react";
import { Provider } from "./provider";
import "./style.css";

export const metadata = {
  title: { default: "dots.code", template: "%s · dots.code" },
  description: "A community-built terminal coding assistant for Dots models.",
  icons: { icon: (process.env.NEXT_PUBLIC_BASE_PATH || "") + "/brand/favicon.svg" },
};

export default function Layout({ children }: { children: ReactNode }) {
  return <html lang="en" suppressHydrationWarning>
    <body className="flex min-h-screen flex-col"><Provider>{children}</Provider></body>
  </html>;
}
