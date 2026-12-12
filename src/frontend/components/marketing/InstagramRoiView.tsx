"use client";

import { useState, useTransition, useActionState, useEffect } from "react";
import { useClientValue } from "@/frontend/hooks/use-client-value";
import {
  Camera,
  Plus,
  RefreshCw,
  ExternalLink,
  Copy,
  Check,
  TrendingUp,
  Eye,
  Heart,
  MessageCircle,
  Users,
  CheckCircle2,
  DollarSign,
  AlertCircle,
  Sparkles,
} from "lucide-react";
import Modal from "@/frontend/components/ui/Modal";
import {
  createInstagramPostAction,
  syncInstagramPostsAction,
  type CreatePostState,
} from "@/backend/actions/instagram";
import type { InstagramPostRoiRow, InstagramSyncResult } from "@/backend/instagram";
import { formatINR } from "@/shared/payments";
import { istTodayKey } from "@/shared/ist-date";

interface InstagramRoiViewProps {
  posts: InstagramPostRoiRow[];
  gymSlug: string;
  canViewFinance: boolean;
  totalCount: number;
  page: number;
  pageSize: number;
}

export default function InstagramRoiView({
  posts,
  gymSlug,
  canViewFinance,
  totalCount,
  page,
  pageSize,
}: InstagramRoiViewProps) {
  const [isAdding, setIsAdding] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isSyncing, startSyncTransition] = useTransition();
  const [syncStatus, setSyncStatus] = useState<InstagramSyncResult | null>(null);

  const origin = useClientValue(() => window.location.origin, "");

  const handleCopyLink = async (postId: string) => {
    const url = origin
      ? `${origin}/join/${gymSlug}?ref=${postId}`
      : `/join/${gymSlug}?ref=${postId}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(postId);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      setCopiedId(null);
    }
  };

  const handleSync = () => {
    setSyncStatus(null);
    startSyncTransition(async () => {
      const res = await syncInstagramPostsAction();
      setSyncStatus(res);
    });
  };

  return (
    <div className="space-y-6">
      {/* Action Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Camera className="h-5 w-5 text-rose-400" />
            Instagram Post / Reel Attribution
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Track organic reach and ROI from every Reel and post into walk-in leads and paying members.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={handleSync}
            disabled={isSyncing}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-700 bg-slate-800 text-slate-200 text-xs font-semibold hover:bg-slate-700 transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? "animate-spin" : ""}`} />
            {isSyncing ? "Syncing..." : "Sync Graph API"}
          </button>
          <button
            type="button"
            onClick={() => setIsAdding(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-gradient-to-r from-rose-500 to-pink-500 hover:from-rose-400 hover:to-pink-400 text-white text-xs font-bold shadow-lg shadow-rose-500/20 transition-all"
          >
            <Plus className="h-4 w-4" /> Log Post / Reel
          </button>
        </div>
      </div>

      {/* Sync Status Banner */}
      {syncStatus && (
        <div
          className={`p-3.5 rounded-xl border text-xs flex items-center gap-2.5 ${
            syncStatus.status === "SUCCESS"
              ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
              : syncStatus.status === "UNCONFIGURED"
              ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
              : "border-rose-500/30 bg-rose-500/10 text-rose-300"
          }`}
        >
          {syncStatus.status === "SUCCESS" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="h-4 w-4 shrink-0" />
          )}
          <span>{syncStatus.message}</span>
        </div>
      )}

      {/* Posts ROI Table */}
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950/80 text-slate-400 uppercase tracking-wider text-[11px] border-b border-slate-800">
              <tr>
                <th className="px-4 py-3">Post / Reel</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Views / Eng</th>
                <th className="px-4 py-3 text-center">Leads</th>
                <th className="px-4 py-3 text-center">Converted</th>
                <th className="px-4 py-3 text-right">Revenue (₹)</th>
                <th className="px-4 py-3 text-right">Attribution Link</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {posts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-12 text-center text-slate-500">
                    <Camera className="h-8 w-8 mx-auto mb-2 text-slate-600" />
                    No Instagram posts logged yet. Click &quot;Log Post / Reel&quot; to start attributing marketing ROI.
                  </td>
                </tr>
              ) : (
                posts.map((post) => (
                  <tr key={post.id} className="hover:bg-slate-800/30 transition-colors">
                    <td className="px-4 py-3 max-w-xs">
                      <div className="font-semibold text-white truncate">
                        {post.title || "Instagram Post"}
                      </div>
                      <a
                        href={post.postUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-pink-400 hover:text-pink-300 hover:underline truncate"
                      >
                        <ExternalLink className="h-3 w-3 shrink-0" />
                        <span className="truncate">{post.postUrl}</span>
                      </a>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap text-slate-400">
                      {new Date(post.postedAt).toLocaleDateString("en-IN", {
                        day: "numeric",
                        month: "short",
                        year: "numeric",
                      })}
                      <div className="text-[10px] text-slate-500 uppercase">{post.sourceType}</div>
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="flex items-center gap-3 text-slate-300">
                        <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                          <Eye className="h-3 w-3 text-slate-500" /> {post.views.toLocaleString()}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                          <Heart className="h-3 w-3 text-rose-500" /> {post.likes.toLocaleString()}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono text-[11px]">
                          <MessageCircle className="h-3 w-3 text-sky-400" /> {post.comments.toLocaleString()}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                        <Users className="h-3 w-3" /> {post.leadsCount}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        <CheckCircle2 className="h-3 w-3" /> {post.convertedCount}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      {canViewFinance && post.totalRevenue !== null ? (
                        <span className="font-extrabold text-sm text-emerald-400 font-mono">
                          {formatINR(post.totalRevenue)}
                        </span>
                      ) : (
                        <span className="text-slate-500 font-mono">₹ •••••</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleCopyLink(post.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-700 bg-slate-800 text-slate-300 text-xs font-semibold hover:bg-slate-700 hover:text-white transition-colors"
                      >
                        {copiedId === post.id ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedId === post.id ? "Copied!" : "Copy Link"}
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Log Post / Reel */}
      {isAdding && (
        <Modal title="Log Instagram Post / Reel" onClose={() => setIsAdding(false)}>
          <AddPostForm onDone={() => setIsAdding(false)} />
        </Modal>
      )}
    </div>
  );
}

function AddPostForm({ onDone }: { onDone: () => void }) {
  const [state, formAction, isPending] = useActionState<CreatePostState, FormData>(
    createInstagramPostAction,
    {}
  );

  useEffect(() => {
    if (state.ok) onDone();
  }, [state.ok, onDone]);

  const fe = state.fieldErrors || {};

  return (
    <form action={formAction} className="space-y-4 text-xs">
      {state.error && (
        <div className="p-3 rounded-lg border border-rose-500/30 bg-rose-500/10 text-rose-300">
          {state.error}
        </div>
      )}

      <div>
        <label htmlFor="postUrl" className="block font-medium text-slate-300 mb-1">
          Post / Reel URL <span className="text-rose-400">*</span>
        </label>
        <input
          id="postUrl"
          name="postUrl"
          type="url"
          required
          placeholder="https://www.instagram.com/reel/C3..."
          className={`w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500 ${
            fe.postUrl ? "border-rose-500" : ""
          }`}
        />
        {fe.postUrl && <p className="text-rose-400 mt-1">{fe.postUrl}</p>}
      </div>

      <div>
        <label htmlFor="title" className="block font-medium text-slate-300 mb-1">
          Title / Caption Summary
        </label>
        <input
          id="title"
          name="title"
          type="text"
          placeholder="e.g. 90-Day Fat Loss Transformation / Diwali Offer"
          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
        />
      </div>

      <div className="grid grid-cols-3 gap-3">
        <div>
          <label htmlFor="views" className="block font-medium text-slate-300 mb-1">
            Views
          </label>
          <input
            id="views"
            name="views"
            type="number"
            min="0"
            defaultValue="0"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
          />
        </div>
        <div>
          <label htmlFor="likes" className="block font-medium text-slate-300 mb-1">
            Likes
          </label>
          <input
            id="likes"
            name="likes"
            type="number"
            min="0"
            defaultValue="0"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
          />
        </div>
        <div>
          <label htmlFor="comments" className="block font-medium text-slate-300 mb-1">
            Comments
          </label>
          <input
            id="comments"
            name="comments"
            type="number"
            min="0"
            defaultValue="0"
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
          />
        </div>
      </div>

      <div>
        <label htmlFor="postedAt" className="block font-medium text-slate-300 mb-1">
          Posted Date
        </label>
        <input
          id="postedAt"
          name="postedAt"
          type="date"
          defaultValue={istTodayKey()}
          className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white focus:outline-none focus:border-cyan-500"
        />
      </div>

      <div className="pt-2 flex justify-end gap-2">
        <button
          type="button"
          onClick={onDone}
          className="px-4 py-2 rounded-xl border border-slate-700 bg-slate-800 text-slate-300 font-semibold hover:bg-slate-700"
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isPending}
          className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold disabled:opacity-50"
        >
          {isPending ? "Saving..." : "Save Post"}
        </button>
      </div>
    </form>
  );
}
