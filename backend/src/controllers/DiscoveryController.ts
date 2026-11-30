import { Request, Response } from "express";
import * as discoveryService from "../services/discoveryService";

export const getNearby = async (req: Request, res: Response) => {
    res.json(await discoveryService.searchNearby(req.valid!.query));
};
