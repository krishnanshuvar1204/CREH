import { Request, Response } from "express";
import * as reviewService from "../services/reviewService";
import * as reputation from "../services/reputationService";

export const addReview = async (req: Request, res: Response) => {
    res.status(201).json(await reviewService.createReview(req.user!.id, req.valid!.body));
};

export const getUserReviews = async (req: Request, res: Response) => {
    const { userId, limit, offset } = { ...req.valid!.params, ...req.valid!.query } as { userId: number; limit?: number; offset?: number };
    res.json(await reviewService.listReviewsFor(userId, limit, offset));
};

export const getUserReputation = async (req: Request, res: Response) => {
    res.json(await reputation.getReputation(req.valid!.params.userId));
};

// Exchanges I finished but have not reviewed yet (drives the review prompt).
export const getPendingReviews = async (req: Request, res: Response) => {
    res.json(await reputation.pendingReviewsFor(req.user!.id));
};
