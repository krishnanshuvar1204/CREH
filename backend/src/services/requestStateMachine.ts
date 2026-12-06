import { RequestStatus as S } from "../entity/Request";
import { conflict, forbidden } from "../lib/errors";

// The single source of truth for the exchange lifecycle (P4-01). Every status change goes through `transition()`.
//
//   PENDING --approve--> APPROVED --pickup--> ACTIVE --return--> RETURNED_PENDING_REVIEW --confirm--> COMPLETED
//      |  \--reject--> REJECTED     |  \                 |                          \--report--> DISPUTED --resolve--> RESOLVED_*
//      |  \--cancel--> CANCELLED    |   \--(donation)--> COMPLETED
//      \--(another approved)--> SUPERSEDED               \--(past due_date)--> OVERDUE --return--> RETURNED_PENDING_REVIEW
//
// Nothing waits forever (system actor, see services/lifecycleService.ts):
//   PENDING --(no answer)--> EXPIRED      APPROVED --(unpaid / no pickup)--> CANCELLED (deposit refunded)
//   RETURNED_PENDING_REVIEW --(owner silent)--> COMPLETED (deposit refunded)
// Handover: the owner confirms it (pickup), or the borrower says "I received it" (confirm_received) and the owner does
// not object in time (system auto_pickup). A borrower who has paid cannot simply cancel once the pickup date started.
// An owner who is sure the borrower never came can end it sooner with report_no_show (APPROVED -> CANCELLED, refunded).
// Either party can open a dispute: the owner after a return or once a loan is overdue (non-return), the borrower
// while holding the item. Resolution (admin decision or accepted settlement) moves the deposit: see paymentService.
// A request with no deposit simply never pays one.

export type Actor = "owner" | "requester" | "admin" | "system";

export type Action =
    | "approve"
    | "reject"
    | "cancel"
    | "pickup"
    | "pickup_donation"
    | "return"
    | "confirm_return"
    | "report_issue"
    | "resolve_refund"
    | "resolve_to_owner"
    | "mark_overdue"
    | "expire"
    | "auto_cancel"
    | "auto_complete"
    | "claim_non_return"
    | "report_issue_borrower"
    | "report_no_show"
    | "confirm_received"
    | "deny_received"
    | "auto_pickup"
    | "auto_pickup_donation";

interface Rule {
    action: Action;
    actor: Actor;
    from: S[];
    to: S;
}

export const RULES: Rule[] = [
    { action: "approve", actor: "owner", from: [S.PENDING], to: S.APPROVED },
    { action: "reject", actor: "owner", from: [S.PENDING], to: S.REJECTED },
    { action: "cancel", actor: "requester", from: [S.PENDING, S.APPROVED], to: S.CANCELLED },
    { action: "cancel", actor: "owner", from: [S.APPROVED], to: S.CANCELLED },
    { action: "pickup", actor: "owner", from: [S.APPROVED], to: S.ACTIVE },
    // Two-sided handover: the borrower can say "I have it" and the owner can object. Neither changes the status by itself;
    // an unobjected claim is turned into pickup by the sweep (auto_pickup*), exactly like the owner's own confirmation.
    { action: "confirm_received", actor: "requester", from: [S.APPROVED], to: S.APPROVED },
    { action: "deny_received", actor: "owner", from: [S.APPROVED], to: S.APPROVED },
    { action: "auto_pickup", actor: "system", from: [S.APPROVED], to: S.ACTIVE },
    { action: "auto_pickup_donation", actor: "system", from: [S.APPROVED], to: S.COMPLETED },
    // The owner says the borrower never came. Cancels and refunds in full; the reputation penalty is a separate opt-in.
    { action: "report_no_show", actor: "owner", from: [S.APPROVED], to: S.CANCELLED },
    { action: "pickup_donation", actor: "owner", from: [S.APPROVED], to: S.COMPLETED }, // P4-04: donations skip return
    { action: "return", actor: "requester", from: [S.ACTIVE, S.OVERDUE], to: S.RETURNED_PENDING_REVIEW },
    { action: "confirm_return", actor: "owner", from: [S.RETURNED_PENDING_REVIEW], to: S.COMPLETED },
    { action: "report_issue", actor: "owner", from: [S.RETURNED_PENDING_REVIEW], to: S.DISPUTED },
    { action: "claim_non_return", actor: "owner", from: [S.OVERDUE], to: S.DISPUTED },
    { action: "report_issue_borrower", actor: "requester", from: [S.ACTIVE, S.OVERDUE], to: S.DISPUTED },
    { action: "resolve_refund", actor: "admin", from: [S.DISPUTED], to: S.RESOLVED_REFUNDED },
    { action: "resolve_to_owner", actor: "admin", from: [S.DISPUTED], to: S.RESOLVED_PAID_TO_OWNER },
    // An accepted settlement resolves the case without an admin.
    { action: "resolve_refund", actor: "system", from: [S.DISPUTED], to: S.RESOLVED_REFUNDED },
    { action: "resolve_to_owner", actor: "system", from: [S.DISPUTED], to: S.RESOLVED_PAID_TO_OWNER },
    { action: "mark_overdue", actor: "system", from: [S.ACTIVE], to: S.OVERDUE },
    { action: "expire", actor: "system", from: [S.PENDING], to: S.EXPIRED },
    { action: "auto_cancel", actor: "system", from: [S.APPROVED], to: S.CANCELLED },
    { action: "auto_complete", actor: "system", from: [S.RETURNED_PENDING_REVIEW], to: S.COMPLETED },
];

// Statuses in which an exchange occupies the item (at most one request per item may be in one of these).
export const OCCUPYING: S[] = [S.APPROVED, S.ACTIVE, S.OVERDUE, S.RETURNED_PENDING_REVIEW, S.DISPUTED];

// Statuses that end the story of a request.
export const TERMINAL: S[] = [
    S.REJECTED,
    S.CANCELLED,
    S.EXPIRED,
    S.SUPERSEDED,
    S.COMPLETED,
    S.RESOLVED_REFUNDED,
    S.RESOLVED_PAID_TO_OWNER,
];

/** Returns the next status, or throws 403 (wrong actor) / 409 (wrong current state). */
export const transition = (action: Action, actor: Actor, current: S): S => {
    const forAction = RULES.filter((r) => r.action === action);
    const rule = forAction.find((r) => r.actor === actor && r.from.includes(current));
    if (rule) return rule.to;

    if (!forAction.some((r) => r.actor === actor)) throw forbidden(`Only the ${forAction[0]?.actor} can do that`);
    const allowed = [...new Set(forAction.filter((r) => r.actor === actor).flatMap((r) => r.from))];
    throw conflict(`Request is ${current}; this needs ${allowed.join(" or ")}`);
};
