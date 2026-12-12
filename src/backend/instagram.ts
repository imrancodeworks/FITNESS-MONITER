import { prisma } from "@/backend/prisma";
import { getGymSetting } from "@/backend/gym-settings";
import { decryptSecret } from "@/backend/crypto";

export interface InstagramPostRoiRow {
  id: string;
  title: string | null;
  postUrl: string;
  externalPostId: string | null;
  postedAt: Date;
  views: number;
  likes: number;
  comments: number;
  sourceType: string;
  lastSyncedAt: Date | null;
  leadsCount: number;
  convertedCount: number;
  totalRevenue: number | null;
}

export async function getInstagramPostsRoi(
  gymId: string,
  page: number = 1,
  pageSize: number = 50
): Promise<{ rows: InstagramPostRoiRow[]; totalCount: number; page: number; pageSize: number }> {
  const take = Math.min(Math.max(pageSize, 1), 100);
  const skip = (Math.max(page, 1) - 1) * take;

  const totalCount = await prisma.instagramPost.count({
    where: { gymId },
  });

  const rawRows = await prisma.$queryRaw<
    {
      id: string;
      title: string | null;
      postUrl: string;
      externalPostId: string | null;
      postedAt: Date;
      views: number;
      likes: number;
      comments: number;
      sourceType: string;
      lastSyncedAt: Date | null;
      leadsCount: number | bigint;
      convertedCount: number | bigint;
      totalRevenue: number | string | null;
    }[]
  >`
    SELECT 
      p.id,
      p.title,
      p."postUrl",
      p."externalPostId",
      p."postedAt",
      p.views,
      p.likes,
      p.comments,
      p."sourceType",
      p."lastSyncedAt",
      COUNT(DISTINCT l.id)::int AS "leadsCount",
      COUNT(DISTINCT l."convertedMemberId")::int AS "convertedCount",
      COALESCE((
        SELECT SUM(pay.amount)
        FROM "Payment" pay
        WHERE pay."gymId" = p."gymId"
          AND pay."isReversed" = false
          AND pay."memberId" IN (
            SELECT sub_l."convertedMemberId"
            FROM "Lead" sub_l
            WHERE sub_l."instagramPostId" = p.id
              AND sub_l."gymId" = p."gymId"
              AND sub_l."convertedMemberId" IS NOT NULL
          )
      ), 0)::float AS "totalRevenue"
    FROM "InstagramPost" p
    LEFT JOIN "Lead" l ON l."instagramPostId" = p.id AND l."gymId" = p."gymId"
    WHERE p."gymId" = ${gymId}
    GROUP BY p.id
    ORDER BY p."postedAt" DESC
    LIMIT ${take} OFFSET ${skip}
  `;

  const rows: InstagramPostRoiRow[] = rawRows.map((r) => ({
    id: r.id,
    title: r.title,
    postUrl: r.postUrl,
    externalPostId: r.externalPostId,
    postedAt: new Date(r.postedAt),
    views: Number(r.views || 0),
    likes: Number(r.likes || 0),
    comments: Number(r.comments || 0),
    sourceType: r.sourceType,
    lastSyncedAt: r.lastSyncedAt ? new Date(r.lastSyncedAt) : null,
    leadsCount: Number(r.leadsCount || 0),
    convertedCount: Number(r.convertedCount || 0),
    totalRevenue: Number(r.totalRevenue || 0),
  }));

  return {
    rows,
    totalCount,
    page,
    pageSize: take,
  };
}

export type InstagramSyncResult =
  | { status: "UNCONFIGURED"; message: string }
  | { status: "SUCCESS"; count: number; message: string }
  | { status: "ERROR"; message: string };

/**
 * Syncs posts from Instagram Graph API for gyms that configured an Instagram
 * Business Account ID and access token. Degrades cleanly to UNCONFIGURED when not set.
 */
export async function syncInstagramGraphApi(gymId: string): Promise<InstagramSyncResult> {
  const [businessAccountId, encryptedToken] = await Promise.all([
    getGymSetting(gymId, "instagramBusinessAccountId"),
    getGymSetting(gymId, "instagramAccessToken"),
  ]);

  if (!businessAccountId?.trim() || !encryptedToken?.trim()) {
    return {
      status: "UNCONFIGURED",
      message: "Instagram Business Account ID or Access Token is not configured in Settings.",
    };
  }

  const accessToken = decryptSecret(encryptedToken.trim());
  if (!accessToken) {
    return {
      status: "UNCONFIGURED",
      message: "Could not decrypt Instagram Access Token. Please re-enter it in Settings.",
    };
  }

  try {
    const url = `https://graph.facebook.com/v19.0/${encodeURIComponent(
      businessAccountId.trim()
    )}/media?fields=id,caption,permalink,timestamp,like_count,comments_count&access_token=${encodeURIComponent(
      accessToken
    )}`;

    const res = await fetch(url, { headers: { Accept: "application/json" } });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      return {
        status: "ERROR",
        message: errBody?.error?.message || `Instagram API returned status ${res.status}.`,
      };
    }

    const json = await res.json();
    const items = Array.isArray(json?.data) ? json.data : [];

    let synced = 0;
    const now = new Date();

    for (const item of items) {
      if (!item.id || !item.permalink) continue;
      const externalPostId = String(item.id);
      const postUrl = String(item.permalink);
      const title = item.caption ? String(item.caption).slice(0, 100) : null;
      const postedAt = item.timestamp ? new Date(item.timestamp) : now;
      const likes = Number(item.like_count) || 0;
      const comments = Number(item.comments_count) || 0;

      await prisma.instagramPost.upsert({
        where: {
          gymId_externalPostId: {
            gymId,
            externalPostId,
          },
        },
        create: {
          gymId,
          externalPostId,
          postUrl,
          title,
          postedAt,
          likes,
          comments,
          views: 0,
          sourceType: "GRAPH_API",
          lastSyncedAt: now,
        },
        update: {
          postUrl,
          title: title ?? undefined,
          likes,
          comments,
          lastSyncedAt: now,
        },
      });
      synced++;
    }

    return {
      status: "SUCCESS",
      count: synced,
      message: `Successfully synced ${synced} posts from Instagram.`,
    };
  } catch (err) {
    return {
      status: "ERROR",
      message: err instanceof Error ? err.message : "Failed to connect to Instagram Graph API.",
    };
  }
}
