import type { NextRequest } from "next/server";
import { admsDeviceCmd } from "@/backend/adms-handlers";

export const dynamic = "force-dynamic";

// Legacy path: requires ?SN= and ?pt=<push token>; refused (403) otherwise.
export function POST(req: NextRequest) {
  return admsDeviceCmd(req, null);
}
