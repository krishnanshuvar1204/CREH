import { useCallback, useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarDays,
  MapPin,
  PackageCheck,
  X,
  CreditCard,
  Package,
  Star,
  ShieldAlert,
  CheckCircle,
  ArrowLeftRight,
  Pencil,
  Pause,
  Play,
  Trash2,
  Plus,
  MessageCircle,
  Loader2,
  Check,
  Inbox,
  Gift,
  Clock,
  AlertTriangle,
  Mail,
  Phone,
  Flag,
} from "lucide-react";
import { api, apiError } from "../lib/api";
import { withMockFallback } from "../mocks/withMockFallback";
import { mockRequests, mockResources } from "../mocks/fixtures";
import DemoBadge from "../components/DemoBadge";
import { isAdmin as hasAdminRole, useAuthStore } from "../stores/authStore";
import { Link, useNavigate } from "react-router-dom";
import ChatModal from "../components/ChatModal";
import DisputeModal, { PhotoPicker, usePhotos } from "../components/DisputeModal";
import DisputePanel from "../components/DisputePanel";
import ReportModal from "../components/ReportModal";
import ReviewModal from "../components/ReviewModal";
import { BadgeChip, ReputationLine } from "../components/ReputationBadges";
import { mockPendingReviews, mockReputation } from "../mocks/trust";
import type { PendingReview, Reputation } from "../types";
import ResourceFormModal from "../components/ResourceFormModal";
import { categoryLabel, imageSrc, radiusLabel } from "../lib/resourceMeta";
import { depositOf, inr } from "../lib/money";

type Tab = "borrowing" | "lending" | "items";

const statusStyle: Record<string, { label: string; cls: string }> = {
  PENDING: { label: "Awaiting owner", cls: "bg-amber-100 text-amber-900" },
  APPROVED: { label: "Approved · arrange pickup", cls: "bg-sky-100 text-sky-900" },
  ACTIVE: { label: "In use", cls: "bg-emerald-100 text-emerald-900" },
  OVERDUE: { label: "Overdue", cls: "bg-red-100 text-red-800" },
  CANCELLED: { label: "Cancelled", cls: "bg-slate-100 text-slate-600" },
  EXPIRED: { label: "Expired · no answer", cls: "bg-slate-100 text-slate-600" },
  RESOLVED_REFUNDED: { label: "Resolved · deposit refunded", cls: "bg-slate-100 text-slate-700" },
  RESOLVED_PAID_TO_OWNER: { label: "Resolved · owner awarded", cls: "bg-slate-100 text-slate-700" },
  SUPERSEDED: { label: "Item went to someone else", cls: "bg-slate-100 text-slate-600" },
  RETURNED_PENDING_REVIEW: { label: "Returned · in review", cls: "bg-violet-100 text-violet-900" },
  COMPLETED: { label: "Completed", cls: "bg-slate-100 text-slate-700" },
  REJECTED: { label: "Declined", cls: "bg-red-100 text-red-800" },
  DISPUTED: { label: "Disputed", cls: "bg-red-100 text-red-800" },
};

const fmtDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }) : "";

// Who has to act next (drives the "needs your action" counter).
const hasUnpaidDeposit = (r: any) => depositOf(r.security_deposit_amount) > 0 && !r.deposit_paid;

// The owner may claim a non-return this many days after the due date (mirrors the server's NON_RETURN_CLAIM_DAYS default).
const NON_RETURN_CLAIM_DAYS = 3;
const claimableFrom = (r: any) => (r.due_date ? new Date(r.due_date).getTime() + NON_RETURN_CLAIM_DAYS * 86_400_000 : Infinity);

// The owner may report a no-show this many hours after the pickup date started (mirrors NO_SHOW_REPORT_AFTER_HOURS).
// The server enforces it; this only decides whether the button is enabled.
const NO_SHOW_REPORT_AFTER_HOURS = 24;
const noShowReportableFrom = (r: any) => {
  const since = r.requested_start ?? r.approved_at;
  return since ? new Date(since).getTime() + NO_SHOW_REPORT_AFTER_HOURS * 3_600_000 : Infinity;
};

// Handover is two-sided. The borrower's claim ("I received it") is pending until the owner confirms or objects.
const claimPending = (r: any) => !!r.borrower_confirmed_pickup_at && !r.pickup_denied_at;
// Mirrors the server: a paying borrower cannot cancel once the pickup date started or after claiming receipt.
const borrowerCanCancel = (r: any) => {
  if (r.status === "PENDING") return true;
  if (r.status !== "APPROVED") return false;
  const started = !!r.requested_start && Date.now() >= new Date(r.requested_start).getTime();
  return !(claimPending(r) || (r.deposit_paid && started));
};

// Mirrors the server: with a held deposit the owner has this many days before silence releases it.
const OWNER_REVIEW_MAX_DAYS = 14;

// One short line about where the deposit stands.
const depositLine = (r: any): string => {
  const d = r.deposit;
  const amount = inr(r.security_deposit_amount);
  if (!d) return `${amount} deposit${r.deposit_paid ? " · paid" : " · unpaid"}`;
  switch (d.status) {
    case "unpaid":
      return `${amount} deposit · unpaid`;
    case "held":
      return `${amount} deposit · held until the item is back`;
    case "refund_pending":
      return `${amount} deposit · refund on its way`;
    case "refunded":
      return `${amount} deposit · refunded`;
    case "split":
      return `${amount} deposit · ${inr(d.owner_share)} to owner, ${inr(d.amount - d.owner_share)} refunded`;
    case "forfeited":
      return `${amount} deposit · kept by the owner`;
    default:
      return `${amount} deposit`;
  }
};
const borrowerActs = (r: any) =>
  (r.status === "APPROVED" && hasUnpaidDeposit(r)) || r.status === "ACTIVE" || r.status === "OVERDUE";
