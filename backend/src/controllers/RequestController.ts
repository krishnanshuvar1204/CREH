import { Request, Response } from "express";
import * as adminService from "../services/adminService";
import * as disputeService from "../services/disputeService";
import * as paymentService from "../services/paymentService";
import * as requestService from "../services/requestService";

const requestId = (req: Request): number => req.valid!.params.requestId;
// Lifecycle responses carry public profiles only (never the other party's email/phone).
const view = (req: Request, r: Parameters<typeof requestService.toViewerRequest>[0]) => requestService.toViewerRequest(r, req.user!.id);

export const createRequest = async (req: Request, res: Response) => {
    res.status(201).json(await requestService.createRequest(req.user!.id, req.valid!.body));
};

export const approveRequest = async (req: Request, res: Response) => {
    res.json(view(req, await requestService.approveRequest(req.user!.id, requestId(req))));
};

export const rejectRequest = async (req: Request, res: Response) => {
    res.json(view(req, await requestService.rejectRequest(req.user!.id, requestId(req))));
};

export const cancelRequest = async (req: Request, res: Response) => {
    res.json(view(req, await requestService.cancelRequest(req.user!.id, requestId(req))));
};

export const pickupRequest = async (req: Request, res: Response) => {
    res.json(view(req, await requestService.pickupRequest(req.user!.id, requestId(req))));
};

export const confirmReceived = async (req: Request, res: Response) => {
    res.json(view(req, await requestService.confirmReceived(req.user!.id, requestId(req))));
};

export const denyReceived = async (req: Request, res: Response) => {
    res.json(view(req, await requestService.denyReceived(req.user!.id, requestId(req))));
};

export const reportNoShow = async (req: Request, res: Response) => {
    res.json(view(req, await requestService.reportNoShow(req.user!.id, requestId(req), req.valid!.body)));
};

export const returnResource = async (req: Request, res: Response) => {
    res.json(view(req, await requestService.returnResource(req.user!.id, requestId(req), req.valid!.body)));
};

// Owner reviews a return: "ok" completes the exchange and refunds the deposit; "not ok" opens a dispute case.
export const ownerReviewReturn = async (req: Request, res: Response) => {
    const { isOk, reason } = req.valid!.body;
    if (isOk) {
        const result = await requestService.confirmReturn(req.user!.id, requestId(req));
        return void res.json({ ...result, request: view(req, result.request) });
    }
    const dispute = await disputeService.openDispute(req.user!.id, requestId(req), {
        reason: reason?.trim() || "Item damaged or missing",
    });
    const request = await requestService.getRequestForViewer(req.user!.id, requestId(req));
    res.json({ message: "Case opened. The borrower can respond; an admin decides if you cannot agree.", dispute, request });
};

export const getMyRequests = async (req: Request, res: Response) => {
    res.json(await requestService.listForUser(req.user!.id));
};

// ---- Disputes (either party of an exchange) ----
export const openDispute = async (req: Request, res: Response) => {
    res.status(201).json(await disputeService.openDispute(req.user!.id, requestId(req), req.valid!.body));
};

export const getRequestDispute = async (req: Request, res: Response) => {
    res.json(await disputeService.getDisputeForRequest(req.user!.id, requestId(req)));
};

export const respondToDispute = async (req: Request, res: Response) => {
    res.json(await disputeService.respondToDispute(req.user!.id, req.valid!.params.disputeId, req.valid!.body));
};

export const proposeSettlement = async (req: Request, res: Response) => {
    res.json(await disputeService.proposeSettlement(req.user!.id, req.valid!.params.disputeId, req.valid!.body.ownerPercent));
};

export const acceptSettlement = async (req: Request, res: Response) => {
    res.json(await disputeService.acceptSettlement(req.user!.id, req.valid!.params.disputeId));
};

export const escalateDispute = async (req: Request, res: Response) => {
    res.json(await disputeService.escalateToAdmin(req.user!.id, req.valid!.params.disputeId));
};

// ---- Admin: disputes ----
export const getDisputes = async (req: Request, res: Response) => {
    res.json(await disputeService.listDisputesForAdmin(req.valid!.query.state));
};

export const resolveDispute = async (req: Request, res: Response) => {
    const { ownerPercent, adminNotes, itemRecovered } = req.valid!.body;
    const result = await disputeService.adminResolve(req.user!.id, req.valid!.params.disputeId, ownerPercent, adminNotes, itemRecovered);
    await adminService.audit(
        req.user!.id,
        "dispute.resolve",
        "dispute",
        req.valid!.params.disputeId,
        `owner ${ownerPercent}%${itemRecovered ? " (admin confirmed the item is back)" : ""}${adminNotes ? `: ${adminNotes}` : ""}`
    );
    res.json(result);
};

// ---- Admin: owner payouts (the owner's share of a deposit, paid out by hand for now) ----
export const getPayouts = async (req: Request, res: Response) => {
    res.json(await paymentService.listOwnerPayouts(req.valid!.query.state));
};

export const markPayoutPaid = async (req: Request, res: Response) => {
    const result = await paymentService.markOwnerPaidOut(req.valid!.params.paymentId, req.valid!.body.note);
    await adminService.audit(req.user!.id, "payout.paid", "payment", req.valid!.params.paymentId, req.valid!.body.note);
    res.json(result);
};
