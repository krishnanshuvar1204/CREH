import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { api } from "../../lib/api";
import { withMockFallback } from "../../mocks/withMockFallback";
import { mockReports } from "../../mocks/admin";
import DemoBadge from "../../components/DemoBadge";
import { adminBtn, adminBtnPrimary, adminInput, ago, Pill } from "../../components/AdminUi";
import type { AdminReport, Paged } from "../../types";

type Action = "none" | "hide_resource" | "remove_resource" | "suspend_user";

export default function AdminReports() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<"OPEN" | "RESOLVED" | "DISMISSED" | "all">("OPEN");
  const [active, setActive] = useState<AdminReport | null>(null);
  const [action, setAction] = useState<Action>("none");
  const [outcome, setOutcome] = useState<"resolved" | "dismissed">("resolved");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["admin", "reports", status],
    queryFn: () => withMockFallback<Paged<AdminReport>>(async () => (await api.get("/admin/reports", { params: { status, limit: 50 } })).data, mockReports),
    retry: false,
  });
  const resolve = useMutation({
    mutationFn: () => api.post(`/admin/reports/${active!.id}/resolve`, { outcome, action: outcome === "dismissed" ? "none" : action, note }),
    onSuccess: () => {
      setActive(null);
      qc.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e: any) => setError(e?.response?.data?.error || "Could not resolve the report"),
  });

  const open = (r: AdminReport) => {
    setActive(r);
    setAction(r.reason === "scam" && !r.target_user?.suspended ? "suspend_user" : "none");
    setOutcome("resolved");
    setNote("");
    setError("");
  };

  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-8 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold tracking-[-0.03em]">Reports</h1>
        {data?.isMock && <DemoBadge />}
      </div>
      <select className={`${adminInput} mt-5`} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
        <option value="OPEN">Open (oldest first)</option>
        <option value="RESOLVED">Resolved</option>
        <option value="DISMISSED">Dismissed</option>
        <option value="all">All</option>
      </select>

      {isLoading ? (
        <Loader2 className="mx-auto mt-16 size-8 animate-spin text-emerald-600" />
      ) : (
        <ul className="mt-5 space-y-3">
          {data?.data.items.map((r) => (
            <li key={r.id} className="rounded-2xl bg-white p-5 ring-1 ring-ink/10">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-display text-lg font-bold">
                    {r.target_type === "resource" ? `Listing: ${r.target_resource?.title ?? `#${r.target_id}`}` : `User: ${r.target_user?.name ?? `#${r.target_id}`}`}{" "}
                    <Pill tone="amber">{r.reason}</Pill>{" "}
                    {r.target_user?.suspended && <Pill tone="red">user suspended</Pill>}{" "}
                    {r.status !== "OPEN" && <Pill tone={r.status === "RESOLVED" ? "green" : "slate"}>{r.status.toLowerCase()}</Pill>}
                  </p>
                  <p className="text-sm text-slate-500">
                    Reported by {r.reporter.name} · {ago(r.created_at)}
                    {r.target_type === "resource" && r.target_user ? ` · owner ${r.target_user.name}` : ""}
                  </p>
                </div>
                {r.status === "OPEN" && <button className={adminBtnPrimary} onClick={() => open(r)}>Review</button>}
              </div>
              {r.details && <p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm">{r.details}</p>}
              {r.status !== "OPEN" && (
                <p className="mt-3 text-sm text-slate-600">
                  Action: <b>{r.action_taken?.replace(/_/g, " ")}</b> — {r.resolution_note}
                </p>
              )}
            </li>
          ))}
          {!data?.data.items.length && <li className="rounded-2xl bg-white p-8 text-center text-slate-600 ring-1 ring-ink/10">Queue is empty.</li>}
        </ul>
      )}

      {active && (
        <div className="fixed inset-0 z-[100] grid place-items-center bg-ink/50 p-4" role="dialog" aria-modal="true" aria-label="Resolve report">
          <div className="w-full max-w-md rounded-3xl bg-cream p-6 shadow-2xl">
            <h2 className="font-display text-xl font-extrabold">Resolve report #{active.id}</h2>
            <div className="mt-4 flex gap-4 text-sm font-semibold">
              <label className="flex items-center gap-2"><input type="radio" checked={outcome === "resolved"} onChange={() => setOutcome("resolved")} /> Take action</label>
              <label className="flex items-center gap-2"><input type="radio" checked={outcome === "dismissed"} onChange={() => setOutcome("dismissed")} /> Dismiss</label>
            </div>
            {outcome === "resolved" && (
              <select className={`${adminInput} mt-3 w-full`} value={action} onChange={(e) => setAction(e.target.value as Action)}>
                <option value="none">No further action (confirmed)</option>
                {active.target_type === "resource" && <option value="hide_resource">Hide the listing</option>}
                {active.target_type === "resource" && <option value="remove_resource">Remove the listing</option>}
                <option value="suspend_user">Suspend {active.target_type === "resource" ? "the owner" : "the user"}</option>
              </select>
            )}
            <textarea className={`${adminInput} mt-3 w-full`} rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Resolution note (3+ characters)" />
            {error && <p className="mt-2 text-sm font-semibold text-red-700">{error}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button className={adminBtn} onClick={() => setActive(null)}>Cancel</button>
              <button className={adminBtnPrimary} disabled={resolve.isPending || note.trim().length < 3} onClick={() => resolve.mutate()}>
                {resolve.isPending ? "Saving…" : "Confirm"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
