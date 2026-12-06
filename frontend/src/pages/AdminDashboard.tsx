import { useCallback, useEffect, useState } from "react";
import { api, apiError } from "../lib/api";
import { withMockFallback } from "../mocks/withMockFallback";
import { mockDisputes } from "../mocks/fixtures";
import DemoBadge from "../components/DemoBadge";
import { isAdmin as hasAdminRole, useAuthStore } from "../stores/authStore";
import { Link } from "react-router-dom";
import {
  ShieldAlert,
  MessageCircle,
  X,
  Check,
  Loader2,
  AlertTriangle,
  Scale,
  Inbox,
  Quote,
  CircleCheck,
  Clock,
  Wallet,
} from "lucide-react";
import ChatModal from "../components/ChatModal";
import { Evidence, splitText } from "../components/DisputePanel";
import { kindLabel } from "../components/DisputeModal";
import { inr } from "../lib/money";
import type { AdminDispute, Payout } from "../types";

type Filter = "OPEN" | "RESOLVED" | "PAYOUTS";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");

const QUICK_SPLITS = [
  { label: "Full refund to borrower", value: 0 },
  { label: "Split 50 / 50", value: 50 },
  { label: "Owner keeps the deposit", value: 100 },
];

export default function AdminDashboard() {
  const [disputes, setDisputes] = useState<AdminDispute[]>([]);
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>("OPEN");
  const [activeChat, setActiveChat] = useState<any>(null);
  const [ruling, setRuling] = useState<AdminDispute | null>(null);
  const [percent, setPercent] = useState(0);
  const [notes, setNotes] = useState("");
  const [itemRecovered, setItemRecovered] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [paying, setPaying] = useState<Payout | null>(null);
  const [payNote, setPayNote] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const user = useAuthStore((st) => st.user);
  const isAdmin = hasAdminRole(user);
  const [isMock, setIsMock] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await withMockFallback(
        async () => {
          const [open, resolved, pending] = await Promise.all([
            api.get<AdminDispute[]>("/disputes", { params: { state: "open" } }),
            api.get<AdminDispute[]>("/disputes", { params: { state: "resolved" } }),
            api.get<Payout[]>("/admin/payouts", { params: { state: "pending" } }),
          ]);
          return { disputes: [...open.data, ...resolved.data], payouts: pending.data };
        },
        () => ({ disputes: mockDisputes(), payouts: [] as Payout[] })
      );
      setDisputes(res.data.disputes);
      setPayouts(res.data.payouts);
      setIsMock(res.isMock);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  if (!isAdmin) {
    return (
      <div className="mx-auto my-auto max-w-md px-6 py-24 text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-red-100 text-red-700">
          <ShieldAlert className="size-7" />
        </span>
        <h1 className="mt-6 text-3xl font-extrabold tracking-tight text-ink">Admins only</h1>
        <p className="mt-2 text-slate-600">This area is reserved for CREH administrators.</p>
        <Link to="/" className="mt-8 inline-block rounded-full bg-ink px-7 py-3.5 font-bold text-white transition hover:-translate-y-0.5">
          Back to home
        </Link>
      </div>
    );
  }

  const openRuling = (dispute: AdminDispute) => {
    setRuling(dispute);
    // Start from what the parties themselves proposed, otherwise a full refund.
    setPercent(dispute.proposed_owner_percent ?? 0);
    setNotes("");
    setItemRecovered(false);
    setError("");
  };

  // No recorded return and a full refund asked for: the admin must confirm the owner really has the item back.
  const needsRecoveryConfirm = !!ruling && !ruling.item_returned && percent === 0;

  const handleResolve = async () => {
    if (!ruling) return;
    setSubmitting(true);
    setError("");
    try {
      await api.post(`/disputes/${ruling.id}/resolve`, { ownerPercent: percent, adminNotes: notes.trim(), itemRecovered: needsRecoveryConfirm ? itemRecovered : undefined });
      setRuling(null);
      await load();
      setToast(`Case #${ruling.id} resolved.`);
    } catch (e) {
      setError(apiError(e, "We couldn’t resolve this case. Please try again."));
    } finally {
      setSubmitting(false);
    }
  };

  const handleMarkPaid = async () => {
    if (!paying) return;
    setSubmitting(true);
    setError("");
    try {
      await api.post(`/admin/payouts/${paying.payment_id}/paid`, { note: payNote.trim() || undefined });
      setPaying(null);
      await load();
      setToast("Marked as paid out.");
    } catch (e) {
      setError(apiError(e, "Couldn’t update the payout."));
    } finally {
      setSubmitting(false);
    }
  };

  const open = disputes.filter((d) => d.status === "OPEN");
  const resolved = disputes.filter((d) => d.status === "RESOLVED");
  const shown = filter === "OPEN" ? open : resolved;

  const tabs: { id: Filter; label: string; count: number }[] = [
    { id: "OPEN", label: "Open", count: open.length },
    { id: "RESOLVED", label: "Resolved", count: resolved.length },
    { id: "PAYOUTS", label: "Owner payouts", count: payouts.length },
  ];

  const chatFor = (d: AdminDispute) => ({
    id: d.request.id,
    resource: { title: d.resource.title, owner: { id: d.owner.id, name: d.owner.name } },
    requester: { id: d.borrower.id, name: d.borrower.name },
  });

  return (
    <div className="relative w-full flex-1 bg-cream text-ink">
      <div className="mx-auto w-full max-w-5xl px-5 py-10 sm:px-8 lg:py-14">
        <div className="rise flex flex-wrap items-center justify-between gap-5">
          <div className="flex items-center gap-5">
            <span className="grid size-16 place-items-center rounded-2xl bg-ink text-emerald-300">
              <Scale className="size-8" />
            </span>
            <div>
              <h1 className="text-3xl font-extrabold tracking-[-0.03em] sm:text-4xl">Disputes &amp; deposits</h1>
              <p className="mt-1 text-slate-600">Read both sides, then decide how the deposit is split.</p>
            </div>
          </div>
          {isMock && <DemoBadge />}
          {!loading && open.length > 0 && (
            <p className="flex items-center gap-2 rounded-full bg-red-100 px-4 py-2 text-sm font-bold text-red-800">
              <AlertTriangle className="size-4" /> {open.length} open {open.length === 1 ? "case" : "cases"}
            </p>
          )}
        </div>

        <div role="tablist" className="mt-10 flex gap-2 overflow-x-auto border-b border-ink/10 [scrollbar-width:none]">
          {tabs.map(({ id, label, count }) => (
            <button
              key={id}
              role="tab"
              aria-selected={filter === id}
              onClick={() => setFilter(id)}
              className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-[15px] font-bold transition ${
                filter === id ? "border-emerald-600 text-emerald-800" : "border-transparent text-slate-500 hover:text-ink"
              }`}
            >
              {label}
              <span className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${filter === id ? "bg-emerald-100" : "bg-ink/5"}`}>{count}</span>
            </button>
          ))}
        </div>

        <div className="mt-8" role="tabpanel">
          {loading ? (
            <ul className="space-y-4">
              {[0, 1].map((i) => (
                <li key={i} className="animate-pulse space-y-3 rounded-2xl bg-white p-6 ring-1 ring-ink/5">
                  <div className="h-5 w-1/3 rounded bg-slate-200" />
                  <div className="h-16 rounded-xl bg-slate-100" />
                  <div className="h-4 w-2/3 rounded bg-slate-100" />
                </li>
              ))}
            </ul>
          ) : filter === "PAYOUTS" ? (
            payouts.length === 0 ? (
              <Empty title="No payouts waiting" text="When a case awards part of a deposit to an owner, it shows up here so you can pay them out." />
            ) : (
              <ul className="space-y-4">
                {payouts.map((p) => (
                  <li key={p.payment_id} className="rounded-2xl bg-white p-6 ring-1 ring-ink/10">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-slate-500">Request #{p.request_id}</p>
                        <h2 className="font-display text-xl font-bold leading-tight">{p.resource_title}</h2>
                      </div>
                      <span className="flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-sm font-bold text-amber-900">
                        <Wallet className="size-4" /> Pay {inr(p.owner_share)}
                      </span>
                    </div>
                    <p className="mt-3 text-sm text-slate-700">
                      Owner <b>{p.owner.name}</b> ({p.owner.email}) was awarded {inr(p.owner_share)} of the {inr(p.deposit)} deposit paid by {p.borrower.name}.
                    </p>
                    {p.refund_pending && (
                      <p className="mt-2 flex items-start gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">
                        <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                        The borrower’s refund has not gone through yet{p.refund_error ? `: ${p.refund_error}` : ""}. It is retried automatically.
                      </p>
                    )}
                    <div className="mt-4 flex justify-end border-t border-ink/5 pt-4">
                      <button
                        onClick={() => {
                          setPaying(p);
                          setPayNote("");
                          setError("");
                        }}
                        className="flex items-center gap-2 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700"
                      >
                        <Check className="size-4" /> Mark as paid out
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )
          ) : shown.length === 0 ? (
            <Empty
              title={filter === "OPEN" ? "All clear" : "Nothing here"}
              text={filter === "OPEN" ? "There are no open cases right now." : "No cases match this view."}
            />
          ) : (
            <ul className="space-y-5">
              {shown.map((d) => {
                const isOpen = d.status === "OPEN";
                const amount = d.deposit?.amount ?? 0;
                return (
                  <li key={d.id} className="rounded-2xl bg-white p-6 ring-1 ring-ink/10 transition duration-300 hover:shadow-[0_16px_32px_-20px_rgba(11,42,34,0.35)]">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-sm font-semibold text-slate-500">
                          Case #{d.id} · {kindLabel[d.kind]}
                        </p>
                        <h2 className="font-display text-2xl font-bold leading-tight tracking-tight">{d.resource.title}</h2>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {isOpen && d.escalated_at && (
                          <span className="flex items-center gap-1.5 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-900">
                            <Scale className="size-3.5" /> Raised to admin
                          </span>
                        )}
                        <span
                          className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold ${
                            isOpen ? "bg-red-100 text-red-800" : "bg-emerald-100 text-emerald-900"
                          }`}
                        >
                          {isOpen ? <AlertTriangle className="size-3.5" /> : <CircleCheck className="size-3.5" />}
                          {isOpen ? "Open" : "Resolved"}
                        </span>
                      </div>
                    </div>

                    <div className="mt-5 grid gap-3 sm:grid-cols-3">
                      <div className="min-w-0 rounded-xl bg-cream p-4 text-sm">
                        <p className="mb-1 text-xs font-semibold text-slate-500">Owner</p>
                        <span className="font-semibold">{d.owner.name}</span>
                      </div>
                      <div className="min-w-0 rounded-xl bg-cream p-4 text-sm">
                        <p className="mb-1 text-xs font-semibold text-slate-500">Borrower</p>
                        <span className="font-semibold">{d.borrower.name}</span>
                      </div>
                      <div className="min-w-0 rounded-xl bg-cream p-4 text-sm">
                        <p className="mb-1 text-xs font-semibold text-slate-500">Deposit</p>
                        <span className="font-semibold">{d.deposit ? inr(d.deposit.amount) : "None"}</span>
                        {d.deposit && <span className="block text-xs text-slate-500">{d.deposit.status.replace("_", " ")}</span>}
                      </div>
                    </div>

                    <div className="mt-4 flex gap-3 rounded-xl bg-amber-50 p-4 text-amber-950">
                      <Quote className="mt-0.5 size-4 shrink-0 text-amber-700" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold uppercase tracking-wide text-amber-800">
                          {d.raised_by.name} ({d.raised_by.role === "owner" ? "owner" : "borrower"}) opened this case
                        </p>
                        <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{d.reason}</p>
                        <Evidence urls={d.evidence_urls} />
                      </div>
                    </div>

                    <div className="mt-3 flex gap-3 rounded-xl bg-sky-50 p-4 text-sky-950">
                      <Quote className="mt-0.5 size-4 shrink-0 text-sky-700" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold uppercase tracking-wide text-sky-800">Other party’s response</p>
                        {d.responded_at ? (
                          <>
                            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed">{d.response_text}</p>
                            <Evidence urls={d.response_evidence_urls} />
                          </>
                        ) : (
                          <p className="mt-1 text-sm">
                            {d.awaiting_response
                              ? `No response yet. They have until ${when(d.response_due_at)}; you can decide after that.`
                              : "They did not respond in time."}
                          </p>
                        )}
                      </div>
                    </div>

                    {isOpen && d.proposed_owner_percent !== null && (
                      <p className="mt-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
                        Latest settlement proposal: owner {d.proposed_owner_percent}% ({splitText(d.proposed_owner_percent, amount)}). They have not agreed yet.
                      </p>
                    )}

                    {isOpen ? (
                      <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-ink/5 pt-5">
                        <button
                          disabled={!d.can_decide}
                          onClick={() => openRuling(d)}
                          className="flex items-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm font-bold text-white transition hover:-translate-y-0.5 disabled:translate-y-0 disabled:opacity-50"
                        >
                          {d.can_decide ? <Scale className="size-4" /> : <Clock className="size-4" />}
                          {d.can_decide ? "Decide" : "Waiting for their response"}
                        </button>
                        <button
                          onClick={() => setActiveChat(chatFor(d))}
                          className="ml-auto flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-sm font-bold ring-1 ring-ink/15 transition hover:ring-emerald-600"
                        >
                          <MessageCircle className="size-4" /> Open chat
                        </button>
                      </div>
                    ) : (
                      <div className="mt-5 border-t border-ink/5 pt-5 text-sm">
                        <p className="text-xs font-semibold text-slate-500">
                          {d.resolution === "SETTLEMENT" ? "Settled by both parties" : "Decided by an admin"} · {when(d.resolved_at)}
                        </p>
                        <p className="mt-1 leading-relaxed text-slate-700">
                          Owner received {d.resolved_owner_percent}% ({splitText(d.resolved_owner_percent ?? 0, amount)}).
                        </p>
                        {d.admin_notes && <p className="mt-1 leading-relaxed text-slate-700">{d.admin_notes}</p>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {toast && (
        <div role="status" className="rise fixed bottom-6 left-1/2 z-[120] flex -translate-x-1/2 items-center gap-2.5 rounded-full bg-ink px-5 py-3 text-sm font-semibold text-white shadow-[0_18px_40px_-12px_rgba(11,42,34,0.5)]">
          <Check className="size-4 text-emerald-300" /> {toast}
        </div>
      )}

      {/* Ruling dialog */}
      {ruling && (
        <Dialog label="Decide the case" onClose={() => setRuling(null)}>
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-2xl font-extrabold tracking-tight">Decide the case</h2>
              <p className="mt-1 text-sm text-slate-600">
                “{ruling.resource.title}”{ruling.deposit ? ` · ${inr(ruling.deposit.amount)} deposit` : " · no deposit held"}. Both parties are told your decision and note. This can’t be undone.
              </p>
            </div>
            <CloseButton onClick={() => setRuling(null)} />
          </div>

          <div className="mt-5 flex flex-wrap gap-2">
            {QUICK_SPLITS.map((q) => (
              <button
                key={q.value}
                type="button"
                onClick={() => setPercent(q.value)}
                className={`rounded-full px-3.5 py-2 text-xs font-bold transition ${percent === q.value ? "bg-ink text-white" : "bg-white ring-1 ring-ink/15 hover:ring-emerald-600"}`}
              >
                {q.label}
              </button>
            ))}
          </div>
          <label className="mt-4 block text-sm font-semibold">
            Owner receives {percent}% <span className="font-normal text-slate-600">· {splitText(percent, ruling.deposit?.amount ?? 0)}</span>
            <input type="range" min={0} max={100} step={5} value={percent} onChange={(e) => setPercent(Number(e.target.value))} className="mt-2 w-full accent-emerald-600" />
          </label>
          {needsRecoveryConfirm && (
            <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-950 ring-1 ring-amber-200">
              <input type="checkbox" checked={itemRecovered} onChange={(e) => setItemRecovered(e.target.checked)} className="mt-1 size-4 accent-emerald-600" />
              <span>
                <span className="font-bold">The borrower never recorded a return.</span> A full refund is only possible once you have confirmed the owner has the item back.
                Otherwise award the owner part or all of the deposit.
              </span>
            </label>
          )}
          {percent > 0 && ruling.deposit && (
            <p className="mt-2 text-xs text-slate-600">The owner’s {inr(Math.round((ruling.deposit.amount * percent) / 100))} will appear under “Owner payouts” for you to pay out.</p>
          )}

          <label htmlFor="notes" className="mb-1.5 mt-4 block text-sm font-semibold">Decision note</label>
          <textarea
            id="notes"
            autoFocus
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Explain your decision. Both parties can see this."
            className="w-full rounded-xl bg-white px-4 py-3 text-[15px] ring-1 ring-ink/15 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />

          {error && <ErrorLine text={error} />}

          <div className="mt-6 flex justify-end gap-3">
            <button onClick={() => setRuling(null)} className="rounded-full bg-white px-5 py-2.5 text-sm font-bold ring-1 ring-ink/15 transition hover:ring-emerald-600">
              Cancel
            </button>
            <button
              onClick={handleResolve}
              disabled={submitting || notes.trim().length < 3 || (needsRecoveryConfirm && !itemRecovered)}
              className="flex items-center gap-2 rounded-full bg-ink px-5 py-2.5 text-sm font-bold text-white transition hover:-translate-y-0.5 disabled:translate-y-0 disabled:opacity-60"
            >
              {submitting && <Loader2 className="size-4 animate-spin" />}
              Confirm decision
            </button>
          </div>
        </Dialog>
      )}

      {/* Payout dialog */}
      {paying && (
        <Dialog label="Mark as paid out" onClose={() => setPaying(null)}>
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-2xl font-extrabold tracking-tight">Mark as paid out</h2>
              <p className="mt-1 text-sm text-slate-600">
                Confirm you sent {inr(paying.owner_share)} to {paying.owner.name} ({paying.owner.email}) outside the app.
              </p>
            </div>
            <CloseButton onClick={() => setPaying(null)} />
          </div>
          <label htmlFor="paynote" className="mb-1.5 mt-5 block text-sm font-semibold">Reference (optional)</label>
          <input
            id="paynote"
            value={payNote}
            onChange={(e) => setPayNote(e.target.value)}
            placeholder="e.g. UPI ref 1234"
            className="w-full rounded-xl bg-white px-4 py-3 text-[15px] ring-1 ring-ink/15 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
          />
          {error && <ErrorLine text={error} />}
          <div className="mt-6 flex justify-end gap-3">
            <button onClick={() => setPaying(null)} className="rounded-full bg-white px-5 py-2.5 text-sm font-bold ring-1 ring-ink/15 transition hover:ring-emerald-600">
              Cancel
            </button>
            <button
              onClick={handleMarkPaid}
              disabled={submitting}
              className="flex items-center gap-2 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-60"
            >
              {submitting && <Loader2 className="size-4 animate-spin" />} Confirm
            </button>
          </div>
        </Dialog>
      )}

      {activeChat && <ChatModal request={activeChat} currentUser={user} onClose={() => setActiveChat(null)} />}
    </div>
  );
}

function Empty({ title, text }: { title: string; text: string }) {
  return (
    <div className="rounded-3xl border border-dashed border-ink/20 px-6 py-16 text-center">
      <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-emerald-100 text-emerald-700">
        <Inbox className="size-6" />
      </span>
      <p className="mt-4 font-display text-xl font-bold">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-slate-600">{text}</p>
    </div>
  );
}

function Dialog({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[110] flex items-end justify-center bg-ink/50 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        onClick={(e) => e.stopPropagation()}
        className="rise max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-t-[2rem] bg-cream p-7 shadow-[0_40px_80px_-20px_rgba(11,42,34,0.6)] sm:rounded-[2rem]"
      >
        {children}
      </div>
    </div>
  );
}

const CloseButton = ({ onClick }: { onClick: () => void }) => (
  <button onClick={onClick} aria-label="Close" className="grid size-10 shrink-0 place-items-center rounded-full text-slate-500 transition hover:bg-ink/5">
    <X className="size-5" />
  </button>
);

const ErrorLine = ({ text }: { text: string }) => (
  <p role="alert" className="mt-3 flex items-start gap-2 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
    <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {text}
  </p>
);
