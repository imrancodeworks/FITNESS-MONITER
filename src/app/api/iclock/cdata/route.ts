import type { NextRequest } from "next/server";
import { admsCdataGet, admsCdataPost } from "@/backend/adms-handlers";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Legacy /iclock/cdata path: requires ?SN= and ?pt=<push token>; refused (403) otherwise.
// Devices should use /adms/<push-token>/iclock/cdata instead.
export function GET(req: NextRequest) {
  return admsCdataGet(req, null);
}

export function POST(req: NextRequest) {
  return admsCdataPost(req, null);
}
