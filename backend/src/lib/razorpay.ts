import Razorpay from "razorpay";
import { env } from "../config/env";
import { HttpError } from "./errors";

let client: Razorpay | null = null;

export const razorpayConfigured = () => !!env.RAZORPAY_KEY_ID && !!env.RAZORPAY_KEY_SECRET;

export const getRazorpayClient = (): Razorpay => {
    if (!razorpayConfigured()) throw new HttpError(503, "Payments are not configured on this server");
    client ??= new Razorpay({ key_id: env.RAZORPAY_KEY_ID, key_secret: env.RAZORPAY_KEY_SECRET });
    return client;
};
