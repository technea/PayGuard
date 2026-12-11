import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workspaceHtml = readFileSync(
  new URL("../public/security-workspace.html", import.meta.url),
  "utf8"
);

test("dashboard wallet scanner sends the walletAddress field expected by the API", () => {
  assert.match(
    workspaceHtml,
    /body:\s*JSON\.stringify\(\{\s*walletAddress:\s*query,\s*network:\s*'base'\s*\}\)/
  );
  assert.doesNotMatch(
    workspaceHtml,
    /body:\s*JSON\.stringify\(\{\s*address:\s*query,\s*network:\s*'base'\s*\}\)/
  );
});
