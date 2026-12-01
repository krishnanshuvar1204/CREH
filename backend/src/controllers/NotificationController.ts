import { Request, Response } from "express";
import * as notificationService from "../services/notificationService";

export const getNotifications = async (req: Request, res: Response) => {
    const { unread, limit, offset } = req.valid!.query;
    res.json(await notificationService.listNotifications(req.user!.id, { unread, limit, offset }));
};

export const readNotification = async (req: Request, res: Response) => {
    res.json(await notificationService.markRead(req.user!.id, req.valid!.params.notificationId));
};

export const readAllNotifications = async (req: Request, res: Response) => {
    res.json(await notificationService.markAllRead(req.user!.id));
};
