import crypto from "crypto";
import { Request, Response } from "express";
import Razorpay from "razorpay";
import { env } from "../config/env";
import { badRequest, HttpError, unauthorized } from "../lib/errors";
import { logger } from "../lib/logger";
import * as requestService from "../services/requestService";

const getRazorpayClient = () => {
    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
        throw unauthorized("Razorpay credentials are not configured");
    }
    return new Razorpay({
        key_id: env.RAZORPAY_KEY_ID,
        key_secret: env.RAZORPAY_KEY_SECRET,
    });
};

export const createOrder = async (req: Request, res: Response) => {
    const { amount, currency, receipt, requestId } = req.valid!.body as {
        amount?: number;
        currency: string;
        receipt?: string;
        requestId?: number;
    };

    let orderAmount = amount;
    if (requestId !== undefined) {
        const request = await requestService.assertPayableDeposit(req.user!.id, requestId);
        orderAmount = Math.round(Number(request.security_deposit_amount) * 100);
    }
    if (!orderAmount || orderAmount < 100) {
        throw badRequest("Amount must be at least 100 paise (1 INR)");
    }

    const razorpay = getRazorpayClient();

    try {
        const order = await razorpay.orders.create({
            amount: orderAmount,
            currency,
            receipt: receipt || (requestId ? `req_${requestId}_${Date.now()}` : `rcpt_${Date.now()}`),
        });
        res.json({
            order_id: order.id,
            amount: order.amount,
            currency: order.currency,
        });
    } catch (err: any) {
        if (err?.statusCode === 401) {
            throw unauthorized("Razorpay authentication failed");
        }
        logger.error({ err, userId: req.user?.id }, "Razorpay order creation failed");
        throw new HttpError(500, "Failed to create payment order");
    }
};

export const verifyPayment = async (req: Request, res: Response) => {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, requestId } = req.valid!.body as {
        razorpay_order_id: string;
        razorpay_payment_id: string;
        razorpay_signature: string;
        requestId?: number;
    };

    if (!env.RAZORPAY_KEY_SECRET) {
        throw unauthorized("Razorpay credentials are not configured");
    }

    const expected = crypto
        .createHmac("sha256", env.RAZORPAY_KEY_SECRET)
        .update(`${razorpay_order_id}|${razorpay_payment_id}`)
        .digest("hex");

    const expectedBuf = Buffer.from(expected, "utf8");
    const actualBuf = Buffer.from(razorpay_signature, "utf8");
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
        throw badRequest("Invalid payment signature");
    }

    let updatedRequest: ReturnType<typeof requestService.toViewerRequest> | undefined;
    if (requestId !== undefined) {
        const saved = await requestService.payDeposit(req.user!.id, requestId);
        updatedRequest = requestService.toViewerRequest(saved, req.user!.id);
    }

    res.json({
        success: true,
        message: updatedRequest ? "Deposit paid. Collect the item from the owner." : "Payment verified.",
        razorpay_order_id,
        razorpay_payment_id,
        ...(updatedRequest ? { request: updatedRequest } : {}),
    });
};
