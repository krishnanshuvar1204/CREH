import crypto from "crypto";
import { EntityManager, In, LessThan } from "typeorm";
import { env } from "../config/env";
import { AppDataSource } from "../data-source";
import { NotificationType as N } from "../entity/Notification";
import { Payment, PaymentStatus } from "../entity/Payment";
import { Request, RequestStatus } from "../entity/Request";
import { badRequest, conflict, forbidden, HttpError, notFound } from "../lib/errors";
import { logger } from "../lib/logger";
import { getRazorpayClient, razorpayConfigured } from "../lib/razorpay";
import { notify } from "./notificationService";

// The deposit money lifecycle. One Payment row per Razorpay order:
//
//   CREATED --(captured)--> CAPTURED (held) --(outcome decided)--> SETTLED --(refund sent)--> refunded_paise == refund_target_paise
//      |  \--(abandoned)--> FAILED                                         \--> owner_share_paise is owed to the owner (admin pays out)
//      \--(captured but cannot be held: request gone, duplicate)--> RETURNED (refunded in full, never counted as the deposit)
//
// Rules this file enforces:
//  - an order is created for one request, for the amount the listing's owner set (never a client-supplied number);
//  - a payment only counts after Razorpay itself confirms it (verify endpoint or webhook, both idempotent);
//  - money that arrives for a request that can no longer hold it (cancelled meanwhile, duplicate) is refunded at once;
//  - refunds are retried by the sweep until Razorpay reports them, and never sent twice.

const CURRENCY = "INR";
const payments = () => AppDataSource.getRepository(Payment);

export const toPaise = (rupees: number | string | null | undefined) => Math.round(Number(rupees ?? 0) * 100);
const toRupees = (paise: number) => Math.round(paise) / 100;

// ---- Views ----

export type DepositStatus = "unpaid" | "held" | "refunded" | "refund_pending" | "split" | "forfeited";

export interface DepositSummary {
    amount: number; // INR
    status: DepositStatus;
    refunded: number; // INR already returned to the borrower
    refund_due: number; // INR still on its way back
    owner_share: number; // INR awarded to the owner
    owner_paid_out: boolean;
}

// What both parties may see about the deposit. Never exposes Razorpay ids.
export const depositSummary = (r: Request): DepositSummary | null => {
    const amount = Number(r.security_deposit_amount ?? 0);
    if (!amount) return null;
    const p = (r.payments ?? []).find((x) => x.status === PaymentStatus.CAPTURED || x.status === PaymentStatus.SETTLED);
    const base = { amount, refunded: 0, refund_due: 0, owner_share: 0, owner_paid_out: false };
    if (!p) return { ...base, status: r.deposit_paid ? "held" : "unpaid" }; // r.deposit_paid without a payment row = pre-Razorpay mock deposit
    if (p.status === PaymentStatus.CAPTURED) return { ...base, status: "held" };

    const refunded = toRupees(p.refunded_paise);
    const refundDue = toRupees(Math.max(0, p.refund_target_paise - p.refunded_paise));
    const ownerShare = toRupees(p.owner_share_paise);
    const status: DepositStatus =
        p.owner_share_paise >= p.amount_paise ? "forfeited" : p.owner_share_paise > 0 ? "split" : refundDue > 0 ? "refund_pending" : "refunded";
    return { amount, status, refunded, refund_due: refundDue, owner_share: ownerShare, owner_paid_out: !!p.owner_paid_out_at };
};

// ---- Order creation ----

const loadRequestForPayment = async (requestId: number) => {
    const r = await AppDataSource.getRepository(Request).findOne({
        where: { id: requestId },
        relations: ["requester", "resource", "resource.owner"],
        withDeleted: true,
    });
    if (!r) throw notFound("Request not found");
    return r;
};

export const assertPayableDeposit = async (userId: number, requestId: number) => {
    const r = await loadRequestForPayment(requestId);
    if (r.requester.id !== userId) throw forbidden("Only the requester can pay the deposit");
    if (r.status !== RequestStatus.APPROVED) throw conflict(`Request is ${r.status}; the deposit is paid once it is APPROVED`);
    if (!toPaise(r.security_deposit_amount)) throw badRequest("This request has no deposit");
    if (r.deposit_paid) throw conflict("Deposit already paid");
    return r;
};

