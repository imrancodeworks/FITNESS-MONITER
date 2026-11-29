import type { NextRequest } from "next/server";
import { admsGetRequest } from "@/lib/adms-handlers";

export const dynamic = "force-dynamic";

// Legacy path: requires ?SN= and ?pt=<push token>; refused (403) otherwise.
export function GET(req: NextRequest) {
  return admsGetRequest(req, null);
}
