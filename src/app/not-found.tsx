import Link from "next/link";
import { log } from "@/lib/logger";

export default function NotFound() {
  log.warn("app.not-found", "Not found boundary rendered");
  return <main className="flex min-h-[70vh] flex-col items-center justify-center px-6 text-center"><p className="text-sm font-semibold uppercase tracking-[0.2em] text-brand-500">Fitness Monitoring</p><h1 className="mt-3 text-3xl font-bold">This page could not be found.</h1><p className="mt-2 text-sm text-muted-foreground">That page may have moved or the link may be out of date.</p><Link href="/" className="mt-6 rounded-md bg-brand-500 px-4 py-2 text-sm font-medium text-white">Return to dashboard</Link></main>;
}
