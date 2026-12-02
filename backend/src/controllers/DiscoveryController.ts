import { Request, Response } from "express";
import { searchNearbyCached } from "../services/discoveryCache";

export const getNearby = async (req: Request, res: Response) => {
    const { result, cache } = await searchNearbyCached(req.valid!.query);
    res.setHeader("X-Cache", cache);
    res.json(result);
};
