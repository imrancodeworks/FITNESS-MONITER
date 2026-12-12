import { log } from "@/backend/logger";
import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/backend/prisma";
import { renderReceiptHtml } from "@/backend/receipt";
import { verifyReceiptToken } from "@/backend/receipt-link";
import { getGymSetting } from "@/backend/gym-settings";

/**
 * Public, member-facing receipt opened from a WhatsApp link.
 * Authorised by the HMAC signature in the token — no staff session needed.
 */
export async function GET(_req: NextRequest, ctx: RouteContext<"/r/[token]">) {
  const { token } = await ctx.params;

  let paymentId: string | null;
  try {
    paymentId = verifyReceiptToken(decodeURIComponent(token));
  } catch (error) {
    log.error("r.token", "Receipt link verification unavailable", error);
    return new NextResponse("Receipt links are not configured.", {
      status: 503,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  if (!paymentId) {
    return new NextResponse("Receipt not found", {
      status: 404,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex",
      },
    });
  }

  try {
    const payment = await prisma.payment.findUnique({
      where: { id: paymentId },
      include: {
        gym: true,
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
      return new NextResponse("Receipt not found", { status: 404, headers: { "X-Robots-Tag": "noindex" } });
    }

    // Footer of the gym that issued THIS payment — never another tenant's.
    const footer = await getGymSetting(payment.gymId, "receiptFooter");
    const html = renderReceiptHtml({
      gym: payment.gym,
      payment,
      footer: footer || `Thank you for training with ${payment.gym.name}!`,
      embed: false,
      variant: "public",
    });

    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Referrer-Policy": "no-referrer",
        "X-Robots-Tag": "noindex, nofollow",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      },
    });
  } catch (error) {
    log.error("r.token", "Public receipt render error", error);
    return new NextResponse("Internal Server Error", { status: 500 });
  }
}
