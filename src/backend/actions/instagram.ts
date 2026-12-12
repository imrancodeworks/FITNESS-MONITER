"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/backend/prisma";
import { requireCapability } from "@/backend/auth-guard";
import { getCurrentGymId } from "@/backend/gym";
import { writeAudit } from "@/backend/audit";
import { assertFeatureForAction } from "@/backend/feature-flags";
import { syncInstagramGraphApi, type InstagramSyncResult } from "@/backend/instagram";

const createPostSchema = z.strictObject({
  title: z.string().trim().max(100).optional().nullable(),
  postUrl: z.string().trim().url("Please enter a valid Instagram URL (e.g. https://www.instagram.com/p/...)"),
  views: z.coerce.number().int().min(0, "Views cannot be negative").default(0),
  likes: z.coerce.number().int().min(0, "Likes cannot be negative").default(0),
  comments: z.coerce.number().int().min(0, "Comments cannot be negative").default(0),
  postedAt: z.string().optional().nullable(),
});

export interface CreatePostState {
  ok?: boolean;
  error?: string;
  fieldErrors?: Partial<Record<"title" | "postUrl" | "views" | "likes" | "comments", string>>;
}

export async function createInstagramPostAction(
  _prev: CreatePostState,
  formData: FormData
): Promise<CreatePostState> {
  const ctx = await requireCapability("desk.operate");
  const gymId = await getCurrentGymId();
  await assertFeatureForAction(gymId, "instagram_roi");

  const raw = {
    title: formData.get("title") ? String(formData.get("title")) : null,
    postUrl: String(formData.get("postUrl") || ""),
    views: formData.get("views") ?? 0,
    likes: formData.get("likes") ?? 0,
    comments: formData.get("comments") ?? 0,
    postedAt: formData.get("postedAt") ? String(formData.get("postedAt")) : null,
  };

  const parsed = createPostSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path[0] as keyof CreatePostState["fieldErrors"];
    return {
      error: issue?.message || "Invalid post data",
      fieldErrors: field ? { [field]: issue?.message } : undefined,
    };
  }

  const { title, postUrl, views, likes, comments, postedAt: postedAtRaw } = parsed.data;
  const postedAt = postedAtRaw ? new Date(postedAtRaw) : new Date();

  const post = await prisma.$transaction(async (tx) => {
    const created = await tx.instagramPost.create({
      data: {
        gymId,
        title: title || null,
        postUrl,
        views,
        likes,
        comments,
        postedAt,
        sourceType: "MANUAL",
      },
    });

    await writeAudit(tx, {
      gymId,
      action: "INSTAGRAM_POST_CREATED",
      actor: { userId: ctx.userId, role: ctx.role },
      entity: "InstagramPost",
      entityId: created.id,
      after: {
        title,
        postUrl,
        views,
        likes,
        comments,
        sourceType: "MANUAL",
      },
    });

    return created;
  });

  revalidatePath("/marketing/instagram");
  return { ok: true };
}

export async function syncInstagramPostsAction(): Promise<InstagramSyncResult> {
  const ctx = await requireCapability("settings.manage");
  const gymId = await getCurrentGymId();
  await assertFeatureForAction(gymId, "instagram_roi");

  const result = await syncInstagramGraphApi(gymId);

  if (result.status === "SUCCESS") {
    await prisma.$transaction(async (tx) => {
      await writeAudit(tx, {
        gymId,
        action: "INSTAGRAM_POSTS_SYNCED",
        actor: { userId: ctx.userId, role: ctx.role },
        entity: "InstagramPost",
        entityId: gymId,
        after: {
          syncedCount: result.count,
        },
      });
    });
  }

  revalidatePath("/marketing/instagram");
  return result;
}
