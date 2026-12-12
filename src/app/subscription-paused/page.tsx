import { logout } from "@/backend/actions/auth";

export const dynamic = "force-dynamic";

export default function SubscriptionPausedPage() {
  const supportEmail = process.env.SUPPORT_EMAIL?.trim();
  return <main className="grid min-h-dvh place-items-center bg-[#2C3E50] px-4 py-10 text-white">
    <section className="w-full max-w-xl rounded-3xl border border-white/10 bg-[#17212b] p-7 shadow-2xl sm:p-10">
      <p className="text-sm font-semibold tracking-widest text-[#FFC300]">SUBSCRIPTION PAUSED</p>
      <h1 className="mt-3 text-3xl font-bold">This gym account is temporarily unavailable</h1>
      <p className="mt-4 leading-7 text-white/70">Gym access is paused while the subscription is inactive. Contact your gym owner or platform administrator to restore service.</p>
      <p className="mt-4 text-sm text-white/60">{supportEmail ? <>Support: <a className="text-[#DAF7A6] underline" href={`mailto:${supportEmail}`}>{supportEmail}</a></> : "For help, contact your gym owner or platform administrator."}</p>
      {/* A form, not a <Link>: production prefetches visible links, and prefetching GET /logout signed people out on sight. */}
      <form action={logout}><button type="submit" className="mt-7 inline-flex rounded-xl bg-[#C70039] px-5 py-3 font-semibold text-white hover:bg-[#a90030]">Log out</button></form>
    </section>
  </main>;
}
