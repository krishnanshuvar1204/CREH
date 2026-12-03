import nodemailer from "nodemailer";
import { env } from "../config/env";
import { logger } from "../lib/logger";

export interface EmailMessage {
    to: string;
    subject: string;
    text: string;
}

// Third-party mail goes only through this interface (SPEC section 7).
export interface EmailProvider {
    send(message: EmailMessage): Promise<void>;
}

// Dev implementation: prints the email in the API log so verification codes are copy-pasteable.
export class ConsoleEmailProvider implements EmailProvider {
    async send(m: EmailMessage) {
        logger.info(
            `\n----- EMAIL (console provider) -----\nTo: ${m.to}\nSubject: ${m.subject}\n\n${m.text}\n------------------------------------`
        );
    }
}

export class GmailSmtpEmailProvider implements EmailProvider {
    private transporter = nodemailer.createTransport({
        service: "gmail",
        auth: {
            user: env.GMAIL_USER,
            pass: env.GMAIL_APP_PASSWORD.replace(/\s+/g, ""),
        },
    });

    async send(m: EmailMessage) {
        await this.transporter.sendMail({
            from: env.EMAIL_FROM,
            to: m.to,
            subject: m.subject,
            text: m.text,
        });
    }
}

const build = (): EmailProvider => {
    if (env.EMAIL_PROVIDER === "gmail") {
        if (!env.GMAIL_USER || !env.GMAIL_APP_PASSWORD) {
            throw new Error("EMAIL_PROVIDER=gmail requires GMAIL_USER and GMAIL_APP_PASSWORD");
        }
        return new GmailSmtpEmailProvider();
    }
    return new ConsoleEmailProvider();
};

export const emailProvider: EmailProvider = build();
