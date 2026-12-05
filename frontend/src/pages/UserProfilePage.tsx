import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Flag, Loader2 } from "lucide-react";
import ReportModal from "../components/ReportModal";
import { useAuthStore } from "../stores/authStore";
import { api } from "../lib/api";
import { imageSrc } from "../lib/resourceMeta";
import { withMockFallback } from "../mocks/withMockFallback";
import { mockReputation, mockReviews } from "../mocks/trust";
import DemoBadge from "../components/DemoBadge";
import { BadgeChip, ReputationLine, Stars } from "../components/ReputationBadges";
import type { Reputation, ReviewsResponse } from "../types";

// Public reputation page: score, badges and received reviews (P6-05).
export default function UserProfilePage() {
  const userId = Number(useParams().userId);
  const me = useAuthStore((st) => st.user);
  const [reporting, setReporting] = useState(false);

  const rep = useQuery({
    queryKey: ["reputation", userId],
    queryFn: () => withMockFallback<Reputation>(async () => (await api.get(`/users/${userId}/reputation`)).data, () => mockReputation(userId)),
    enabled: Number.isFinite(userId),
    retry: false,
  });
  const reviews = useQuery({
    queryKey: ["reviews", userId],
    queryFn: () => withMockFallback<ReviewsResponse>(async () => (await api.get(`/users/${userId}/reviews`)).data, mockReviews),
    enabled: Number.isFinite(userId),
    retry: false,
  });

  if (rep.isLoading) return <Loader2 className="mx-auto my-24 size-8 animate-spin text-emerald-600" />;
  if (rep.isError || !rep.data) {
    return (
      <div className="mx-auto my-auto max-w-md px-6 py-24 text-center">
        <h1 className="text-2xl font-extrabold">Neighbour not found</h1>
        <Link to="/discover" className="mt-4 inline-block font-bold text-emerald-700 underline">Back to discovery</Link>
      </div>
    );
  }
  const r = rep.data.data;
  const list = reviews.data?.data;

  return (
    <div className="w-full flex-1 bg-cream text-ink">
      <div className="mx-auto max-w-3xl px-5 py-10 sm:px-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-2xl bg-emerald-600 font-display text-2xl font-extrabold text-white">
              {r.avatar_url ? <img src={imageSrc(r.avatar_url)} alt={r.name} className="size-full object-cover" /> : r.name.charAt(0).toUpperCase()}
            </span>
            <h1 className="text-3xl font-extrabold tracking-[-0.03em]">{r.name}</h1>
          </div>
          {(rep.data.isMock || reviews.data?.isMock) && <DemoBadge />}
        </div>
        <p className="mt-2"><ReputationLine rep={r} /></p>
        {me && me.id !== r.user_id && r.user_id > 0 && (
          <button onClick={() => setReporting(true)} className="mt-3 flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-red-700">
            <Flag className="size-4" /> Report this user
          </button>
        )}

        <div className="mt-5 flex flex-wrap gap-2">
          {r.badges.length ? r.badges.map((b) => <BadgeChip key={b.key} badge={b} />) : <span className="text-sm text-slate-500">No badges yet</span>}
        </div>

        <h2 className="mt-10 font-display text-xl font-bold">Reviews {list ? `(${list.total})` : ""}</h2>
        <ul className="mt-4 space-y-3">
          {list?.items.map((v) => (
            <li key={v.id} className="rounded-2xl bg-white p-5 ring-1 ring-ink/10">
              <div className="flex items-center justify-between gap-3">
                <Stars value={v.rating} />
                <span className="text-xs text-slate-500">{new Date(v.created_at).toLocaleDateString()}</span>
              </div>
              <p className="mt-2 text-[15px]">{v.comment}</p>
              <p className="mt-2 text-xs text-slate-500">
                {v.reviewer.name}
                {v.resource_title ? ` · ${v.resource_title}` : ""}
              </p>
            </li>
          ))}
          {list && !list.items.length && <li className="rounded-2xl bg-white p-6 text-center text-slate-600 ring-1 ring-ink/10">No reviews yet.</li>}
        </ul>
      </div>
      {reporting && <ReportModal targetType="user" targetId={r.user_id} targetLabel={r.name} onClose={() => setReporting(false)} />}
    </div>
  );
}
