export const dynamic = "force-dynamic";

/** Mobile-first shell for the trainer portal (no desk sidebar). */
export default function TrainerLayout({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="min-h-dvh w-full px-4 py-6"
      style={{ backgroundImage: "radial-gradient(700px 400px at 50% -10%, rgb(6 182 212 / 0.14), transparent 70%)" }}
    >
      <div className="mx-auto w-full max-w-2xl">{children}</div>
    </div>
  );
}
