"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Minus, Plus, Trash2 } from "lucide-react";
import { createPosItem, recordPosCart, updatePosItem, voidPosSale } from "@/backend/actions/task5";
import { useConfirm } from "@/frontend/components/ui/Confirm";
import { actionErrorMessage } from "@/shared/action-error";
import { formatINR, round2 } from "@/shared/payments";
import { formatIst } from "@/shared/ist-date";
import { cn } from "@/shared/utils";

type Item = { id: string; name: string; category: string; unitPrice: number; isActive: boolean };
type Sale = { id: string; itemName: string; quantity: number; totalAmount: number; paymentMode: string; soldAt: Date; isReversed: boolean; notes: string | null };
type Mode = "CASH" | "UPI";
type Notice = { ok: boolean; text: string } | null;

const field = "h-10 rounded-lg border border-slate-700 bg-slate-950/60 px-3 text-sm text-slate-100 focus:ring-2 focus:ring-cyan-500/40 focus:outline-none";
const MODE_LABEL: Record<Mode, string> = { CASH: "Cash", UPI: "GPay / UPI" };
const CATEGORIES = ["WATER", "SPROUTS", "SHAKE", "SUPPLEMENT", "OTHER"];

export default function Counter({ items, sales, methods, canVoid, canEditItems }: { items: Item[]; sales: Sale[]; methods: Mode[]; canVoid: boolean; canEditItems: boolean }) {
  const router = useRouter();
  const [dialog, ask] = useConfirm();
  const [pending, start] = useTransition();
  const [notice, setNotice] = useState<Notice>(null);
  const [cart, setCart] = useState<Record<string, number>>({});
  // One key per cart contents, so a double tap cannot record the same sale twice.
  const [cartKey, setCartKey] = useState("");
  const [mode, setMode] = useState<Mode>(methods[0] ?? "CASH");
  const [reference, setReference] = useState("");

  const lines = items.filter((i) => i.isActive && cart[i.id]).map((i) => ({ ...i, quantity: cart[i.id]!, total: round2(i.unitPrice * cart[i.id]!) }));
  const total = round2(lines.reduce((sum, l) => sum + l.total, 0));

  const setQuantity = (id: string, quantity: number) => {
    setCart((c) => {
      const next = { ...c };
      if (quantity <= 0) delete next[id];
      else next[id] = Math.min(100, quantity);
      return next;
    });
    setCartKey("");
    setNotice(null);
  };
  const clear = () => {
    setCart({});
    setCartKey("");
    setReference("");
  };

  const act = (work: () => Promise<{ ok: boolean; error?: string }>, success: string, after?: () => void) =>
    start(async () => {
      try {
        const r = await work();
        if (!r.ok) return setNotice({ ok: false, text: r.error ?? "Something went wrong." });
        setNotice({ ok: true, text: success });
        after?.();
        router.refresh();
      } catch (e) {
        setNotice({ ok: false, text: actionErrorMessage(e, "Something went wrong. Please try again.") });
      }
    });

  const checkout = async () => {
    const answer = await ask({
      title: `Confirm ${formatINR(total)} paid by ${MODE_LABEL[mode]}?`,
      lines: [...lines.map((l): [string, string] => [`${l.name} × ${l.quantity}`, formatINR(l.total)]), ["Total", formatINR(total)]],
      okLabel: "OK, payment received",
    });
    if (answer !== "ok") return;
    const key = cartKey || crypto.randomUUID();
    setCartKey(key);
    act(
      () => recordPosCart({ cartKey: key, paymentMode: mode, reference, lines: lines.map((l) => ({ itemId: l.id, quantity: l.quantity })) }),
      `Sale saved: ${formatINR(total)} by ${MODE_LABEL[mode]}.`,
      clear,
    );
  };

  const voidSale = (s: Sale) => {
    const reason = window.prompt(`Reason for voiding ${s.itemName} × ${s.quantity}?`);
    if (reason === null) return;
    act(() => voidPosSale(s.id, reason), "Sale voided.");
  };

  return (
    <div className="space-y-6">
      {dialog}
      {notice && (
        <p role={notice.ok ? "status" : "alert"} className={cn("rounded-lg border px-4 py-2 text-sm", notice.ok ? "border-emerald-500/40 text-emerald-300" : "border-rose-500/40 text-rose-300")}>
          {notice.text}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
        <div>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            {items.filter((i) => i.isActive).map((item) => (
              <button key={item.id} type="button" disabled={pending} onClick={() => setQuantity(item.id, (cart[item.id] ?? 0) + 1)} className="card-surface min-h-24 p-4 text-left hover:ring-1 hover:ring-cyan-500/50">
                <span className="font-semibold text-slate-100">{item.name}</span>
                <span className="mt-2 block text-sm text-cyan-300">{formatINR(item.unitPrice)}</span>
                {cart[item.id] ? <span className="mt-1 block text-xs text-emerald-300">{cart[item.id]} in cart</span> : null}
              </button>
            ))}
          </div>
          {!items.some((i) => i.isActive) && <p className="text-sm text-slate-300">No items yet. A manager can add them below.</p>}
        </div>

        <section aria-label="Cart" className="card-surface h-fit space-y-3 p-4">
          <h2 className="font-semibold text-slate-100">Cart</h2>
          {lines.length === 0 ? (
            <p className="text-sm text-slate-400">Tap an item to add it.</p>
          ) : (
            <ul className="space-y-2">
              {lines.map((l) => (
                <li key={l.id} className="flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate text-slate-100">{l.name}</span>
                  <button type="button" aria-label={`One less ${l.name}`} onClick={() => setQuantity(l.id, l.quantity - 1)} className="rounded border border-slate-700 p-1.5 text-slate-200">
                    {l.quantity === 1 ? <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> : <Minus className="h-3.5 w-3.5" aria-hidden="true" />}
                  </button>
                  <span className="tabular w-6 text-center text-slate-100">{l.quantity}</span>
                  <button type="button" aria-label={`One more ${l.name}`} onClick={() => setQuantity(l.id, l.quantity + 1)} className="rounded border border-slate-700 p-1.5 text-slate-200">
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                  <span className="tabular w-20 text-right text-slate-100">{formatINR(l.total)}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex justify-between border-t border-slate-700 pt-3 font-bold text-slate-100">
            <span>Total</span>
            <span className="tabular">{formatINR(total)}</span>
          </div>
          {methods.length === 0 ? (
            <p className="text-sm text-amber-300">Turn on Cash or UPI in Settings → Payment Methods.</p>
          ) : (
            <fieldset className="space-y-2">
              <legend className="text-xs text-slate-300">Paid by</legend>
              <div className="flex gap-2">
                {methods.map((m) => (
                  <label key={m} className={cn("flex h-10 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg border text-sm font-medium", mode === m ? "border-cyan-500 bg-cyan-500/10 text-cyan-200" : "border-slate-700 text-slate-200")}>
                    <input type="radio" name="pos-mode" value={m} checked={mode === m} onChange={() => setMode(m)} className="accent-cyan-500" />
                    {MODE_LABEL[m]}
                  </label>
                ))}
              </div>
              {mode === "UPI" && <input aria-label="UPI reference (optional)" value={reference} maxLength={60} onChange={(e) => setReference(e.target.value)} placeholder="UPI reference (optional)" className={cn(field, "w-full")} />}
            </fieldset>
          )}
          <div className="flex gap-2">
            <button type="button" onClick={clear} disabled={pending || !lines.length} className="h-10 rounded-lg border border-slate-600 px-4 text-sm text-slate-100 disabled:opacity-50">
              Clear
            </button>
            <button type="button" onClick={checkout} disabled={pending || !lines.length || !methods.length} className="h-10 flex-1 rounded-lg bg-emerald-500 text-sm font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50">
              {pending ? "Saving…" : "Confirm sale"}
            </button>
          </div>
        </section>
      </div>

      {canEditItems && (
        <details className="rounded-xl border border-border p-4">
          <summary className="cursor-pointer font-semibold">Manage items</summary>
          <form
            className="mt-3 flex flex-wrap gap-2"
            action={(fd) => act(() => createPosItem({ name: String(fd.get("name")), category: String(fd.get("category")), unitPrice: Number(fd.get("unitPrice")) }), "Item added.")}
          >
            <input name="name" required placeholder="Item name" aria-label="Item name" className={field} />
            <select name="category" aria-label="Category" className={field}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>{c.charAt(0) + c.slice(1).toLowerCase()}</option>
              ))}
            </select>
            <input name="unitPrice" type="number" min="0" step="0.01" required placeholder="Price (₹)" aria-label="Price" className={cn(field, "w-32")} />
            <button disabled={pending} className="h-10 rounded-lg bg-cyan-500 px-4 text-sm font-semibold text-slate-950">Add item</button>
          </form>
          <ul className="mt-4 space-y-2">
            {items.map((i) => (
              <li key={i.id}>
                <form
                  className="flex flex-wrap items-center gap-2 text-sm"
                  action={(fd) => act(() => updatePosItem({ itemId: i.id, unitPrice: Number(fd.get("price")), isActive: i.isActive }), `${i.name} updated.`)}
                >
                  <span className={cn("min-w-40 flex-1", i.isActive ? "text-slate-100" : "text-slate-400 line-through")}>{i.name}</span>
                  <input name="price" type="number" min="0" step="0.01" defaultValue={i.unitPrice} aria-label={`Price of ${i.name}`} className={cn(field, "w-28")} />
                  <button disabled={pending} className="h-10 rounded-lg border border-slate-600 px-3 text-slate-100">Save price</button>
                  <button type="button" disabled={pending} onClick={() => act(() => updatePosItem({ itemId: i.id, unitPrice: i.unitPrice, isActive: !i.isActive }), i.isActive ? `${i.name} hidden from the counter.` : `${i.name} is back on the counter.`)} className="h-10 rounded-lg border border-slate-600 px-3 text-slate-100">
                    {i.isActive ? "Hide" : "Show"}
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </details>
      )}

      <section>
        <h2 className="mb-2 font-semibold">Recent counter sales</h2>
        {sales.length === 0 && <p className="text-sm text-slate-400">No sales yet.</p>}
        <ul className="space-y-2">
          {sales.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border p-3 text-sm">
              <span className={cn(s.isReversed ? "text-slate-400 line-through" : "text-slate-100")}>
                {s.itemName} × {s.quantity} · {formatINR(s.totalAmount)} · {MODE_LABEL[s.paymentMode as Mode] ?? s.paymentMode} · {formatIst(s.soldAt, "dd MMM, hh:mm a")}
                {s.notes && <span className="ml-2 text-xs text-slate-400">{s.notes}</span>}
              </span>
              {s.isReversed ? (
                <span className="text-xs text-rose-300">Voided</span>
              ) : (
                canVoid && (
                  <button type="button" disabled={pending} onClick={() => voidSale(s)} className="rounded px-2 py-1 text-rose-300 hover:bg-rose-500/10">
                    Void
                  </button>
                )
              )}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
