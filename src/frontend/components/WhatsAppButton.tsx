import { cn } from "@/shared/utils";

function WhatsAppGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
      <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.65.07-.3-.15-1.26-.46-2.4-1.48-.89-.79-1.49-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.61-.92-2.21-.24-.58-.49-.5-.67-.51h-.57c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.08c.15.2 2.1 3.2 5.08 4.49.71.31 1.26.49 1.69.63.71.23 1.36.2 1.87.12.57-.09 1.76-.72 2.01-1.41.25-.69.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35zM12.05 21.5h-.01a9.4 9.4 0 0 1-4.8-1.31l-.34-.2-3.57.94.95-3.48-.22-.36a9.4 9.4 0 0 1-1.44-5.02c0-5.2 4.23-9.43 9.44-9.43a9.37 9.37 0 0 1 6.67 2.77 9.37 9.37 0 0 1 2.76 6.67c0 5.2-4.24 9.43-9.44 9.43zm8.03-17.46A11.3 11.3 0 0 0 12.05.72C5.79.72.7 5.8.7 12.06c0 2 .52 3.95 1.52 5.67L.6 23.6l6.01-1.58a11.3 11.3 0 0 0 5.43 1.38h.01c6.26 0 11.35-5.09 11.35-11.34 0-3.03-1.18-5.88-3.32-8.02z" />
    </svg>
  );
}

/**
 * Opens WhatsApp (app or web) with a prefilled message via wa.me.
 * Renders a disabled chip when the member's phone number is not a valid
 * Indian mobile (href = null).
 */
export default function WhatsAppButton({
  href,
  label = "WhatsApp",
  size = "sm",
  className,
}: {
  href: string | null;
  label?: string;
  size?: "sm" | "md";
  className?: string;
}) {
  const base = cn(
    "inline-flex items-center justify-center gap-1.5 rounded-md font-semibold whitespace-nowrap transition-colors",
    size === "sm" ? "h-8 px-3 text-xs" : "h-10 px-4 text-sm",
    className,
  );

  if (!href) {
    return (
      <span
        className={cn(base, "cursor-not-allowed border border-slate-700 text-slate-500")}
        title="Phone number is not a valid Indian mobile number"
        aria-disabled="true"
      >
        <WhatsAppGlyph className="h-3.5 w-3.5" /> {label}
      </span>
    );
  }

  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={cn(
        base,
        "bg-[#25D366] text-[#052e16] shadow-[0_6px_20px_-8px_rgb(37_211_102/0.8)] hover:bg-[#3ee07a]",
      )}
    >
      <WhatsAppGlyph className={size === "sm" ? "h-3.5 w-3.5" : "h-4 w-4"} /> {label}
    </a>
  );
}