export const createDepositOrder = async (userId: number, requestId: number) => {
    const r = await assertPayableDeposit(userId, requestId);
    const amount = toPaise(r.security_deposit_amount);
    if (amount < 100) throw badRequest("Deposit must be at least ₹1");

    // Reuse an unpaid order for the same amount instead of piling up orders when the popup is reopened.
    const existing = await payments().findOne({
        where: { request: { id: r.id }, status: PaymentStatus.CREATED },
        order: { id: "DESC" },
    });
    if (existing && existing.amount_paise === amount) {
        return { order_id: existing.razorpay_order_id, amount: existing.amount_paise, currency: existing.currency };
    }

    const razorpay = getRazorpayClient();
    let order;
    try {
        order = await razorpay.orders.create({
            amount,
            currency: CURRENCY,
            receipt: `req_${r.id}_${Date.now()}`.slice(0, 40),
            notes: { request_id: String(r.id), requester_id: String(userId) },
        });
    } catch (err: any) {
        if (err?.statusCode === 401) throw new HttpError(503, "Payment provider rejected our credentials");
        logger.error({ err, requestId, userId }, "Razorpay order creation failed");
        throw new HttpError(502, "Could not start the payment. Please try again.");
    }
    await payments().insert({ request: { id: r.id } as Request, razorpay_order_id: order.id, amount_paise: amount, currency: CURRENCY });
    return { order_id: order.id, amount, currency: CURRENCY };
};

// ---- Capture (verify endpoint + webhook share this path) ----

const lockRequestRow = async (em: EntityManager, id: number) => {
    const r = await em.createQueryBuilder(Request, "q").setLock("pessimistic_write").where("q.id = :id", { id }).getOne();
    if (!r) throw notFound("Request not found");
    return r;
};

// An order can still receive money while CREATED, and also after the sweep gave up on it (FAILED): the Razorpay order
// itself never expires, so a late payment must be held or refunded, never ignored.
const ACCEPTS_CAPTURE: PaymentStatus[] = [PaymentStatus.CREATED, PaymentStatus.FAILED];

export type CaptureOutcome = "held" | "refunded_instead" | "already_processed";

// Records a confirmed payment. Lock order is always request -> payment (matches the lifecycle actions).
const applyCapture = async (orderId: string, razorpayPaymentId: string): Promise<{ outcome: CaptureOutcome; paymentId: number; requestId: number }> => {
    const result = await AppDataSource.transaction(async (em) => {
        const row = await em.getRepository(Payment).findOne({ where: { razorpay_order_id: orderId }, relations: ["request"] });
        if (!row) throw notFound("Unknown payment order");
        const request = await lockRequestRow(em, row.request.id);
        const payment = await em.createQueryBuilder(Payment, "p").setLock("pessimistic_write").where("p.id = :id", { id: row.id }).getOne();
        if (!payment) throw notFound("Unknown payment order");
        if (!ACCEPTS_CAPTURE.includes(payment.status)) {
            return { outcome: "already_processed" as CaptureOutcome, paymentId: payment.id, requestId: request.id };
        }

        const now = new Date();
        payment.razorpay_payment_id = razorpayPaymentId;
        payment.captured_at = now;

        const alreadyHolding = await em.count(Payment, {
            where: { request: { id: request.id }, status: In([PaymentStatus.CAPTURED, PaymentStatus.SETTLED]) },
        });
        const canHold =
            request.status === RequestStatus.APPROVED &&
            !request.deposit_paid &&
            alreadyHolding === 0 &&
            toPaise(request.security_deposit_amount) === payment.amount_paise;

        if (canHold) {
            payment.status = PaymentStatus.CAPTURED;
            request.deposit_paid = true;
            await em.save(request);
            await em.save(payment);
            return { outcome: "held" as CaptureOutcome, paymentId: payment.id, requestId: request.id };
        }
        // The request moved on (cancelled, expired...) or a deposit is already held: give this money straight back.
        payment.status = PaymentStatus.RETURNED;
        payment.refund_target_paise = payment.amount_paise;
        payment.owner_share_paise = 0;
        payment.settled_at = now;
        await em.save(payment);
        return { outcome: "refunded_instead" as CaptureOutcome, paymentId: payment.id, requestId: request.id };
    });

    if (result.outcome === "held") {
        const r = await loadRequestForPayment(result.requestId);
        await notify({
            userId: r.resource.owner.id,
            type: N.DEPOSIT_PAID,
            title: `Deposit paid: ${r.resource.title}`,
            body: `${r.requester.name} paid the ₹${Number(r.security_deposit_amount)} deposit for "${r.resource.title}". You can confirm the pickup when you hand it over.`,
            requestId: r.id,
        });
    } else if (result.outcome === "refunded_instead") {
        await afterSettlement(result.paymentId);
    }
    return result;
};

