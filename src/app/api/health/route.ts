import { NextResponse } from "next/server";
import { prisma } from "@/backend/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const timeout = new Promise<never>((_, reject) => {
      const id = setTimeout(() => {
        clearTimeout(id);
        reject(new Error("Timeout"));
      }, 3000);
    });

    await Promise.race([prisma.$queryRaw`SELECT 1`, timeout]);

    return NextResponse.json(
      { status: "ok" },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  } catch {
    return NextResponse.json(
      { status: "error" },
      {
        status: 503,
        headers: {
          "Cache-Control": "no-store, no-cache, must-revalidate",
        },
      }
    );
  }
}
