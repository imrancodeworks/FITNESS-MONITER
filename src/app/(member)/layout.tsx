import type { Metadata, Viewport } from "next";
import ServiceWorkerRegistration from "@/frontend/components/member/ServiceWorkerRegistration";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Member Pass",
  manifest: "/manifest.json",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "Member Pass", statusBarStyle: "black-translucent" },
  icons: {
    icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#0a0f1d",
  colorScheme: "dark",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

/** Installable member app shell (PWA). */
export default function MemberAppLayout({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="min-h-dvh w-full px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]"
      style={{ backgroundImage: "radial-gradient(700px 420px at 50% -10%, rgb(6 182 212 / 0.18), transparent 70%)" }}
    >
      <main className="mx-auto w-full max-w-md">{children}</main>
      <ServiceWorkerRegistration />
    </div>
  );
}
