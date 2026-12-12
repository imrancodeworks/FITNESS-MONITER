import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : [path]; });
/** Value imports only: `import type` is erased and never reaches the browser bundle. */
const imports = (file: string) => [...readFileSync(file, "utf8").matchAll(/^\s*(?:import|export)\s+(?!type\b)[^;'"]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]!);
const sources = (dir: string) => walk(dir).filter((p) => /\.tsx?$/.test(p));

describe("Folder boundaries: frontend / backend / shared", () => {
  it("shared code depends only on shared code", () => {
    const offenders = sources("src/shared").flatMap((file) => imports(file).filter((i) => !i.startsWith("@/shared/") && !i.startsWith("date-fns") && i !== "clsx" && i !== "tailwind-merge").map((i) => `${file}: ${i}`));
    assert.deepEqual(offenders, []);
  });

  it("browser code reaches the backend only through server actions", () => {
    const client = sources("src").filter((p) => /^\s*["']use client["']/.test(readFileSync(p, "utf8")));
    assert.ok(client.length > 20, "expected to find the client components");
    const offenders = client.flatMap((file) => imports(file).filter((i) => i.startsWith("@/backend/") && !i.startsWith("@/backend/actions/")).map((i) => `${file}: ${i}`));
    assert.deepEqual(offenders, []);
  });
});
