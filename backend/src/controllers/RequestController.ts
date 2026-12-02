import { Request, Response } from "express";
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

export const processPayment = async (req: Request, res: Response) => {
    const request = await requestService.payDeposit(req.user!.id, requestId(req));
    res.json({ success: true, message: "Deposit paid. Collect the item from the owner.", request: view(req, request) });
};

export const returnResource = async (req: Request, res: Response) => {
    res.json(view(req, await requestService.returnResource(req.user!.id, requestId(req))));
};

export const ownerReviewReturn = async (req: Request, res: Response) => {
    const { isOk, reason } = req.valid!.body;
    const result = await requestService.ownerReviewReturn(req.user!.id, requestId(req), isOk, reason);
    res.json({ ...result, request: view(req, result.request) });
};

export const getMyRequests = async (req: Request, res: Response) => {
    res.json(await requestService.listForUser(req.user!.id));
};

// ---- Admin: disputes ----
export const getDisputes = async (_req: Request, res: Response) => {
    res.json(await requestService.listDisputes());
};

export const resolveDispute = async (req: Request, res: Response) => {
    const { refundRequester, adminNotes } = req.valid!.body;
    res.json(await requestService.resolveDispute(req.valid!.params.disputeId, refundRequester, adminNotes));
};
