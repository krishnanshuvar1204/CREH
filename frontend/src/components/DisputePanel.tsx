import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, Handshake, Loader2, Scale, X } from "lucide-react";
import { api, apiError } from "../lib/api";
import { inr } from "../lib/money";
import { imageSrc } from "../lib/resourceMeta";
import type { Dispute } from "../types";
import { kindLabel, PhotoPicker, usePhotos } from "./DisputeModal";

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");

const inputCls =
  "w-full rounded-xl bg-white px-4 py-3 text-[15px] ring-1 ring-ink/15 transition placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600";

export function Evidence({ urls }: { urls: string[] }) {
  if (!urls.length) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {urls.map((u) => (
        <a key={u} href={imageSrc(u)} target="_blank" rel="noreferrer" className="block size-20 overflow-hidden rounded-xl bg-emerald-100 ring-1 ring-ink/10">
          <img src={imageSrc(u)} alt="Evidence" className="size-full object-cover" />
        </a>
      ))}
    </div>
  );
}

// How a given owner percentage splits a deposit, in words.
export const splitText = (ownerPercent: number, deposit: number) => {
  if (deposit <= 0) return ownerPercent > 0 ? "closed in the owner’s favour" : "closed in the borrower’s favour";
  const owner = Math.round((deposit * ownerPercent) / 100);
  return `owner ${inr(owner)} · borrower ${inr(deposit - owner)}`;
};

interface Props {
  requestId: number;
  onClose: () => void;
  onChanged: (message?: string) => void;
}

