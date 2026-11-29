import type { Metadata } from "next";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Member-facing pages (no staff chrome): kiosk check-in, tap-to-pay. */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="flex min-h-dvh w-full flex-col items-center px-4 py-8"
      style={{ backgroundImage: "radial-gradient(700px 400px at 50% -10%, rgb(6 182 212 / 0.16), transparent 70%)" }}
    >
      <div className="w-full max-w-md">{children}</div>
    </div>
  );
}
