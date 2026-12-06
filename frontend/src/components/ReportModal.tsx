import { useState } from "react";
import { Flag, Loader2, X } from "lucide-react";
import { api, apiError } from "../lib/api";
import type { ReportReason } from "../types";

const REASONS: [ReportReason, string][] = [
  ["spam", "Spam"],
  ["inappropriate", "Inappropriate content"],
  ["unsafe", "Unsafe item or behaviour"],
  ["scam", "Scam or fraud"],
  ["harassment", "Harassment"],
  ["other", "Something else"],
];

// Member-facing report form for a listing or a user (P7-03). Writes never fall back to mock data.
export default function ReportModal({
  targetType,
  targetId,
  targetLabel,
  defaultReason = "spam",
  requestId,
  onDone,
  onClose,
}: {
  targetType: "user" | "resource";
  targetId: number;
  targetLabel: string;
  defaultReason?: ReportReason;
  requestId?: number;
  onDone?: () => void | Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<ReportReason>(defaultReason);
  const [details, setDetails] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await api.post("/reports", {
        target_type: targetType,
        target_id: targetId,
        reason,
        details: details.trim() || undefined,
        ...(requestId ? { request_id: requestId } : {}),
      });
      setSent(true);
      await onDone?.();
    } catch (e) {
      setError(apiError(e, "Could not send your report"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-ink/50 p-4" role="dialog" aria-modal="true" aria-label="Report">
      <div className="w-full max-w-md rounded-3xl bg-cream p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <h2 className="flex items-center gap-2 font-display text-xl font-extrabold"><Flag className="size-5 text-red-600" /> Report {targetLabel}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-slate-500 hover:bg-white"><X className="size-5" /></button>
        </div>
        {sent ? (
          <>
            <p className="mt-4 text-slate-700">Thanks. Our moderators will take a look.</p>
            <button onClick={onClose} className="mt-5 rounded-full bg-ink px-5 py-2.5 text-sm font-bold text-white">Close</button>
          </>
        ) : (
          <>
            <select value={reason} onChange={(e) => setReason(e.target.value as ReportReason)} className="mt-4 w-full rounded-xl bg-white px-4 py-3 ring-1 ring-ink/15">
              {REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={1000} rows={3} placeholder="Details (optional)" className="mt-3 w-full rounded-xl bg-white px-4 py-3 ring-1 ring-ink/15" />
            {error && <p className="mt-2 text-sm font-semibold text-red-700">{error}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button onClick={onClose} className="rounded-full bg-white px-5 py-2.5 text-sm font-bold ring-1 ring-ink/15">Cancel</button>
              <button onClick={submit} disabled={busy} className="flex items-center gap-2 rounded-full bg-red-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-60">
                {busy && <Loader2 className="size-4 animate-spin" />} Send report
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
