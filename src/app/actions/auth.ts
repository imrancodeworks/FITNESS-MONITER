"use server";

import { destroySession } from "@/lib/session";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { ACTIVE_GYM_COOKIE } from "@/lib/auth-guard";

export async function logout() {
  await destroySession();
  (await cookies()).delete(ACTIVE_GYM_COOKIE);
  redirect("/login");
}
