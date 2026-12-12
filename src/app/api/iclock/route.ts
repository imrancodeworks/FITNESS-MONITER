import type { NextRequest } from "next/server";
import { admsPing } from "@/backend/adms-handlers";

export const dynamic = "force-dynamic";

/** Base path ping used by some firmware to test reachability — authenticated like every ADMS call. */
export function GET(req: NextRequest) {
  return admsPing(req, null);
}
