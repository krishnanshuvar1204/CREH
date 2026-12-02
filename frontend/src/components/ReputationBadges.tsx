import { Award, BadgeCheck, Gift, Handshake, Medal, Star, Trophy } from "lucide-react";
import type { Badge, Reputation } from "../types";

const icons: Record<string, typeof Award> = {
  verified: BadgeCheck,
  first_exchange: Handshake,
  reliable_5: Medal,
  pillar_25: Trophy,
  generous: Gift,
  super_lender: Award,
  top_rated: Star,
};

export function BadgeChip({ badge }: { badge: Badge }) {
  const Icon = icons[badge.key] ?? Award;
  return (
    <span
      title={badge.description}
      className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200"
    >
      <Icon className="size-3.5" /> {badge.label}
    </span>
  );
}

export function Stars({ value, size = "size-4" }: { value: number; size?: string }) {
  return (
    <span className="inline-flex" aria-label={`${value} out of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Star key={n} className={`${size} ${n <= Math.round(value) ? "fill-amber-500 text-amber-500" : "text-slate-300"}`} />
      ))}
    </span>
  );
}

// "4.6 · 12 reviews" or "New neighbour" for someone with no history yet.
export function ReputationLine({ rep }: { rep?: Reputation }) {
  if (!rep) return null;
  if (!rep.review_count && !rep.completed_exchanges) {
    return <span className="text-slate-600">New neighbour</span>;
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-slate-600">
      <Star className="size-4 fill-amber-500 text-amber-500" />
      <b className="text-ink">{rep.score.toFixed(1)}</b> · {rep.review_count} review{rep.review_count === 1 ? "" : "s"} ·{" "}
      {rep.completed_exchanges} exchange{rep.completed_exchanges === 1 ? "" : "s"}
    </span>
  );
}
