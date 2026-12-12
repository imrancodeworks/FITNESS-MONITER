"use client";

import { useTransition } from "react";
import { LogOut } from "lucide-react";
import { memberLogout } from "@/backend/actions/member-app";
import { clearMemberCaches } from "@/frontend/components/member/ServiceWorkerRegistration";

/** Signs out and wipes the offline copy of the member's pages from this phone. */
export default function MemberLogoutButton() {
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          await clearMemberCaches().catch(() => undefined);
          await memberLogout();
        })
      }
      className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-700 px-3 text-xs text-slate-300 hover:bg-slate-800 disabled:opacity-50"
    >
      <LogOut className="h-3.5 w-3.5" aria-hidden="true" /> Sign out
    </button>
  );
}
