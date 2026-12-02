import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { api } from "../../lib/api";
import { withMockFallback } from "../../mocks/withMockFallback";
import { mockAnalytics, mockAudit } from "../../mocks/admin";
import DemoBadge from "../../components/DemoBadge";
import { ago } from "../../components/AdminUi";
import { categoryLabel } from "../../lib/resourceMeta";
import type { AdminAnalytics, AuditEntry, Paged } from "../../types";

const Stat = ({ label, value, sub }: { label: string; value: React.ReactNode; sub?: string }) => (
  <div className="rounded-2xl bg-white p-5 ring-1 ring-ink/10">
    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</p>
    <p className="mt-1 font-display text-3xl font-extrabold">{value}</p>
    {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
  </div>
);

// Horizontal bars: one hue, value labelled on each row.
function Bars({ data, label = (k: string) => k }: { data: Record<string, number>; label?: (k: string) => string }) {
  const entries = Object.entries(data).sort((a, b) => b[1] - a[1]);
  const max = Math.max(1, ...entries.map(([, v]) => v));
  if (!entries.length) return <p className="text-sm text-slate-500">No data yet.</p>;
  return (
    <ul className="space-y-2">
      {entries.map(([k, v]) => (
        <li key={k} className="grid grid-cols-[8rem_1fr_2.5rem] items-center gap-3 text-sm">
          <span className="truncate text-slate-600">{label(k)}</span>
          <span className="h-2.5 rounded-full bg-emerald-50">
            <span className="block h-full rounded-full bg-emerald-600" style={{ width: `${(v / max) * 100}%` }} />
          </span>
          <span className="text-right font-bold tabular-nums">{v}</span>
        </li>
      ))}
    </ul>
  );
}

const pretty = (s: string) => s.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

export default function AdminOverview() {
  const stats = useQuery({
    queryKey: ["admin", "analytics"],
    queryFn: () => withMockFallback<AdminAnalytics>(async () => (await api.get("/admin/analytics/summary")).data, mockAnalytics),
    retry: false,
  });
  const audit = useQuery({
    queryKey: ["admin", "audit"],
    queryFn: () => withMockFallback<Paged<AuditEntry>>(async () => (await api.get("/admin/audit-log", { params: { limit: 8 } })).data, mockAudit),
    retry: false,
  });
  if (stats.isLoading) return <Loader2 className="mx-auto my-24 size-8 animate-spin text-emerald-600" />;
  if (!stats.data) return <p className="p-10 text-center text-slate-600">Could not load analytics.</p>;
  const s = stats.data.data;

  return (
    <div className="mx-auto w-full max-w-5xl px-5 py-8 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-3xl font-extrabold tracking-[-0.03em]">Overview</h1>
        {stats.data.isMock && <DemoBadge />}
      </div>

      <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Members" value={s.users.total} sub={`+${s.users.new_last_30_days} in 30 days`} />
        <Stat label="Active listings" value={s.listings.total} sub={`+${s.listings.new_last_30_days} in 30 days`} />
        <Stat label="Exchanges" value={s.exchanges.total} sub={`${s.exchanges.completed} completed`} />
        <Stat label="Open reports" value={s.moderation.open_reports} sub={`${s.moderation.open_disputes} open dispute(s)`} />
      </div>

      <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Avg. time to approval" value={s.exchanges.avg_hours_to_approval === null ? "–" : `${s.exchanges.avg_hours_to_approval} h`} sub="request to owner approval" />
        <Stat label="Completion rate" value={s.exchanges.completion_rate === null ? "–" : `${s.exchanges.completion_rate}%`} sub="of finished requests" />
        <Stat label="Community verified" value={s.users.community_verified} sub={`${s.users.community_pending} pending`} />
        <Stat label="Hidden listings" value={s.listings.hidden} sub={`${s.users.suspended} suspended user(s)`} />
      </div>

      <div className="mt-8 grid gap-6 md:grid-cols-2">
        <section className="rounded-2xl bg-white p-5 ring-1 ring-ink/10">
          <h2 className="mb-4 font-display text-lg font-bold">Listings by category</h2>
          <Bars data={s.listings.by_category} label={(k) => categoryLabel(k as never)} />
        </section>
        <section className="rounded-2xl bg-white p-5 ring-1 ring-ink/10">
          <h2 className="mb-4 font-display text-lg font-bold">Exchanges by status</h2>
          <Bars data={s.exchanges.by_status} label={pretty} />
        </section>
      </div>

      <section className="mt-8">
        <h2 className="font-display text-lg font-bold">Recent admin activity</h2>
        <ul className="mt-3 divide-y divide-ink/5 rounded-2xl bg-white ring-1 ring-ink/10">
          {audit.data?.data.items.map((a) => (
            <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-3 text-sm">
              <span>
                <b>{a.admin.name}</b> · {a.action} · {a.target_type} #{a.target_id}
                {a.note && <span className="text-slate-500"> — {a.note}</span>}
              </span>
              <span className="text-xs text-slate-500">{ago(a.created_at)}</span>
            </li>
          ))}
          {audit.data && !audit.data.data.items.length && <li className="px-5 py-4 text-sm text-slate-500">No admin actions yet.</li>}
        </ul>
      </section>
    </div>
  );
}
