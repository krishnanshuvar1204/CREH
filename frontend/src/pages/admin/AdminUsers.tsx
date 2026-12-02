import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { api } from "../../lib/api";
import { withMockFallback } from "../../mocks/withMockFallback";
import { mockAdminUsers } from "../../mocks/admin";
import DemoBadge from "../../components/DemoBadge";
import VerifiedBadge from "../../components/VerifiedBadge";
import { adminBtn, adminBtnDanger, adminBtnPrimary, adminInput, ago, Pill, ReasonDialog } from "../../components/AdminUi";
import type { AdminUser, Paged } from "../../types";

const FILTERS = [
  ["all", "All"],
  ["community_pending", "Verification pending"],
  ["suspended", "Suspended"],
  ["unverified", "Unverified"],
  ["community_verified", "Verified"],
] as const;

type Dialog = { kind: "suspend" | "unsuspend" | "reject" | "approve"; user: AdminUser } | null;

export default function AdminUsers() {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<(typeof FILTERS)[number][0]>("all");
  const [dialog, setDialog] = useState<Dialog>(null);
  const [error, setError] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["admin", "users", q, status],
    queryFn: () =>
      withMockFallback<Paged<AdminUser>>(async () => (await api.get("/admin/users", { params: { q: q || undefined, status, limit: 50 } })).data, mockAdminUsers),
    retry: false,
  });

  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body: object }) => api.post(path, body),
    onSuccess: () => {
      setError("");
      qc.invalidateQueries({ queryKey: ["admin"] });
    },
    onError: (e: any) => setError(e?.response?.data?.error || "Action failed"),
  });
  const run = (path: string, body: object) => act.mutateAsync({ path, body }).then(() => setDialog(null));

  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-8 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold tracking-[-0.03em]">Users</h1>
        {data?.isMock && <DemoBadge />}
      </div>
      <div className="mt-5 flex flex-wrap gap-3">
        <input className={`${adminInput} w-64`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or email" />
        <select className={adminInput} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          {FILTERS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      {error && <p className="mt-3 text-sm font-semibold text-red-700">{error}</p>}

      {isLoading ? (
        <Loader2 className="mx-auto mt-16 size-8 animate-spin text-emerald-600" />
      ) : (
        <ul className="mt-5 space-y-3">
          {data?.data.items.map((u) => (
            <li key={u.id} className="rounded-2xl bg-white p-5 ring-1 ring-ink/10">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-display text-lg font-bold">
                    {u.name} {u.role === "admin" && <Pill tone="sky">admin</Pill>} {u.suspended_at && <Pill tone="red">suspended</Pill>}
                  </p>
                  <p className="truncate text-sm text-slate-500">{u.email} · joined {ago(u.created_at)} · score {u.reputation_score}</p>
                </div>
                <VerifiedBadge status={u.verification_status} />
              </div>
              {u.verification_status === "community_pending" && (
                <p className="mt-3 rounded-xl bg-sky-50 p-3 text-sm text-sky-900">
                  <b>Verification request:</b> {u.community_verification_note}
                </p>
              )}
              {u.role !== "admin" && (
                <div className="mt-4 flex flex-wrap justify-end gap-2">
                  {u.verification_status === "community_pending" && (
                    <>
                      <button className={adminBtn} onClick={() => setDialog({ kind: "reject", user: u })}>Decline verification</button>
                      <button className={adminBtnPrimary} onClick={() => setDialog({ kind: "approve", user: u })}>Approve verification</button>
                    </>
                  )}
                  {u.verification_status === "email_verified" && (
                    <button className={adminBtn} onClick={() => setDialog({ kind: "approve", user: u })}>Mark community verified</button>
                  )}
                  {u.suspended_at ? (
                    <button className={adminBtn} onClick={() => setDialog({ kind: "unsuspend", user: u })}>Lift suspension</button>
                  ) : (
                    <button className={adminBtnDanger} onClick={() => setDialog({ kind: "suspend", user: u })}>Suspend</button>
                  )}
                </div>
              )}
            </li>
          ))}
          {!data?.data.items.length && <li className="rounded-2xl bg-white p-8 text-center text-slate-600 ring-1 ring-ink/10">No users match.</li>}
        </ul>
      )}

      {dialog && (
        <ReasonDialog
          title={
            { suspend: `Suspend ${dialog.user.name}`, unsuspend: `Lift suspension for ${dialog.user.name}`, reject: `Decline verification for ${dialog.user.name}`, approve: `Verify ${dialog.user.name}` }[dialog.kind]
          }
          confirmLabel={{ suspend: "Suspend", unsuspend: "Lift suspension", reject: "Decline", approve: "Verify" }[dialog.kind]}
          required={dialog.kind === "suspend"}
          onClose={() => setDialog(null)}
          onConfirm={(text) => {
            const id = dialog.user.id;
            if (dialog.kind === "suspend") return run(`/admin/users/${id}/suspend`, { reason: text });
            if (dialog.kind === "unsuspend") return run(`/admin/users/${id}/unsuspend`, { note: text || undefined });
            return run(`/admin/users/${id}/verification`, { decision: dialog.kind, note: text || undefined });
          }}
        />
      )}
    </div>
  );
}
