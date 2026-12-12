"use server";

import { destroySession } from "@/backend/session";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { ACTIVE_GYM_COOKIE } from "@/backend/auth-guard";

export async function logout() {
  await destroySession();
  (await cookies()).delete(ACTIVE_GYM_COOKIE);
  redirect("/login");
}
