import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { ZodType } from "zod";
import * as routeSchemas from "../src/backend/route-schemas";
import * as platformSchemas from "../src/backend/platform-schemas";
import { cashCloseInputSchema } from "../src/backend/cash-close";
import { freezeInputSchema } from "../src/backend/membership-freeze";
import { bodyMetricsSchema } from "../src/backend/task5";

/**
 * Contract gate: every server action and route handler must refuse fields it does
 * not define. Two layers:
 *  1. Static: every `z.object(...)` reachable from src/app (actions, route
 *     handlers, and the src/backend schemas they import) is strict. Open objects are
 *     allowed only for browser-defined WebAuthn credentials (ALLOW_OPEN_FILES, .passthrough()).
 *  2. Runtime: every exported request schema rejects a valid body plus one
 *     unknown field, and accepts the valid body.
 *  Plus: every route handler that reads a request body validates it with a schema.
 */

const ROOT = join(__dirname, "..");
const SRC = join(ROOT, "src");

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path, out);
    else if (/\.tsx?$/.test(name)) out.push(path);
  }
  return out;
}
const rel = (path: string) => relative(ROOT, path).split(sep).join("/");

/** Finds the index just after the parenthesis that closes the one opened at `open`. */
function closeParen(src: string, open: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = open; i < src.length; i += 1) {
    const ch = src[i];
    if (quote) {
      if (ch === "\\") i += 1;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") quote = ch;
    else if (ch === "/" && src[i + 1] === "/") i = src.indexOf("\n", i);
    else if (ch === "(") depth += 1;
    else if (ch === ")" && --depth === 0) return i + 1;
  }
  return src.length;
}

/** Each `z.object(` with what follows its closing parenthesis. */
export function zodObjects(src: string): Array<{ line: number; tail: string }> {
  const found: Array<{ line: number; tail: string }> = [];
  for (const match of src.matchAll(/\bz\.object\(/g)) {
    const end = closeParen(src, match.index! + match[0].length - 1);
    found.push({ line: src.slice(0, match.index).split("\n").length, tail: src.slice(end, end + 40).replace(/\s+/g, "") });
  }
  return found;
}

// Browser-defined WebAuthn credential parts (extensions, authenticatorAttachment…).
const ALLOW_OPEN_FILES = new Set(["src/app/super-admin/api/login/route.ts", "src/app/super-admin/api/passkeys/verify/route.ts"]);

const appFiles = walk(join(SRC, "app"));
const actionFiles = walk(join(SRC, "backend", "actions"));
const routeFiles = appFiles.filter((f) => /[\\/]route\.ts$/.test(f));
/** Backend and shared modules whose schemas actions or routes import. */
const libSchemaFiles = [...walk(join(SRC, "backend")), ...walk(join(SRC, "shared"))].filter((f) => !actionFiles.includes(f) && /\bz\.object\(|z\.strictObject\(/.test(readFileSync(f, "utf8")));

describe("Contract: request schemas refuse unknown fields", () => {
  it("every zod object in actions, route handlers and request-schema modules is strict", () => {
    const offenders: string[] = [];
    for (const file of [...actionFiles, ...routeFiles, ...libSchemaFiles]) {
      for (const { line, tail } of zodObjects(readFileSync(file, "utf8"))) {
        const where = `${rel(file)}:${line}`;
        if (tail.startsWith(".strict()")) continue;
        if (tail.startsWith(".passthrough()") && ALLOW_OPEN_FILES.has(rel(file))) continue;
        offenders.push(where);
      }
    }
    assert.deepEqual(offenders, [], `Use z.strictObject(...) (or .strict()) so unknown fields are refused:\n${offenders.join("\n")}`);
  });

  it("every route handler that reads a request body validates it with a schema", () => {
    const missing: string[] = [];
    for (const file of routeFiles) {
      const src = readFileSync(file, "utf8");
      const readsJson = /\b(req|request)\.json\(\)|readPlatformJson\(|readJsonBody\(/.test(src);
      if (readsJson && !/\.safeParse\(|\.parse\(/.test(src)) missing.push(rel(file));
      // A raw `body.<field>` read means a field was taken without passing through a schema.
      if (/\bbody\.[a-zA-Z]+/.test(src) && /\bconst body = await (req|request)\.json\(\)/.test(src)) missing.push(`${rel(file)} (reads body.* directly)`);
    }
    assert.deepEqual(missing, []);
  });

  const samples: Array<[string, ZodType, unknown]> = [
    ["KioskScanBody", routeSchemas.KioskScanBody, { session: "s".repeat(20), identifier: "A1-001" }],
    ["KioskPassBody", routeSchemas.KioskPassBody, { pass: "p".repeat(20) }],
    ["HardwarePunchBody", routeSchemas.HardwarePunchBody, { punches: [{ pin: "42", timestamp: "2026-12-04 07:15:00" }] }],
    ["WebAuthnAuthOptionsBody", routeSchemas.WebAuthnAuthOptionsBody, { gymId: "gym-1" }],
    ["WebAuthnAuthVerifyBody", routeSchemas.WebAuthnAuthVerifyBody, { gymId: "gym-1", challenge: "c".repeat(32), response: { id: "cred", type: "public-key", response: {} } }],
    ["WebAuthnRegisterOptionsBody", routeSchemas.WebAuthnRegisterOptionsBody, { memberId: "m-1" }],
    ["WebAuthnRegisterVerifyBody", routeSchemas.WebAuthnRegisterVerifyBody, { memberId: "m-1", challenge: "c".repeat(32), response: { id: "cred", type: "public-key", response: {} } }],
    ["PlatformPlanRuleSchema", platformSchemas.PlatformPlanRuleSchema, { reset: true }],
    ["CreatePlatformGymSchema", platformSchemas.CreatePlatformGymSchema, { name: "Probe Gym", slug: "probe-gym", ownerEmail: "probe@example.com", ownerName: "Probe Owner", password: "probe-password-1234", planTier: "STARTER", status: "TRIAL", endsOn: "2027-01-31" }],
    ["PlatformGymMutationSchema", platformSchemas.PlatformGymMutationSchema, { action: "tier", planTier: "ENTERPRISE" }],
    ["cashCloseInputSchema", cashCloseInputSchema, null],
    ["freezeInputSchema", freezeInputSchema, null],
    ["bodyMetricsSchema", bodyMetricsSchema, { heightCm: 170, weightKg: 70 }],
  ];

  for (const [name, schema, valid] of samples) {
    it(`${name} rejects an unknown field`, () => {
      if (valid !== null) assert.equal(schema.safeParse(valid).success, true, `${name} should accept its sample`);
      const base = valid && typeof valid === "object" ? valid : {};
      assert.equal(schema.safeParse({ ...base, __unexpected: "x" }).success, false);
    });
  }

  it("a nested hardware punch with an extra field is refused", () => {
    assert.equal(routeSchemas.HardwarePunchBody.safeParse({ punches: [{ pin: "42", timestamp: "2026-12-04 07:15:00", relay: "open" }] }).success, false);
  });

  it("oversized WebAuthn credentials are refused", () => {
    const huge = { gymId: "gym-1", challenge: "c".repeat(32), response: { id: "cred", type: "public-key", response: { blob: "x".repeat(20_000) } } };
    assert.equal(routeSchemas.WebAuthnAuthVerifyBody.safeParse(huge).success, false);
  });
});
