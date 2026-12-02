import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Users } from "lucide-react";
import { api, apiError } from "../lib/api";
import { withMockFallback } from "../mocks/withMockFallback";
import { mockGroups } from "../mocks/trust";
import DemoBadge from "../components/DemoBadge";
import { useAuthStore } from "../stores/authStore";
import type { CommunityGroup } from "../types";

const inputCls =
  "w-full rounded-xl bg-white px-4 py-3 text-[15px] ring-1 ring-ink/15 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600";

// Community groups: browse, search, create (P6-04/P6-05).
export default function GroupsPage() {
  const user = useAuthStore((st) => st.user);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [mine, setMine] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState("");

  const { data, isLoading } = useQuery({
    queryKey: ["groups", q, mine, user?.id],
    queryFn: () =>
      withMockFallback<CommunityGroup[]>(
        async () => (await api.get("/groups", { params: { q: q || undefined, mine: mine || undefined } })).data,
        mockGroups
      ),
  });

  const create = useMutation({
    mutationFn: async () => (await api.post("/groups", { name, description })).data as CommunityGroup,
    onSuccess: (g) => {
      qc.invalidateQueries({ queryKey: ["groups"] });
      navigate(`/groups/${g.id}`);
    },
    onError: (e) => setError(apiError(e, "Could not create the group")),
  });

  return (
    <div className="w-full flex-1 bg-cream text-ink">
      <div className="mx-auto max-w-4xl px-5 py-10 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold tracking-[-0.03em]">Community groups</h1>
            <p className="mt-1 text-slate-600">Join your street, building or hobby group and hear what's happening.</p>
          </div>
          <div className="flex items-center gap-3">
            {data?.isMock && <DemoBadge />}
            {user && (
              <button onClick={() => setCreating((v) => !v)} className="flex items-center gap-2 rounded-full bg-ink px-5 py-3 text-sm font-bold text-white">
                <Plus className="size-4" /> New group
              </button>
            )}
          </div>
        </div>

        {creating && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              setError("");
              create.mutate();
            }}
            className="mt-6 space-y-3 rounded-2xl bg-white p-5 ring-1 ring-ink/10"
          >
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Group name" minLength={3} maxLength={80} required />
            <textarea className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What is this group about?" maxLength={500} rows={3} />
            {error && <p className="text-sm font-semibold text-red-700">{error}</p>}
            <button disabled={create.isPending} className="flex items-center gap-2 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-60">
              {create.isPending && <Loader2 className="size-4 animate-spin" />} Create group
            </button>
          </form>
        )}

        <div className="mt-6 flex flex-wrap gap-3">
          <input className={`${inputCls} max-w-xs`} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search groups" />
          {user && (
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} /> My groups
            </label>
          )}
        </div>

        {isLoading ? (
          <Loader2 className="mx-auto mt-16 size-8 animate-spin text-emerald-600" />
        ) : (
          <ul className="mt-6 grid gap-4 sm:grid-cols-2">
            {data?.data.map((g) => (
              <li key={g.id}>
                <Link to={`/groups/${g.id}`} className="block h-full rounded-2xl bg-white p-5 ring-1 ring-ink/10 transition hover:shadow-[0_16px_32px_-20px_rgba(11,42,34,0.35)]">
                  <h2 className="font-display text-lg font-bold">{g.name}</h2>
                  <p className="mt-1 line-clamp-2 text-sm text-slate-600">{g.description || "No description"}</p>
                  <p className="mt-3 flex items-center gap-2 text-sm font-semibold text-slate-500">
                    <Users className="size-4" /> {g.member_count} member{g.member_count === 1 ? "" : "s"}
                    {g.is_member && <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">Joined</span>}
                  </p>
                </Link>
              </li>
            ))}
            {!data?.data.length && <li className="rounded-2xl bg-white p-8 text-center text-slate-600 ring-1 ring-ink/10 sm:col-span-2">No groups found.</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