// The case between the two parties: both sides of the story, the deposit, and the way to settle without an admin.
export default function DisputePanel({ requestId, onClose, onChanged }: Props) {
  const [d, setD] = useState<Dispute | null | undefined>(undefined);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [percent, setPercent] = useState(50);
  const photos = usePhotos();

  const load = useCallback(async () => {
    try {
      setD((await api.get<Dispute | null>(`/requests/${requestId}/dispute`)).data);
    } catch (e) {
      setError(apiError(e, "Couldn’t load the case."));
      setD(null);
    }
  }, [requestId]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
      onChanged(done);
    } catch (e) {
      setError(e instanceof Error && !("response" in e) ? e.message : apiError(e, "That didn’t go through. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  const deposit = d?.deposit?.amount ?? 0;
  const iAmOwner = d?.my_role === "owner";
  const resolved = d?.status === "RESOLVED";

  return (
    <div className="fixed inset-0 z-[110] flex items-end justify-center bg-ink/50 backdrop-blur-sm sm:items-center sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Case details"
        onClick={(e) => e.stopPropagation()}
        className="rise flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[2rem] bg-cream shadow-[0_40px_80px_-20px_rgba(11,42,34,0.6)] sm:rounded-[2rem]"
      >
        <div className="flex items-center justify-between border-b border-ink/10 px-7 py-5">
          <div>
            <h2 className="text-2xl font-extrabold tracking-tight">{d ? kindLabel[d.kind] : "Case"}</h2>
            <p className="text-sm text-slate-600">{resolved ? "Resolved" : "Open · the deposit stays held"}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid size-10 place-items-center rounded-full text-slate-500 transition hover:bg-ink/5">
            <X className="size-5" />
          </button>
        </div>

        <div className="space-y-5 overflow-y-auto p-7">
          {d === undefined && <Loader2 className="mx-auto size-6 animate-spin text-emerald-700" />}
          {d === null && !error && <p className="text-sm text-slate-600">There is no case for this exchange.</p>}

          {d && (
            <>
              {d.deposit && (
                <p className="rounded-xl bg-white px-4 py-3 text-sm ring-1 ring-ink/10">
                  Deposit: <b>{inr(d.deposit.amount)}</b>{" "}
                  {resolved
                    ? d.deposit.status === "forfeited"
                      ? "· kept by the owner"
                      : d.deposit.status === "split"
                        ? `· split: owner ${inr(d.deposit.owner_share)}, borrower ${inr(d.deposit.amount - d.deposit.owner_share)}`
                        : d.deposit.status === "refund_pending"
                          ? "· refund on its way to the borrower"
                          : "· refunded to the borrower"
                    : "· held until this is settled"}
                </p>
              )}

              <section>
                <h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">
                  {d.opened_by === d.my_role ? "Your account" : `The ${d.opened_by === "owner" ? "owner" : "borrower"}’s account`}
                </h3>
                <p className="mt-1 whitespace-pre-wrap text-[15px]">{d.reason}</p>
                <Evidence urls={d.evidence_urls} />
              </section>

              <section>
                <h3 className="text-sm font-bold uppercase tracking-wide text-slate-500">
                  {d.opened_by === d.my_role ? `The ${iAmOwner ? "borrower" : "owner"}’s response` : "Your response"}
                </h3>
                {d.responded_at ? (
                  <>
                    <p className="mt-1 whitespace-pre-wrap text-[15px]">{d.response_text}</p>
                    <Evidence urls={d.response_evidence_urls} />
                  </>
                ) : d.can_respond ? (
                  <form
                    className="mt-2 space-y-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void run(async () => {
                        await api.post(`/disputes/${d.id}/respond`, { text: text.trim(), evidenceBase64: await photos.encode() });
                        setText("");
                      }, "Your response was sent.");
                    }}
                  >
                    <textarea
                      required
                      minLength={3}
                      maxLength={2000}
                      rows={3}
                      value={text}
                      onChange={(e) => setText(e.target.value)}
                      placeholder="Your side of the story…"
                      className={inputCls}
                    />
                    <PhotoPicker state={photos} />
                    <button
                      type="submit"
                      disabled={busy || text.trim().length < 3}
                      className="flex items-center gap-2 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {busy && <Loader2 className="size-4 animate-spin" />} Send response
                    </button>
                    {d.response_due_at && <p className="text-xs text-slate-500">Please respond by {when(d.response_due_at)}. After that an admin can decide without it.</p>}
                  </form>
                ) : (
                  <p className="mt-1 text-sm text-slate-600">
                    No response yet{d.response_due_at ? ` (they have until ${when(d.response_due_at)})` : ""}.
                  </p>
                )}
              </section>

              {resolved ? (
                <section className="rounded-2xl bg-white p-4 ring-1 ring-ink/10">
                  <h3 className="flex items-center gap-2 font-bold">
                    <Check className="size-4 text-emerald-700" />
                    {d.resolution === "SETTLEMENT" ? "Settled by both of you" : "Decided by an admin"}
                  </h3>
                  <p className="mt-1 text-sm text-slate-700">
                    {d.resolved_owner_percent === 0
                      ? "In favour of the borrower: the deposit goes back in full."
                      : d.resolved_owner_percent === 100
                        ? "In favour of the owner: the owner keeps the deposit."
                        : `Split ${d.resolved_owner_percent}% to the owner · ${splitText(d.resolved_owner_percent ?? 0, deposit)}.`}
                  </p>
                  {d.admin_notes && <p className="mt-2 text-sm text-slate-600">Note: {d.admin_notes}</p>}
                </section>
              ) : d.escalated_at ? (
                <section className="rounded-2xl bg-amber-50 p-4 ring-1 ring-amber-200">
                  <h3 className="flex items-center gap-2 font-bold text-amber-950">
                    <Scale className="size-4 text-amber-700" /> Raised to admin
                  </h3>
                  <p className="mt-1 text-sm text-amber-900">
                    Both sides countered without reaching an agreement. An admin will review both sides and decide the split.
                  </p>
                  {d.proposed_owner_percent !== null && (
                    <p className="mt-2 text-xs text-amber-800">
                      Last proposal on record: owner {d.proposed_owner_percent}% ({splitText(d.proposed_owner_percent, deposit)}).
                    </p>
                  )}
                </section>
              ) : (
                <section className="rounded-2xl bg-white p-4 ring-1 ring-ink/10">
                  <h3 className="flex items-center gap-2 font-bold">
                    <Handshake className="size-4 text-emerald-700" /> Agree a split (no admin needed)
                  </h3>
                  {d.proposed_owner_percent !== null && (
                    <div className="mt-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-950">
                      {d.can_accept ? "The other person proposed" : "You proposed"}: owner gets <b>{d.proposed_owner_percent}%</b> ({splitText(d.proposed_owner_percent, deposit)}).
                      {d.can_accept && (
                        <button
                          disabled={busy}
                          onClick={() => run(() => api.post(`/disputes/${d.id}/settlement/accept`), "Settlement accepted. The case is closed.")}
                          className="mt-2 flex items-center gap-2 rounded-full bg-emerald-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                        >
                          {busy && <Loader2 className="size-4 animate-spin" />} Accept this
                        </button>
                      )}
                    </div>
                  )}
                  <label className="mt-3 block text-sm font-semibold">
                    Owner receives {percent}% <span className="font-normal text-slate-600">· {splitText(percent, deposit)}</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={5}
                      value={percent}
                      onChange={(e) => setPercent(Number(e.target.value))}
                      className="mt-2 w-full accent-emerald-600"
                    />
                  </label>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <button
                      disabled={busy}
                      onClick={() => run(() => api.post(`/disputes/${d.id}/settlement`, { ownerPercent: percent }), "Proposal sent. They can accept or counter it.")}
                      className="rounded-full bg-white px-4 py-2 text-sm font-bold ring-1 ring-ink/15 transition hover:ring-emerald-600 disabled:opacity-50"
                    >
                      {d.proposed_owner_percent !== null ? "Send a different proposal" : "Propose this split"}
                    </button>
                    {d.can_escalate && (
                      <button
                        disabled={busy}
                        onClick={() => run(() => api.post(`/disputes/${d.id}/escalate`), "Case raised to an admin for review.")}
                        className="flex items-center gap-1.5 rounded-full bg-ink px-4 py-2 text-sm font-bold text-white transition hover:bg-ink/90 disabled:opacity-50"
                      >
                        {busy ? <Loader2 className="size-4 animate-spin" /> : <Scale className="size-4" />}
                        Raise to admin
                      </button>
                    )}
                  </div>
                  <p className="mt-2 text-xs text-slate-500">
                    {d.can_escalate
                      ? "Both sides have countered. You can keep negotiating or raise this case to an admin."
                      : "If both sides counter once and still can’t agree, you can raise this case to an admin."}
                  </p>
                </section>
              )}
            </>
          )}

          {error && (
            <p role="alert" className="flex items-start gap-2 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
