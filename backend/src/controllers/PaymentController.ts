import { Request, Response } from "express";
import * as paymentService from "../services/paymentService";
import * as requestService from "../services/requestService";
import { logger } from "../lib/logger";
import { env } from "../config/env";

// Starts a deposit payment. The amount comes from the request (the owner's deposit on the listing), never the client.
export const createOrder = async (req: Request, res: Response) => {
    const order = await paymentService.createDepositOrder(req.user!.id, req.valid!.body.requestId);
    res.json({ order_id: order.order_id, amount: order.amount, currency: order.currency });
};

// Called by the browser after the Razorpay popup succeeds. Razorpay is asked to confirm it; the signature alone is not trusted.
export const verifyPayment = async (req: Request, res: Response) => {
    const { requestId } = await paymentService.verifyAndCapture(req.user!.id, req.valid!.body);
    const request = await requestService.getRequestForViewer(req.user!.id, requestId);
    res.json({ success: true, message: "Deposit paid. Collect the item from the owner.", request });
};

// Razorpay -> us. Mounted with a raw body parser (the signature covers the exact bytes), outside the user routes.
export const razorpayWebhook = async (req: Request, res: Response) => {
    if (!env.RAZORPAY_WEBHOOK_SECRET) return void res.status(503).json({ error: "Webhook is not configured" });
    const raw: Buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
    if (!paymentService.verifyWebhookSignature(raw, req.get("x-razorpay-signature"))) {
        return void res.status(400).json({ error: "Invalid signature" });
    }
    let event: unknown;
    try {
        event = JSON.parse(raw.toString("utf8"));
    } catch {
        return void res.status(400).json({ error: "Invalid payload" });
    }
    try {
        const result = await paymentService.handleWebhookEvent(event);
        res.json({ status: result });
    } catch (err) {
        // Non-2xx makes Razorpay retry later, which is what we want for a transient failure.
        logger.error({ err }, "Razorpay webhook handling failed");
        res.status(500).json({ error: "Could not process the event" });
    }
};
