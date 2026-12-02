import { Request, Response } from "express";
import * as groupService from "../services/groupService";

export const listGroups = async (req: Request, res: Response) => {
    res.json(await groupService.listGroups(req.user?.id, req.valid!.query));
};
export const getGroup = async (req: Request, res: Response) => {
    res.json(await groupService.getGroup(req.valid!.params.groupId, req.user?.id));
};
export const createGroup = async (req: Request, res: Response) => {
    res.status(201).json(await groupService.createGroup(req.user!.id, req.valid!.body));
};
export const joinGroup = async (req: Request, res: Response) => {
    res.json(await groupService.joinGroup(req.user!.id, req.valid!.params.groupId));
};
export const leaveGroup = async (req: Request, res: Response) => {
    res.json(await groupService.leaveGroup(req.user!.id, req.valid!.params.groupId));
};
export const listAnnouncements = async (req: Request, res: Response) => {
    const { limit, offset } = req.valid!.query;
    res.json(await groupService.listAnnouncements(req.user!.id, req.valid!.params.groupId, limit, offset));
};
export const postAnnouncement = async (req: Request, res: Response) => {
    res.status(201).json(await groupService.postAnnouncement(req.user!.id, req.valid!.params.groupId, req.valid!.body));
};
