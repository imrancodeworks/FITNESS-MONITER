import { NextResponse } from "next/server";
import { clientIp } from "@/backend/client-ip";
import { requirePlatformAdmin } from "@/backend/platform-auth";
import { createPlatformGym, listPlatformGyms } from "@/backend/platform-governance";
import { platformApiError, platformNotFound, platformSameOrigin, readPlatformJson } from "@/backend/platform-http";
import { CreatePlatformGymSchema } from "@/backend/platform-schemas";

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
  if (!parsed.success) {
    const names: Record<string, string> = { name: "gym name", slug: "slug (lowercase letters, numbers and hyphens)", ownerName: "manager name", ownerEmail: "manager email", password: "password (at least 12 characters)", endsOn: "expiry date" };
    const fields = [...new Set(parsed.error.issues.map((issue) => names[String(issue.path[0])] ?? "gym and manager details"))];
    return NextResponse.json({ ok: false, error: `Check the ${fields.join(", ")}.` }, { status: 400 });
  }
  try {
    const gym = await createPlatformGym(parsed.data, admin, clientIp(request.headers));
    return NextResponse.json({ ok: true, gym }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) { return platformApiError(error, "Gym could not be created."); }
}
