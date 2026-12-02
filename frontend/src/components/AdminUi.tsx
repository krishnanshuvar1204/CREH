import { useState } from "react";
import { Loader2, X } from "lucide-react";

export const adminInput =
  "rounded-xl bg-white px-4 py-2.5 text-[15px] ring-1 ring-ink/15 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600";
export const adminBtn =
  "rounded-full bg-white px-4 py-2 text-sm font-bold ring-1 ring-ink/15 transition hover:ring-emerald-600 disabled:opacity-50";
export const adminBtnDanger =
  "rounded-full px-4 py-2 text-sm font-bold text-red-700 ring-1 ring-red-200 transition hover:bg-red-50 disabled:opacity-50";
export const adminBtnPrimary =
  "rounded-full bg-emerald-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50";

// Asks for a short reason before a destructive admin action. The caller performs the request and may throw.
export function ReasonDialog({
  title,
  confirmLabel,
  required = true,
  onConfirm,
  onClose,
}: {
  title: string;
  confirmLabel: string;
  required?: boolean;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    if (required && reason.trim().length < 3) return setError("Give a short reason (3+ characters)");
    setBusy(true);
    setError("");
    try {
      await onConfirm(reason.trim());
    } catch (e: any) {
      setError(e?.response?.data?.error || "Something went wrong");
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-ink/50 p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="w-full max-w-md rounded-3xl bg-cream p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <h2 className="font-display text-xl font-extrabold">{title}</h2>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-slate-500 hover:bg-white">
            <X className="size-5" />
          </button>
        </div>
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          maxLength={1000}
          placeholder={required ? "Reason (shared with the affected user)" : "Note (optional)"}
          className={`${adminInput} mt-4 w-full`}
        />
        {error && <p className="mt-2 text-sm font-semibold text-red-700">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button onClick={onClose} className={adminBtn}>Cancel</button>
          <button onClick={submit} disabled={busy} className={`${adminBtnPrimary} flex items-center gap-2`}>
            {busy && <Loader2 className="size-4 animate-spin" />} {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Pill({ children, tone = "slate" }: { children: React.ReactNode; tone?: "slate" | "red" | "green" | "amber" | "sky" }) {
  const cls = {
    slate: "bg-slate-100 text-slate-700",
    red: "bg-red-100 text-red-800",
    green: "bg-emerald-100 text-emerald-800",
    amber: "bg-amber-100 text-amber-900",
    sky: "bg-sky-100 text-sky-900",
  }[tone];
  return <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${cls}`}>{children}</span>;
}

export const ago = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