const ownerActs = (r: any) =>
  r.status === "PENDING" ||
  r.status === "RETURNED_PENDING_REVIEW" ||
  (r.status === "APPROVED" && !hasUnpaidDeposit(r));

const prettyStatus = (s: string) =>
  statusStyle[s] ?? { label: s.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()), cls: "bg-slate-100 text-slate-700" };

function StatusPill({ status }: { status: string }) {
  const { label, cls } = prettyStatus(status);
  return <span className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${cls}`}>{label}</span>;
}

export default function DashboardPage() {
  const navigate = useNavigate();
  const user = useAuthStore((st) => st.user);
  const userId = user?.id;
  const userName = user?.name ?? "You";
  const [isMock, setIsMock] = useState(false);
  const [requests, setRequests] = useState<any[]>([]);
  const [myResources, setMyResources] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<Tab>("borrowing");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [deleting, setDeleting] = useState<any>(null);
  const [activeChat, setActiveChat] = useState<any>(null);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "err" } | null>(null);
  const [openingCase, setOpeningCase] = useState<{ req: any; role: "owner" | "borrower" } | null>(null);
  const [viewingCase, setViewingCase] = useState<number | null>(null);
  const [returning, setReturning] = useState<any>(null);
  const returnPhotos = usePhotos();
  const [noShowFor, setNoShowFor] = useState<any>(null);
  const [penalize, setPenalize] = useState(false);
  const [reportingLender, setReportingLender] = useState<{ id: number; name: string; requestId: number } | null>(null);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const res = await withMockFallback(
        async () => {
          const [reqRes, resRes] = await Promise.all([api.get("/users/me/requests"), api.get("/users/me/resources")]);
          return { requests: reqRes.data as any[], resources: resRes.data as any[] };
        },
        () => ({ requests: mockRequests(userId, userName) as any[], resources: mockResources() as any[] })
      );
      setRequests(res.data.requests);
      setMyResources(res.data.resources);
      setIsMock(res.isMock);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [userId, userName]);

  useEffect(() => {
    load();
  }, [load]);

  // Trust (P6-05): my reputation and the exchanges I still owe a review for.
  const qc = useQueryClient();
  const [reviewing, setReviewing] = useState<PendingReview | null>(null);
  const repQuery = useQuery({
    queryKey: ["reputation", userId],
    queryFn: () => withMockFallback<Reputation>(async () => (await api.get(`/users/${userId}/reputation`)).data, () => mockReputation(userId!)),
    enabled: !!userId,
    retry: false,
  });
  const pendingQuery = useQuery({
    queryKey: ["pending-reviews", userId],
    queryFn: () => withMockFallback<PendingReview[]>(async () => (await api.get("/users/me/pending-reviews")).data, mockPendingReviews),
    enabled: !!userId,
    retry: false,
  });
  const pendingByRequest = new Map((pendingQuery.data?.data ?? []).map((p) => [p.request_id, p]));

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  if (!user) {
    return (
      <div className="mx-auto my-auto max-w-md px-6 py-24 text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-emerald-100 text-emerald-700">
          <Inbox className="size-7" />
        </span>
        <h1 className="mt-6 text-3xl font-extrabold tracking-tight text-ink">Your dashboard awaits</h1>
        <p className="mt-2 text-slate-600">Log in to manage your requests, deposits and shared items.</p>
        <Link to="/auth" className="mt-8 inline-block rounded-full bg-emerald-600 px-7 py-3.5 font-bold text-white transition hover:bg-emerald-700">
          Log in or sign up
        </Link>
      </div>
    );
  }

  // Actions
  const act = async (reqId: number, path: string, okText: string, body?: object) => {
    setBusyId(reqId);
    try {
      await api.post(`/requests/${reqId}/${path}`, body);
      await load();
      setToast({ text: okText, tone: "ok" });
    } catch (e: any) {
      setToast({ text: apiError(e, "That didn’t go through. Please try again."), tone: "err" });
    } finally {
      setBusyId(null);
    }
  };

  const handleApprove = (id: number) => act(id, "approve", "Request approved. The exact pickup spot is now shared with the borrower.");
  const handleReject = (id: number) => act(id, "reject", "Request declined.");
  const handleCancel = (id: number) => act(id, "cancel", "Request cancelled.");
  const handlePickup = (id: number, donation: boolean) =>
    act(id, "pickup", donation ? "Handed over. This gift is complete." : "Handover confirmed. The loan is now active.");
  const submitNoShow = async () => {
    const req = noShowFor;
    if (!req) return;
    setNoShowFor(null);
    await act(
      req.id,
      "no-show",
      penalize ? "No-show reported. The deposit is refunded and their reputation was lowered." : "No-show reported. The deposit is refunded; their reputation is unchanged.",
      { penalize }
    );
    setPenalize(false);
  };
  const handleReceived = (id: number) => act(id, "received", "Thanks. The owner has been asked to confirm. If they do not object, the loan starts automatically.");
  const handleNotReceived = (id: number) => act(id, "not-received", "Noted. The borrower's claim will not start the loan.");
  const handlePay = async (req: any) => {
    const key = import.meta.env.VITE_RAZORPAY_KEY_ID;
    if (!key) {
      setToast({ text: "Razorpay key is not configured.", tone: "err" });
      return;
    }
    if (!window.Razorpay) {
      setToast({ text: "Razorpay checkout failed to load. Please refresh the page.", tone: "err" });
      return;
    }

    setBusyId(req.id);
    try {
      // The server decides the amount: it is the owner's deposit on the listing, never a number from the browser.
      const { data: order } = await api.post("/create-order", { requestId: req.id });

      const rzp = new window.Razorpay({
        key,
        amount: order.amount,
        currency: order.currency,
        order_id: order.order_id,
        name: "CREH",
        description: `Security deposit for ${req.resource?.title ?? "item"}`,
        prefill: { name: user.name, email: user.email },
        handler: async (response: { razorpay_payment_id: string; razorpay_order_id: string; razorpay_signature: string }) => {
          try {
            await api.post("/verify-payment", { ...response, requestId: req.id });
            await load();
            setToast({ text: "Deposit paid. It is held safely and refunded when the item is back.", tone: "ok" });
          } catch (err) {
            setToast({ text: apiError(err, "Payment verification failed."), tone: "err" });
          } finally {
            setBusyId(null);
          }
        },
        modal: {
          ondismiss: () => {
            setBusyId(null);
            setToast({ text: "Payment cancelled.", tone: "err" });
          },
        },
      });

      rzp.on("payment.failed", (resp: any) => {
        setBusyId(null);
        setToast({ text: resp?.error?.description || "Payment failed. Please try again.", tone: "err" });
      });

      rzp.open();
    } catch (e) {
      setBusyId(null);
      setToast({ text: apiError(e, "Couldn’t start checkout. Please try again."), tone: "err" });
    }
  };
  // The borrower's "I returned it" is only a claim, so it carries photos (required when a deposit is held).
  const submitReturn = async () => {
    const req = returning;
    if (!req) return;
    setBusyId(req.id);
    try {
      const evidenceBase64 = await returnPhotos.encode();
      await api.post(`/requests/${req.id}/return`, { evidenceBase64 });
      setReturning(null);
      await load();
      setToast({ text: "Marked as returned. The owner will check it and confirm.", tone: "ok" });
    } catch (e: any) {
      setToast({ text: e instanceof Error && !("response" in e) ? e.message : apiError(e, "That didn’t go through. Please try again."), tone: "err" });
    } finally {
      setBusyId(null);
    }
  };
  const openReturn = (req: any) => {
    returnPhotos.photos.slice().forEach((p) => returnPhotos.remove(p));
    setReturning(req);
  };
  const handleConfirmOk = (id: number) => act(id, "review-return", "Return confirmed. The deposit is being refunded to the borrower.", { isOk: true, reason: "" });

  const caseOpened = async (message: string) => {
    setOpeningCase(null);
    await load();
    setToast({ text: message, tone: "ok" });
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditing(null);
  };

  const onSaved = async (message: string, ok = true) => {
    closeForm();
    await load();
    void qc.invalidateQueries({ queryKey: ["discovery"] });
    setTab("items");
    setToast({ text: message, tone: ok ? "ok" : "err" });
  };

  const toggleAvailability = async (res: any) => {
    const next = res.availability === "AVAILABLE" ? "UNAVAILABLE" : "AVAILABLE";
    setBusyId(res.id);
    try {
      await api.patch(`/resources/${res.id}`, { availability: next });
      await load();
      void qc.invalidateQueries({ queryKey: ["discovery"] });
      setToast({ text: next === "UNAVAILABLE" ? "Item paused. Neighbors can’t see it." : "Item is live again.", tone: "ok" });
    } catch (e) {
      setToast({ text: apiError(e, "Couldn’t update the item."), tone: "err" });
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = async () => {
    if (!deleting) return;
    const res = deleting;
    setDeleting(null);
    setBusyId(res.id);
    try {
      await api.delete(`/resources/${res.id}`);
      await load();
      void qc.invalidateQueries({ queryKey: ["discovery"] });
      setToast({ text: "Item deleted.", tone: "ok" });
    } catch (e) {
      setToast({ text: apiError(e, "Couldn’t delete the item."), tone: "err" });
    } finally {
      setBusyId(null);
    }
  };

  const myBorrowing = requests.filter((r: any) => r.requester.id === user.id);
  const myLending = requests.filter((r: any) => r.resource.owner.id === user.id);
  const needsAction =
    myBorrowing.filter(borrowerActs).length + myLending.filter(ownerActs).length;
  const initial = (user.name || "?").trim().charAt(0).toUpperCase();

  const tabs: { id: Tab; label: string; count: number; icon: any }[] = [
    { id: "borrowing", label: "Borrowing", count: myBorrowing.length, icon: ArrowLeftRight },
    { id: "lending", label: "Lending", count: myLending.length, icon: Inbox },
    { id: "items", label: "My items", count: myResources.length, icon: Package },
  ];

  const btnPrimary =
    "flex items-center gap-2 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700 disabled:opacity-60";
  const btnGhost =
    "flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-sm font-bold ring-1 ring-ink/15 transition hover:ring-emerald-600";

  const RequestCard = ({ req, role }: { req: any; role: "borrower" | "owner" }) => {
    const busy = busyId === req.id;
    const chatOk = !["PENDING", "REJECTED", "CANCELLED", "SUPERSEDED", "EXPIRED"].includes(req.status);
    const hasDeposit = depositOf(req.security_deposit_amount) > 0;
    const hasCase = ["DISPUTED", "RESOLVED_REFUNDED", "RESOLVED_PAID_TO_OWNER"].includes(req.status);
    const claimable = Date.now() >= claimableFrom(req);
    const isDonation = !!req.resource.is_donation;
    const coords: [number, number] | undefined = req.resource.location?.coordinates;
    const showPickup =
      role === "borrower" && !!coords && ["APPROVED", "ACTIVE", "OVERDUE", "RETURNED_PENDING_REVIEW"].includes(req.status);
    const endedByFraud = req.status === "CANCELLED" && req.status_reason === "Ended after fraud report";
    const contactRevealed =
      role === "borrower" &&
      !endedByFraud &&
      (["APPROVED", "ACTIVE", "OVERDUE", "RETURNED_PENDING_REVIEW", "COMPLETED", "DISPUTED", "RESOLVED_REFUNDED", "RESOLVED_PAID_TO_OWNER"].includes(req.status) ||
        (req.status === "CANCELLED" && !!req.approved_at));
    const canReportFraud =
      role === "borrower" &&
      !endedByFraud &&
      ["APPROVED", "ACTIVE", "OVERDUE", "RETURNED_PENDING_REVIEW", "COMPLETED", "DISPUTED", "RESOLVED_REFUNDED", "RESOLVED_PAID_TO_OWNER"].includes(req.status);
    const counterparty = role === "borrower" ? req.resource.owner : req.requester;
    const counterpartyRep = counterparty?.reputation != null ? Number(counterparty.reputation).toFixed(2) : null;
    return (
      <li className="rounded-2xl bg-white p-5 ring-1 ring-ink/10 transition duration-300 hover:shadow-[0_16px_32px_-20px_rgba(11,42,34,0.35)]">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <span className="relative grid size-12 shrink-0 place-items-center overflow-hidden rounded-xl bg-emerald-100 font-display text-lg font-bold text-emerald-800">
              {req.resource?.image_urls?.[0] ? (
                <img src={imageSrc(req.resource.image_urls[0])} alt={req.resource.title} className="absolute inset-0 size-full object-cover" />
              ) : (
                counterparty?.name?.charAt(0).toUpperCase()
              )}
            </span>
            <div className="min-w-0">
              <h3 className="truncate font-display text-lg font-bold leading-tight">{req.resource.title}</h3>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-slate-500">
                <span>
                  {role === "borrower" ? "From " : "Requested by "}
                  <Link to={`/users/${counterparty.id}`} className="font-semibold text-slate-700 hover:text-emerald-700 hover:underline">
                    {counterparty.name}
                  </Link>
                </span>
                {counterpartyRep && (
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-600" title="Reputation score">
                    <Star className="size-3.5 fill-amber-400 text-amber-500" /> {counterpartyRep}
                  </span>
                )}
              </p>
            </div>
          </div>
          <StatusPill status={req.status} />
        </div>

        {contactRevealed && (
          <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 rounded-xl bg-emerald-50/75 px-3.5 py-2.5 text-sm text-emerald-950 ring-1 ring-emerald-200/80">
            <span className="text-xs font-bold uppercase tracking-wide text-emerald-800">Lender contact</span>
            {req.resource.owner.email && (
              <a href={`mailto:${req.resource.owner.email}`} className="flex items-center gap-1.5 font-medium hover:underline">
                <Mail className="size-3.5 text-emerald-700" /> {req.resource.owner.email}
              </a>
            )}
            <span className="flex items-center gap-1.5 font-medium">
              <Phone className="size-3.5 text-emerald-700" />
              {req.resource.owner.phone ? (
                <a href={`tel:${req.resource.owner.phone}`} className="hover:underline">
                  {req.resource.owner.phone}
                </a>
              ) : (
                <span className="text-slate-500">Phone not provided</span>
              )}
            </span>
            {counterpartyRep && (
              <span className="flex items-center gap-1 font-semibold text-amber-700">
                <Star className="size-3.5 fill-amber-400 text-amber-500" /> Reputation {counterpartyRep} / 5
              </span>
            )}
          </div>
        )}

        {(req.requested_start || req.due_date || hasDeposit || showPickup) && (
          <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-slate-600">
            {req.requested_start && (
              <span className="flex items-center gap-1.5">
                <CalendarDays className="size-4 text-emerald-700" />
                {fmtDate(req.requested_start)} – {fmtDate(req.requested_end)}
              </span>
            )}
            {req.due_date && (
              <span className={`flex items-center gap-1.5 font-semibold ${req.status === "OVERDUE" ? "text-red-700" : ""}`}>
                <Clock className="size-4" /> Due {fmtDate(req.due_date)}
              </span>
            )}
            {hasDeposit && (
              <span className="flex items-center gap-1.5">
                <CreditCard className="size-4 text-emerald-700" /> {depositLine(req)}
              </span>
            )}
            {showPickup && (
              <a
                href={`https://www.google.com/maps?q=${coords![1]},${coords![0]}`}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1.5 font-semibold text-emerald-700 underline underline-offset-2"
              >
                <MapPin className="size-4" /> Exact pickup spot
              </a>
            )}
          </div>
        )}

        {req.status_reason && ["CANCELLED", "EXPIRED"].includes(req.status) && (
          <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600">{req.status_reason}.</p>
        )}
        {role === "borrower" && req.status === "APPROVED" && hasUnpaidDeposit(req) && (
          <p className="mt-3 rounded-xl bg-sky-50 px-3 py-2 text-sm text-sky-950">
            Pay the {inr(req.security_deposit_amount)} deposit to secure this item. It is refunded when you return it. Unpaid approvals are cancelled automatically after a couple of days.
          </p>
        )}
        {role === "owner" && req.status === "APPROVED" && !hasUnpaidDeposit(req) && !claimPending(req) && (
          <p className="mt-3 rounded-xl bg-sky-50 px-3 py-2 text-sm text-sky-950">
            Confirm the pickup once you hand the item over. If the borrower never comes, you can report a no-show a day after the pickup date. Otherwise the request is cancelled automatically and their deposit refunded.
          </p>
        )}
        {role === "owner" && req.status === "APPROVED" && claimPending(req) && (
          <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-950">
            {req.requester.name} says they received this item. Confirm the pickup, or press &ldquo;Not received&rdquo; if that is not true. If you do neither the handover is recorded automatically a day after their claim.
          </p>
        )}
        {role === "borrower" && req.status === "APPROVED" && claimPending(req) && (
          <p className="mt-3 rounded-xl bg-sky-50 px-3 py-2 text-sm text-sky-950">
            You said you received this item. Waiting for the owner to confirm; if they do not object the loan starts automatically.
          </p>
        )}
        {req.status === "APPROVED" && req.pickup_denied_at && (
          <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-900">
            {role === "owner" ? "You said this was not handed over." : "The owner says this was not handed over. Please sort it out in the chat."}
          </p>
        )}
        {req.status === "CANCELLED" && req.no_show_reported_at && (
          <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600">
            {role === "owner"
              ? `You reported a no-show${req.no_show_penalty ? " and lowered their reputation" : ""}.`
              : `The owner reported that you did not collect this item${req.no_show_penalty ? ", and lowered your reputation score" : ""}. Your deposit was refunded.`}
          </p>
        )}
        {role === "owner" && req.status === "RETURNED_PENDING_REVIEW" && (
          <div className="mt-3 rounded-xl bg-violet-50 px-3 py-2 text-sm text-violet-950">
            <p>
              {hasDeposit
                ? `Check you really have the item back, then confirm it or report a problem. The borrower's deposit is released when you confirm, or automatically after ${OWNER_REVIEW_MAX_DAYS} days if you stay silent.`
                : "Confirm the item is fine or report a problem. If you do neither within 3 days it completes automatically."}
            </p>
            {req.return_evidence_urls?.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-2">
                {req.return_evidence_urls.map((u: string) => (
                  <a key={u} href={imageSrc(u)} target="_blank" rel="noreferrer" className="block size-16 overflow-hidden rounded-lg ring-1 ring-ink/10">
                    <img src={imageSrc(u)} alt="Return photo from the borrower" className="size-full object-cover" />
                  </a>
                ))}
              </div>
            )}
          </div>
        )}
        {role === "borrower" && req.status === "RETURNED_PENDING_REVIEW" && (
          <p className="mt-3 rounded-xl bg-violet-50 px-3 py-2 text-sm text-violet-950">
            {hasDeposit
              ? "Waiting for the owner to confirm they have the item back. Your deposit is released then."
              : "Waiting for the owner to confirm the return."}
          </p>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-ink/5 pt-4">
          {canReportFraud && (
            <button
              onClick={() => setReportingLender({ id: req.resource.owner.id, name: req.resource.owner.name, requestId: req.id })}
              className="mr-auto flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-bold text-red-700 ring-1 ring-red-200 transition hover:bg-red-50"
            >
              <Flag className="size-3.5" /> Report fraud
            </button>
          )}
          {hasCase && (
            <button onClick={() => setViewingCase(req.id)} className={btnGhost}>
              <ShieldAlert className="size-4" /> {req.status === "DISPUTED" ? "View case" : "Case outcome"}
            </button>
          )}
          {pendingByRequest.has(req.id) && (
            <button onClick={() => setReviewing(pendingByRequest.get(req.id)!)} className={btnPrimary}>
              <Star className="size-4" /> Leave a review
            </button>
          )}
          {chatOk && (
            <button onClick={() => setActiveChat(req)} className={btnGhost}>
              <MessageCircle className="size-4" /> Chat
            </button>
          )}
          {role === "borrower" && borrowerCanCancel(req) && (
            <button disabled={busy} onClick={() => handleCancel(req.id)} className={btnGhost}>
              <X className="size-4" /> Cancel request
            </button>
          )}
          {role === "borrower" && req.status === "APPROVED" && !hasUnpaidDeposit(req) && !req.borrower_confirmed_pickup_at && !req.pickup_denied_at && (
            <button disabled={busy} onClick={() => handleReceived(req.id)} className={btnPrimary}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <PackageCheck className="size-4" />}
              I received the item
            </button>
          )}
          {role === "borrower" && req.status === "APPROVED" && hasDeposit && !req.deposit_paid && (
            <button disabled={busy} onClick={() => handlePay(req)} className={btnPrimary}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <CreditCard className="size-4" />}
              Pay deposit ({inr(req.security_deposit_amount)})
            </button>
          )}
          {role === "borrower" && (req.status === "ACTIVE" || req.status === "OVERDUE") && (
            <button
              disabled={busy}
              onClick={() => setOpeningCase({ req, role: "borrower" })}
              className="flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold text-red-700 ring-1 ring-red-200 transition hover:bg-red-50"
            >
              <AlertTriangle className="size-4" /> Report a problem
            </button>
          )}
          {role === "borrower" && (req.status === "ACTIVE" || req.status === "OVERDUE") && (
            <button disabled={busy} onClick={() => openReturn(req)} className={btnPrimary}>
              {busy ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle className="size-4" />}
              Return item
            </button>
          )}
          {role === "owner" && req.status === "PENDING" && (
            <>
              <button disabled={busy} onClick={() => handleReject(req.id)} className={btnGhost}>
                Decline
              </button>
              <button disabled={busy} onClick={() => handleApprove(req.id)} className={btnPrimary}>
                {busy && <Loader2 className="size-4 animate-spin" />} Approve request
              </button>
            </>
          )}
          {role === "owner" && req.status === "APPROVED" && (
            <>
              <button disabled={busy} onClick={() => handleCancel(req.id)} className={btnGhost}>
                <X className="size-4" /> Cancel
              </button>
              {claimPending(req) && (
                <button disabled={busy} onClick={() => handleNotReceived(req.id)} className={btnGhost}>
                  <X className="size-4" /> Not received
                </button>
              )}
              <button
                disabled={busy || claimPending(req) || Date.now() < noShowReportableFrom(req)}
                onClick={() => {
                  setPenalize(false);
                  setNoShowFor(req);
                }}
                title={Date.now() < noShowReportableFrom(req) ? "Available a day after the pickup date has started" : undefined}
                className="flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold text-red-700 ring-1 ring-red-200 transition hover:bg-red-50 disabled:opacity-50"
              >
                <AlertTriangle className="size-4" /> Report no-show
              </button>
              <button
                disabled={busy || hasUnpaidDeposit(req)}
                onClick={() => handlePickup(req.id, isDonation)}
                title={hasUnpaidDeposit(req) ? "Waiting for the borrower to pay the deposit" : undefined}
                className={btnPrimary}
              >
                {busy ? <Loader2 className="size-4 animate-spin" /> : <PackageCheck className="size-4" />}
                {isDonation ? "Confirm handover" : "Confirm pickup"}
              </button>
            </>
          )}
          {role === "owner" && req.status === "OVERDUE" && (
            <button
              disabled={busy || !claimable}
              onClick={() => setOpeningCase({ req, role: "owner" })}
              title={claimable ? undefined : `You can claim a non-return ${NON_RETURN_CLAIM_DAYS} days after the due date`}
              className="flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold text-red-700 ring-1 ring-red-200 transition hover:bg-red-50 disabled:opacity-50"
            >
              <AlertTriangle className="size-4" /> Claim non-return
            </button>
          )}
          {role === "owner" && req.status === "RETURNED_PENDING_REVIEW" && (
            <>
              <button
                disabled={busy}
                onClick={() => setOpeningCase({ req, role: "owner" })}
                className="flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-bold text-red-700 ring-1 ring-red-200 transition hover:bg-red-50"
              >
                <AlertTriangle className="size-4" /> Report issue
              </button>
              <button disabled={busy} onClick={() => handleConfirmOk(req.id)} className={btnPrimary}>
                {busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />} Confirm all good
              </button>
            </>
          )}
        </div>
      </li>
    );
  };

  const Empty = ({ title, text, action }: { title: string; text: string; action?: React.ReactNode }) => (
    <div className="rounded-3xl border border-dashed border-ink/20 px-6 py-16 text-center">
      <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-emerald-100 text-emerald-700">
        <Package className="size-6" />
      </span>
      <p className="mt-4 font-display text-xl font-bold">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-slate-600">{text}</p>
      {action && <div className="mt-6 flex justify-center">{action}</div>}
    </div>
  );

  return (
    <div className="relative w-full flex-1 bg-cream text-ink">
      <div className="mx-auto w-full max-w-5xl px-5 py-10 sm:px-8 lg:py-14">
        {/* Header */}
        <div className="rise flex flex-wrap items-center justify-between gap-6">
          <div className="flex items-center gap-5">
            <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-emerald-600 font-display text-3xl font-extrabold text-white shadow-[0_14px_28px_-12px_rgba(5,150,105,0.7)]">
              {user.avatar_url ? (
                <img src={imageSrc(user.avatar_url)} alt={user.name} className="size-full object-cover" />
              ) : (
                initial
              )}
            </span>
            <div>
              <h1 className="text-3xl font-extrabold tracking-[-0.03em] sm:text-4xl">Hi, {user.name}</h1>
              <p className="mt-1 flex items-center gap-1.5 font-medium text-slate-600">
                {repQuery.data ? <ReputationLine rep={repQuery.data.data} /> : <Star className="size-4 text-slate-300" />}
                <Link to={`/users/${user.id}`} className="ml-2 text-sm font-semibold text-emerald-700 underline underline-offset-2">
                  Public profile
                </Link>
              </p>
              {!!repQuery.data?.data.badges.length && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {repQuery.data.data.badges.map((b) => <BadgeChip key={b.key} badge={b} />)}
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            {hasAdminRole(user) && (
              <button onClick={() => navigate("/admin")} className="flex items-center gap-2 rounded-full bg-red-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-red-700">
                <ShieldAlert className="size-4" /> Admin panel
              </button>
            )}
            {isMock && <DemoBadge className="self-center" />}
            <button onClick={() => setFormOpen(true)} className="flex items-center gap-2 rounded-full bg-ink px-5 py-3 text-sm font-bold text-white transition duration-300 hover:-translate-y-0.5">
              <Plus className="size-4" /> Share an item
            </button>
          </div>
        </div>

        {/* Attention banner */}
        {!loading && needsAction > 0 && (
          <div className="rise mt-8 flex items-center gap-3 rounded-2xl bg-amber-100 px-5 py-4 text-amber-950 [animation-delay:80ms]">
            <AlertTriangle className="size-5 shrink-0" />
            <p className="font-semibold">
              {needsAction} {needsAction === 1 ? "request needs" : "requests need"} your attention.
            </p>
          </div>
        )}

        {/* Tabs */}
        <div role="tablist" className="mt-10 flex gap-2 overflow-x-auto border-b border-ink/10 [scrollbar-width:none]">
          {tabs.map(({ id, label, count, icon: Icon }) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`-mb-px flex shrink-0 items-center gap-2 border-b-2 px-4 py-3 text-[15px] font-bold transition ${
                tab === id ? "border-emerald-600 text-emerald-800" : "border-transparent text-slate-500 hover:text-ink"
              }`}
            >
              <Icon className="size-4" /> {label}
              <span className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${tab === id ? "bg-emerald-100" : "bg-ink/5"}`}>{count}</span>
            </button>
          ))}
        </div>

        <div className="mt-8" role="tabpanel">
          {loading ? (
            <ul className="space-y-4">
              {[0, 1].map((i) => (
                <li key={i} className="flex animate-pulse items-center gap-4 rounded-2xl bg-white p-5 ring-1 ring-ink/5">
                  <div className="size-12 rounded-xl bg-emerald-100" />
                  <div className="flex-1 space-y-2.5">
                    <div className="h-4 w-1/3 rounded bg-slate-200" />
                    <div className="h-3 w-1/4 rounded bg-slate-100" />
                  </div>
                </li>
              ))}
            </ul>
          ) : tab === "borrowing" ? (
            myBorrowing.length === 0 ? (
              <Empty
                title="Nothing borrowed yet"
                text="Find a tool, tent or toaster nearby and send your first request."
                action={<Link to="/discover" className={btnPrimary}>Explore local items</Link>}
              />
            ) : (
              <ul className="space-y-4">{myBorrowing.map((r) => <RequestCard key={r.id} req={r} role="borrower" />)}</ul>
            )
          ) : tab === "lending" ? (
            myLending.length === 0 ? (
              <Empty title="No requests yet" text="When a neighbor asks to borrow one of your items, it shows up here." />
            ) : (
              <ul className="space-y-4">{myLending.map((r) => <RequestCard key={r.id} req={r} role="owner" />)}</ul>
            )
          ) : myResources.length === 0 ? (
            <Empty
              title="Your shelf is empty"
              text="Help your community by sharing something that’s collecting dust."
              action={<button onClick={() => setFormOpen(true)} className={btnPrimary}><Plus className="size-4" /> Share an item</button>}
            />
          ) : (
            <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {myResources.map((res: any) => {
                const cover = imageSrc(res.image_urls?.[0]);
                const livePaused = res.availability === "AVAILABLE" || res.availability === "UNAVAILABLE";
                const busy = busyId === res.id;
                const label =
                  res.availability === "AVAILABLE"
                    ? "Available"
                    : res.availability === "UNAVAILABLE"
                      ? "Paused"
                      : res.availability.charAt(0) + res.availability.slice(1).toLowerCase();
                return (
                  <li key={res.id} className="flex flex-col overflow-hidden rounded-2xl bg-white ring-1 ring-ink/10 transition duration-300 hover:-translate-y-1 hover:shadow-[0_20px_36px_-20px_rgba(11,42,34,0.35)]">
                    <div className="relative grid h-32 place-items-center overflow-hidden bg-emerald-100 text-emerald-700">
                      {cover ? (
                        <img src={cover} alt={res.title} className="absolute inset-0 size-full object-cover" />
                      ) : (
                        <Package className="size-10 opacity-60" />
                      )}
                      <span
                        className={`absolute left-3 top-3 rounded-full px-2.5 py-1 text-xs font-bold ${
                          res.availability === "AVAILABLE" ? "bg-emerald-600 text-white" : "bg-ink/80 text-white"
                        }`}
                      >
                        {label}
                      </span>
                      {res.image_urls?.length > 1 && (
                        <span className="absolute right-3 top-3 rounded-full bg-ink/70 px-2 py-1 text-xs font-bold text-white">{res.image_urls.length} photos</span>
                      )}
                    </div>
                    <div className="flex flex-1 flex-col p-5">
                      <h3 className="font-display text-lg font-bold leading-tight">{res.title}</h3>
                      <p className="mt-1 line-clamp-2 text-sm text-slate-600">{res.description}</p>
                      <div className="mt-4 flex items-center justify-between gap-2 text-xs font-semibold">
                        <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-emerald-800">{categoryLabel(res.category)}</span>
                        <span className="flex items-center gap-1 text-slate-600">
                          {res.is_donation ? <Gift className="size-3.5" /> : <Clock className="size-3.5" />}
                          {res.is_donation ? "Donation" : `${res.lending_duration_days} days`} · {radiusLabel(res.sharing_radius_m)}
                        </span>
                      </div>
                      {depositOf(res.security_deposit_amount) > 0 && (
                        <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                          <CreditCard className="size-3.5 text-emerald-700" /> {inr(res.security_deposit_amount)} refundable deposit
                        </p>
                      )}
                      <div className="mt-4 flex gap-2 border-t border-ink/5 pt-4">
                        <button onClick={() => setEditing(res)} disabled={busy} className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-white px-3 py-2 text-sm font-bold ring-1 ring-ink/15 transition hover:ring-emerald-600 disabled:opacity-60">
                          <Pencil className="size-3.5" /> Edit
                        </button>
                        {livePaused && (
                          <button onClick={() => toggleAvailability(res)} disabled={busy} className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-white px-3 py-2 text-sm font-bold ring-1 ring-ink/15 transition hover:ring-emerald-600 disabled:opacity-60">
                            {busy ? <Loader2 className="size-3.5 animate-spin" /> : res.availability === "AVAILABLE" ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                            {res.availability === "AVAILABLE" ? "Pause" : "Resume"}
                          </button>
                        )}
                        <button onClick={() => setDeleting(res)} disabled={busy} aria-label="Delete item" className="grid size-10 shrink-0 place-items-center rounded-full text-red-700 ring-1 ring-red-200 transition hover:bg-red-50 disabled:opacity-60">
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      {/* Toast */}
      {toast && (
        <div
          role="status"
          className={`rise fixed bottom-6 left-1/2 z-[120] flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2.5 rounded-full px-5 py-3 text-sm font-semibold text-white shadow-[0_18px_40px_-12px_rgba(11,42,34,0.5)] ${
            toast.tone === "ok" ? "bg-ink" : "bg-red-700"
          }`}
        >
          {toast.tone === "ok" ? <Check className="size-4 text-emerald-300" /> : <AlertTriangle className="size-4" />}
          {toast.text}
        </div>
      )}

      {/* Return the item: photos are required when a deposit is held */}
      {returning && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-ink/50 p-4 backdrop-blur-sm" onClick={() => setReturning(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Return the item"
            onClick={(e) => e.stopPropagation()}
            className="rise max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-3xl bg-cream p-7 shadow-[0_40px_80px_-20px_rgba(11,42,34,0.6)]"
          >
            <div>
              <h2 className="text-2xl font-extrabold tracking-tight">Return “{returning.resource.title}”</h2>
              <p className="mt-1 text-sm text-slate-600">
                Hand the item back to {returning.resource.owner.name} first, then confirm here. {returning.deposit_paid ? "Your deposit is released once they confirm they have it." : "They will confirm the return."}
              </p>
            </div>
            <PhotoPicker state={returnPhotos} required={!!returning.deposit_paid} label="Photos of the item being handed back" />
            <div className="flex justify-end gap-3">
              <button onClick={() => setReturning(null)} className={btnGhost}>Not yet</button>
              <button
                disabled={busyId === returning.id || (!!returning.deposit_paid && returnPhotos.photos.length === 0)}
                onClick={submitReturn}
                className={btnPrimary}
              >
                {busyId === returning.id ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle className="size-4" />} I returned it
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Report a no-show: the penalty is the owner's explicit, optional choice */}
      {noShowFor && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-ink/50 p-4 backdrop-blur-sm" onClick={() => setNoShowFor(null)}>
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Report a no-show"
            onClick={(e) => e.stopPropagation()}
            className="rise w-full max-w-md rounded-3xl bg-cream p-7 shadow-[0_40px_80px_-20px_rgba(11,42,34,0.6)]"
          >
            <h2 className="text-2xl font-extrabold tracking-tight">Report a no-show?</h2>
            <p className="mt-1 text-sm text-slate-600">
              {noShowFor.requester.name} did not collect &ldquo;{noShowFor.resource.title}&rdquo;. The request is cancelled, the item becomes available again and
              {depositOf(noShowFor.security_deposit_amount) > 0 ? " their deposit is refunded in full." : " nothing else changes."}
            </p>
            <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl bg-white p-3 ring-1 ring-ink/10">
              <input type="checkbox" checked={penalize} onChange={(e) => setPenalize(e.target.checked)} className="mt-1 size-4 accent-red-600" />
              <span className="text-sm">
                <span className="font-bold">Also lower their reputation score</span>
                <span className="block text-slate-600">Optional. Leave this off and their score is not affected. They are told what you chose.</span>
              </span>
            </label>
            <div className="mt-5 flex justify-end gap-3">
              <button onClick={() => setNoShowFor(null)} className={btnGhost}>Not now</button>
              <button onClick={submitNoShow} className="rounded-full bg-red-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-red-700">
                Report no-show
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Open a case (either party) */}
      {openingCase && (
        <DisputeModal
          requestId={openingCase.req.id}
          title={openingCase.req.resource.title}
          role={openingCase.role}
          overdue={openingCase.role === "owner" && openingCase.req.status === "OVERDUE"}
          onClose={() => setOpeningCase(null)}
          onDone={caseOpened}
        />
      )}

      {/* The case: both sides, the deposit, and the settlement */}
      {viewingCase !== null && (
        <DisputePanel
          requestId={viewingCase}
          onClose={() => setViewingCase(null)}
          onChanged={async (message) => {
            await load();
            if (message) setToast({ text: message, tone: "ok" });
          }}
        />
      )}

      {/* Create / edit item */}
      {(formOpen || editing) && <ResourceFormModal resource={editing ?? undefined} onClose={closeForm} onSaved={onSaved} />}

      {/* Delete confirmation */}
      {deleting && (
        <div className="fixed inset-0 z-[110] flex items-center justify-center bg-ink/50 p-4 backdrop-blur-sm" onClick={() => setDeleting(null)}>
          <div role="dialog" aria-modal="true" aria-label="Delete item" onClick={(e) => e.stopPropagation()} className="rise w-full max-w-md rounded-3xl bg-cream p-7 shadow-[0_40px_80px_-20px_rgba(11,42,34,0.6)]">
            <h2 className="text-2xl font-extrabold tracking-tight">Delete &ldquo;{deleting.title}&rdquo;?</h2>
            <p className="mt-1 text-sm text-slate-600">It disappears from discovery and pending requests are declined. Past exchanges stay in your history.</p>
            <div className="mt-5 flex justify-end gap-3">
              <button onClick={() => setDeleting(null)} className={btnGhost}>Keep it</button>
              <button onClick={confirmDelete} className="rounded-full bg-red-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-red-700">Delete item</button>
            </div>
          </div>
        </div>
      )}

      {reviewing && (
        <ReviewModal
          requestId={reviewing.request_id}
          reviewee={reviewing.reviewee}
          resourceTitle={reviewing.resource_title}
          onClose={() => setReviewing(null)}
          onDone={() => {
            setReviewing(null);
            setToast({ text: "Thanks! Your review is saved. It becomes visible once they review you back, or after 14 days.", tone: "ok" });
            qc.invalidateQueries({ queryKey: ["pending-reviews"] });
            qc.invalidateQueries({ queryKey: ["reputation"] });
          }}
        />
      )}

      {/* Chat Modal */}
      {activeChat && <ChatModal request={activeChat} currentUser={user} onClose={() => setActiveChat(null)} />}

      {/* Report fraudulent lender to admin */}
      {reportingLender && (
        <ReportModal
          targetType="user"
          targetId={reportingLender.id}
          targetLabel={reportingLender.name}
          defaultReason="scam"
          requestId={reportingLender.requestId}
          onDone={async () => {
            await load();
            void qc.invalidateQueries({ queryKey: ["discovery"] });
            setToast({ text: "Fraud report sent. The exchange has ended and the item is back on the map.", tone: "ok" });
          }}
          onClose={() => setReportingLender(null)}
        />
      )}
    </div>
  );
}
