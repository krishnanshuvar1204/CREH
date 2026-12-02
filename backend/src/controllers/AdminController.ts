import { Request, Response } from "express";
import * as admin from "../services/adminService";
import * as reportService from "../services/reportService";
import * as analytics from "../services/analyticsService";

const adminId = (req: Request) => req.user!.id;

export const listUsers = async (req: Request, res: Response) => res.json(await admin.listUsers(req.valid!.query));
export const getUser = async (req: Request, res: Response) => res.json(await admin.getUser(req.valid!.params.userId));
export const suspendUser = async (req: Request, res: Response) =>
    res.json(await admin.suspendUser(adminId(req), req.valid!.params.userId, req.valid!.body.reason));
export const unsuspendUser = async (req: Request, res: Response) =>
    res.json(await admin.unsuspendUser(adminId(req), req.valid!.params.userId, req.valid!.body.note));
export const decideVerification = async (req: Request, res: Response) =>
    res.json(await admin.decideVerification(adminId(req), req.valid!.params.userId, req.valid!.body.decision, req.valid!.body.note));

export const listResources = async (req: Request, res: Response) => res.json(await admin.listResources(req.valid!.query));
export const hideResource = async (req: Request, res: Response) =>
    res.json(await admin.hideResource(adminId(req), req.valid!.params.resourceId, req.valid!.body.reason));
export const unhideResource = async (req: Request, res: Response) =>
    res.json(await admin.unhideResource(adminId(req), req.valid!.params.resourceId, req.valid!.body.note));
export const removeResource = async (req: Request, res: Response) =>
    res.json(await admin.removeResource(adminId(req), req.valid!.params.resourceId, req.valid!.body.reason));

export const listReports = async (req: Request, res: Response) => res.json(await reportService.listReports(req.valid!.query));
export const resolveReport = async (req: Request, res: Response) =>
    res.json(await reportService.resolveReport(adminId(req), req.valid!.params.reportId, req.valid!.body));

export const getAnalytics = async (_req: Request, res: Response) => res.json(await analytics.summary());
export const getAuditLog = async (req: Request, res: Response) => {
    const { limit, offset } = req.valid!.query;
    res.json(await admin.listAudit(limit, offset));
};

// Member-facing: report a user or listing.
export const createReport = async (req: Request, res: Response) =>
    res.status(201).json(await reportService.createReport(req.user!.id, req.valid!.body));