// Asks Razorpay (not the client) whether this payment really belongs to this order and is paid; captures an
// authorised payment. The signature alone proves the browser got a result, not that the amounts line up.
const confirmAndApply = async (orderId: string, razorpayPaymentId: string) => {
    const row = await payments().findOne({ where: { razorpay_order_id: orderId }, relations: ["request"] });
    if (!row) throw notFound("Unknown payment order");
    if (!ACCEPTS_CAPTURE.includes(row.status)) return { outcome: "already_processed" as CaptureOutcome, paymentId: row.id, requestId: row.request.id };

    const razorpay = getRazorpayClient();
    let live = await razorpay.payments.fetch(razorpayPaymentId);
    if (live.order_id !== orderId || Number(live.amount) !== row.amount_paise || live.currency !== row.currency) {
        throw badRequest("That payment does not match this order");
    }
    if (live.status === "authorized") live = await razorpay.payments.capture(razorpayPaymentId, row.amount_paise, row.currency);
    if (live.status !== "captured") throw conflict(`Payment is ${live.status}, not completed`);
    return applyCapture(orderId, razorpayPaymentId);
};

export const verifyAndCapture = async (
    userId: number,
    input: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string; requestId: number }
) => {
    if (!env.RAZORPAY_KEY_SECRET) throw new HttpError(503, "Payments are not configured on this server");
    const expected = crypto.createHmac("sha256", env.RAZORPAY_KEY_SECRET).update(`${input.razorpay_order_id}|${input.razorpay_payment_id}`).digest("hex");
    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(input.razorpay_signature, "utf8");
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw badRequest("Invalid payment signature");

    // The order must belong to THIS request and THIS user: a valid signature from some other order proves nothing.
    const row = await payments().findOne({ where: { razorpay_order_id: input.razorpay_order_id }, relations: ["request", "request.requester"] });
    if (!row || row.request.id !== input.requestId) throw badRequest("That payment is not for this request");
    if (row.request.requester.id !== userId) throw forbidden("Only the requester can pay the deposit");

    const result = await confirmAndApply(input.razorpay_order_id, input.razorpay_payment_id);
    if (result.outcome === "refunded_instead") {
        throw conflict("This request can no longer take a deposit, so your payment is being refunded.");
    }
    return { requestId: result.requestId };
};

// ---- Webhook ----

