import assert from "node:assert/strict";
import { test } from "node:test";
import { openBrowser } from "../dist/packages/harness/browser.js";

test("browser requires an explicit HTTP origin", async () => {
  for (const origin of ["file:///tmp", "about:blank", "https://user@example.org", "https://example.org/path"]) {
    await assert.rejects(openBrowser(origin), /HTTP/);
  }
});
