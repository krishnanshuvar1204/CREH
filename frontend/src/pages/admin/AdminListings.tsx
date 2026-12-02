import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { api } from "../../lib/api";
import { withMockFallback } from "../../mocks/withMockFallback";
import { mockAdminResources } from "../../mocks/admin";
import DemoBadge from "../../components/DemoBadge";
import { adminBtn, adminBtnDanger, adminInput, ago, Pill, ReasonDialog } from "../../components/AdminUi";
import { categoryLabel } from "../../lib/resourceMeta";
import type { AdminResource, Paged } from "../../types";

type Dialog = { kind: "hide" | "remove" | "unhide"; item: AdminResource } | null;

export default function AdminListings() {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [state, setState] = useState<"all" | "hidden" | "deleted">("all");
  const [dialog, setDialog] = useState<Dialog>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["admin", "listings", q, state],
    queryFn: () =>
      withMockFallback<Paged<AdminResource>>(async () => (await api.get("/admin/resources", { params: { q: q || undefined, state, limit: 50 } })).data, mockAdminResources),
    retry: false,
  });
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body: object }) => api.post(path, body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin"] }),
  });

  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-8 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold tracking-[-0.03em]">Listings</h1>
        {data?.isMock && <DemoBadge />}
      </div>
      <div className="mt-5 flex flex-wrap gap-3">
        <input className={`${adminInput} w-64`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search title" />
        <select className={adminInput} value={state} onChange={(e) => setState(e.target.value as typeof state)}>
          <option value="all">Live listings</option>
          <option value="hidden">Hidden</option>
          <option value="deleted">Removed</option>
        </select>
      </div>

      {isLoading ? (
        <Loader2 className="mx-auto mt-16 size-8 animate-spin text-emerald-600" />
      ) : (
        <ul className="mt-5 space-y-3">
          {data?.data.items.map((r) => (
            <li key={r.id} className="rounded-2xl bg-white p-5 ring-1 ring-ink/10">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-display text-lg font-bold">
                    {r.title} {r.hidden_at && <Pill tone="amber">hidden</Pill>} {r.deleted_at && <Pill tone="red">removed</Pill>}
                  </p>
                  <p className="text-sm text-slate-500">
                    #{r.id} · {categoryLabel(r.category)} · {r.resource_type === "DONATION" ? "Free" : "Loan"} · {r.availability.toLowerCase()} · by {r.owner.name} · {ago(r.created_at)}
                  </p>
                  {r.hidden_reason && <p className="mt-1 text-sm text-amber-800">Reason: {r.hidden_reason}</p>}
                </div>
                {!r.deleted_at && (
                  <div className="flex gap-2">
                    {r.hidden_at ? (
                      <button className={adminBtn} onClick={() => setDialog({ kind: "unhide", item: r })}>Restore</button>
                    ) : (
                      <button className={adminBtn} onClick={() => setDialog({ kind: "hide", item: r })}>Hide</button>
                    )}
                    <button className={adminBtnDanger} onClick={() => setDialog({ kind: "remove", item: r })}>Remove</button>
                  </div>
                )}
              </div>
            </li>
          ))}
          {!data?.data.items.length && <li className="rounded-2xl bg-white p-8 text-center text-slate-600 ring-1 ring-ink/10">Nothing here.</li>}
        </ul>
      )}

      {dialog && (
        <ReasonDialog
          title={{ hide: `Hide "${dialog.item.title}"`, remove: `Remove "${dialog.item.title}"`, unhide: `Restore "${dialog.item.title}"` }[dialog.kind]}
          confirmLabel={{ hide: "Hide", remove: "Remove", unhide: "Restore" }[dialog.kind]}
          required={dialog.kind !== "unhide"}
          onClose={() => setDialog(null)}
          onConfirm={async (text) => {
            const body = dialog.kind === "unhide" ? { note: text || undefined } : { reason: text };
            await act.mutateAsync({ path: `/admin/resources/${dialog.item.id}/${dialog.kind}`, body });
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}
