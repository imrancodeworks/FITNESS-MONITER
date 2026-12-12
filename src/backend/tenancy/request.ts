import { headers } from "next/headers";
import { isActiveCompany, locate } from "@/backend/tenancy/registry";
import { verifyPayToken, verifyReceiptToken } from "@/backend/receipt-link";

const resolved = new WeakMap<object, Promise<string | null>>();

/** A signed link that does not verify names no company; the page itself then rejects it. */
function trusted(verify: () => string | null): string {
  try { return verify() ?? ""; } catch { return ""; }
}

async function resolve(h: Headers): Promise<string | null> {
  const path = h.get("x-app-pathname") ?? "";
  const query = new URLSearchParams(h.get("x-app-search") ?? "");
  const [, first = "", second = ""] = path.split("/");
  if (first === "super-admin") return null;
  if (first === "join") return locate("Gym", "slug", decodeURIComponent(second));
  if (first === "checkin") return locate("Gym", "id", decodeURIComponent(second));
  if (first === "p") return locate("Membership", "id", trusted(() => verifyPayToken(decodeURIComponent(second))));
  if (first === "r") return locate("Payment", "id", trusted(() => verifyReceiptToken(decodeURIComponent(second))));
  // Biometric devices name themselves by serial number; they authenticate inside the company.
  if (first === "adms" || first === "iclock" || path.startsWith("/api/iclock")) return locate("BiometricDevice", "serialNumber", query.get("SN") ?? query.get("sn") ?? "");
  if (path.startsWith("/api/hardware/")) return locate("BiometricDevice", "serialNumber", h.get("x-device-serial")?.trim() ?? "");

  let company: string | null | undefined;
  if (first === "m") {
    const { verifyMemberLink, getMemberSessionCompany } = await import("@/backend/member-auth");
    if (path === "/m/auth/link") return locate("Member", "id", trusted(() => verifyMemberLink(query.get("t") ?? "")));
    company = await getMemberSessionCompany();
  } else {
    const { verifySession } = await import("@/backend/session");
    company = (await verifySession())?.company;
  }
  return company && (await isActiveCompany(company)) ? company : null;
}

/** The company named by the current request; null outside a request (scripts and jobs say which). */
export async function requestCompany(): Promise<string | null> {
  let h: Headers;
  try {
    h = await headers();
  } catch (err) {
    // Next's own control-flow errors must pass through.
    if (err instanceof Error && /outside a request scope/.test(err.message)) return null;
    throw err;
  }
  let result = resolved.get(h);
  if (!result) {
    result = resolve(h);
    resolved.set(h, result);
  }
  return result;
}
