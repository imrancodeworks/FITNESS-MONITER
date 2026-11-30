import { log } from "@/lib/logger";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { staffForRoute } from "@/lib/auth-guard";
import { getGymSetting } from "@/lib/gym-settings";
import { getCurrentGym } from "@/lib/gym";
import { renderReceiptHtml } from "@/lib/receipt";
import { shouldMaskPhones } from "@/lib/phone-mask";

/**
 * GST-compliant HTML receipt / tax invoice.
 * `?embed=1` renders without the toolbar for use inside the in-app preview.
 */
export async function GET(req: NextRequest, ctx: RouteContext<"/api/receipts/[id]">) {
  const auth = await staffForRoute("desk.operate");
  if (!auth.ok) return auth.response;

  const { id } = await ctx.params;
  const embed = req.nextUrl.searchParams.get("embed") === "1";

  try {
    const gym = await getCurrentGym();
    const payment = await prisma.payment.findFirst({
      where: { id, gymId: gym.id },
      include: {
        member: true,
        recordedBy: { select: { name: true } },
        ptPackage: { include: { trainer: { select: { name: true } } } },
        allocations: {
          include: { membership: { include: { plan: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
    });

    if (!payment) {
      return new NextResponse("Receipt not found", {
        status: 404,
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const footer = await getGymSetting(gym.id, "receiptFooter");
    const maskMemberPhone = await shouldMaskPhones(gym.id, auth.ctx.role);
    const html = renderReceiptHtml({
      gym,
      payment,
      footer: footer || `Thank you for training with ${gym.name}!`,
      embed,
      maskMemberPhone,
    });

    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "SAMEORIGIN",
        "Referrer-Policy": "strict-origin-when-cross-origin",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
      },
    });
  } catch (error) {
    log.error("api.receipts.id", "Receipt render error", error);
    return new NextResponse("Internal Server Error", {
      status: 500,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
}
