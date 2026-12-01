import { NextResponse } from "next/server";
import { clientIp } from "@/lib/client-ip";
import { requirePlatformAdmin } from "@/lib/platform-auth";
import { createPlatformGym, listPlatformGyms } from "@/lib/platform-governance";
import { platformApiError, platformNotFound, platformSameOrigin, readPlatformJson } from "@/lib/platform-http";
import { CreatePlatformGymSchema } from "@/lib/platform-schemas";

export async function GET(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const url = new URL(request.url);
  const tier = url.searchParams.get("planTier");
  const planTier = tier && ["STARTER", "GROWTH_PRO", "ENTERPRISE"].includes(tier) ? tier as "STARTER" | "GROWTH_PRO" | "ENTERPRISE" : undefined;
  const rawPage = Number(url.searchParams.get("page") ?? 1);
  const page = Number.isSafeInteger(rawPage) && rawPage > 0 ? Math.min(rawPage, 1_000_000) : 1;
  const result = await listPlatformGyms({ q: url.searchParams.get("q") ?? undefined, planTier, subscriptionStatus: url.searchParams.get("status") ?? undefined, page });
  return NextResponse.json(result, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const hidden = platformNotFound(request);
  if (hidden) return hidden;
  if (!platformSameOrigin(request)) return NextResponse.json({ ok: false, error: "Request rejected." }, { status: 403 });
  const admin = await requirePlatformAdmin();
  if (!admin) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  const parsed = CreatePlatformGymSchema.safeParse(await readPlatformJson(request));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Check the gym and manager details." }, { status: 400 });
  try {
    const gym = await createPlatformGym(parsed.data, admin, clientIp(request.headers));
    return NextResponse.json({ ok: true, gym }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return platformApiError(error, "Gym could not be created."); }
}