export const verifyWebhookSignature = (rawBody: Buffer, signature: string | undefined): boolean => {
    if (!env.RAZORPAY_WEBHOOK_SECRET || !signature) return false;
    const expected = crypto.createHmac("sha256", env.RAZORPAY_WEBHOOK_SECRET).update(rawBody).digest("hex");
    const a = Buffer.from(expected, "utf8");
    const b = Buffer.from(signature, "utf8");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Safety net for "paid, then closed the tab before /verify-payment ran". Idempotent: every handler can run twice.
export const handleWebhookEvent = async (event: any): Promise<string> => {
    const type: string = event?.event ?? "";
    if (type === "payment.authorized" || type === "payment.captured" || type === "order.paid") {
        const pay = event?.payload?.payment?.entity;
        if (!pay?.id || !pay?.order_id) return "ignored";
        const known = await payments().existsBy({ razorpay_order_id: pay.order_id });
        if (!known) return "ignored"; // not one of our orders
        await confirmAndApply(pay.order_id, pay.id);
        return "applied";
    }
    if (type === "refund.processed" || type === "refund.created") {
        const paymentId: string | undefined = event?.payload?.refund?.entity?.payment_id;
        if (!paymentId) return "ignored";
        await reconcileRefunded(paymentId);
        return "applied";
    }
    return "ignored";
};

const reconcileRefunded = async (razorpayPaymentId: string) => {
    const p = await payments().findOneBy({ razorpay_payment_id: razorpayPaymentId });
    if (!p || !razorpayConfigured()) return;
    const live = await getRazorpayClient().payments.fetch(razorpayPaymentId);
    const refunded = Number(live.amount_refunded ?? 0);
    if (refunded > p.refunded_paise) await payments().update({ id: p.id }, { refunded_paise: refunded });
};

// ---- Settlement: deciding who gets what ----

// Fixes the outcome of a held deposit. Call inside the lifecycle transaction (the request row is already locked).
// ownerPercent: 0 = everything goes back to the borrower, 100 = the owner keeps it all. Returns null when no
// deposit is held (no deposit on the request, or a legacy mock deposit).
export const settleDeposit = async (em: EntityManager, requestId: number, ownerPercent: number): Promise<Payment | null> => {
    if (!Number.isInteger(ownerPercent) || ownerPercent < 0 || ownerPercent > 100) throw badRequest("Owner share must be a whole number from 0 to 100");
    const payment = await em
        .createQueryBuilder(Payment, "p")
        .setLock("pessimistic_write")
        .where("p.request_id = :id AND p.status = :s", { id: requestId, s: PaymentStatus.CAPTURED })
        .getOne();
    if (!payment) return null;
    payment.owner_share_paise = Math.round((payment.amount_paise * ownerPercent) / 100);
    payment.refund_target_paise = payment.amount_paise - payment.owner_share_paise;
    payment.status = PaymentStatus.SETTLED;
    payment.settled_at = new Date();
    return em.save(payment);
};

// After the settlement transaction commits: send the refund and tell both parties. Never throws.
export const afterSettlement = async (paymentId: number): Promise<void> => {
    try {
        await processRefund(paymentId);
        const p = await payments().findOne({ where: { id: paymentId }, relations: ["request", "request.requester", "request.resource", "request.resource.owner"] });
        if (!p) return;
        const r = p.request;
        const title = r.resource.title;
        if (p.refund_target_paise > 0) {
            await notify({
                userId: r.requester.id,
                type: N.DEPOSIT_REFUNDED,
                title: `Deposit refunded: ${title}`,
                body:
                    p.owner_share_paise > 0
                        ? `₹${toRupees(p.refund_target_paise)} of your ₹${toRupees(p.amount_paise)} deposit for "${title}" is being returned to your original payment method (it can take 5-7 working days). The rest went to the owner.`
                        : `Your ₹${toRupees(p.amount_paise)} deposit for "${title}" is being returned to your original payment method (it can take 5-7 working days).`,
                requestId: r.id,
                dedupeKey: `deposit_refund:${p.id}`,
            });
        }
        if (p.owner_share_paise > 0) {
            await notify({
                userId: r.resource.owner.id,
                type: N.DEPOSIT_REFUNDED,
                title: `Deposit awarded to you: ${title}`,
                body: `₹${toRupees(p.owner_share_paise)} of the deposit for "${title}" was awarded to you. An admin will pay it out to you.`,
                requestId: r.id,
                dedupeKey: `deposit_award:${p.id}`,
            });
        }
    } catch (err) {
        logger.error({ err, paymentId }, "Post-settlement step failed (the sweep will retry the refund)");
    }
};

// ---- Refunds ----

// Sends what is still owed to the borrower. Safe to call any number of times and concurrently: the row lock
// (skip if someone else holds it) plus asking Razorpay what it already refunded prevents a double refund.
export const processRefund = async (paymentId: number): Promise<void> => {
    await AppDataSource.transaction(async (em) => {
        const p = await em
            .createQueryBuilder(Payment, "p")
            .setLock("pessimistic_write")
            .setOnLocked("skip_locked")
            .where("p.id = :id", { id: paymentId })
            .getOne();
        if (!p || ![PaymentStatus.SETTLED, PaymentStatus.RETURNED].includes(p.status) || !p.razorpay_payment_id) return;
        if (p.refund_target_paise <= p.refunded_paise) return;

        try {
            const razorpay = getRazorpayClient();
            const live = await razorpay.payments.fetch(p.razorpay_payment_id);
            const already = Number(live.amount_refunded ?? 0);
            const remaining = p.refund_target_paise - already;
            if (remaining > 0) {
                await razorpay.payments.refund(p.razorpay_payment_id, { amount: remaining, notes: { payment_id: String(p.id) } });
            }
            p.refunded_paise = p.refund_target_paise;
            p.refund_error = null;
        } catch (err: any) {
            p.refund_error = String(err?.error?.description ?? err?.message ?? err).slice(0, 500);
            logger.error({ err, paymentId }, "Refund failed; will retry on the next sweep");
        }
        await em.save(p);
    });
};

// Sweep: retry refunds that failed, and drop orders nobody ever paid.
export const processPendingRefunds = async (): Promise<number> => {
    const due = await payments()
        .createQueryBuilder("p")
        .select("p.id", "id")
        .where("p.status IN (:...s) AND p.refund_target_paise > p.refunded_paise AND p.razorpay_payment_id IS NOT NULL", {
            s: [PaymentStatus.SETTLED, PaymentStatus.RETURNED],
        })
        .getRawMany<{ id: number }>();
    for (const { id } of due) await processRefund(id);
    return due.length;
};

export const failAbandonedOrders = async (olderThanDays = 7) => {
    const cutoff = new Date(Date.now() - olderThanDays * 86_400_000);
    await payments().update({ status: PaymentStatus.CREATED, created_at: LessThan(cutoff) }, { status: PaymentStatus.FAILED });
};

// ---- Owner payouts (manual for now) ----

export const listOwnerPayouts = async (state: "pending" | "paid") => {
    const qb = payments()
        .createQueryBuilder("p")
        .innerJoinAndSelect("p.request", "r")
        .innerJoinAndSelect("r.resource", "res")
        .innerJoinAndSelect("res.owner", "owner")
        .innerJoinAndSelect("r.requester", "borrower")
        .where("p.owner_share_paise > 0")
        .orderBy("p.settled_at", "DESC");
    qb.andWhere(state === "pending" ? "p.owner_paid_out_at IS NULL" : "p.owner_paid_out_at IS NOT NULL");
    const rows = await qb.getMany();
    return rows.map((p) => ({
        payment_id: p.id,
        request_id: p.request.id,
        resource_title: p.request.resource.title,
        owner: { id: p.request.resource.owner.id, name: p.request.resource.owner.name, email: p.request.resource.owner.email },
        borrower: { id: p.request.requester.id, name: p.request.requester.name },
        deposit: toRupees(p.amount_paise),
        owner_share: toRupees(p.owner_share_paise),
        refunded_to_borrower: toRupees(p.refunded_paise),
        refund_pending: p.refund_target_paise > p.refunded_paise,
        refund_error: p.refund_error,
        settled_at: p.settled_at,
        paid_out_at: p.owner_paid_out_at,
        payout_note: p.owner_payout_note,
    }));
};

export const markOwnerPaidOut = async (paymentId: number, note?: string) => {
    const p = await payments().findOneBy({ id: paymentId });
    if (!p || p.owner_share_paise <= 0) throw notFound("No owner payout for that payment");
    if (p.owner_paid_out_at) throw conflict("Already marked as paid out");
    await payments().update({ id: p.id }, { owner_paid_out_at: new Date(), owner_payout_note: note ?? null });
    return { id: p.id };
};
