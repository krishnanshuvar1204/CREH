import { z } from "zod";
import { ReportReason, ReportStatus, ReportTargetType } from "../entity/Report";
import { VerificationStatus } from "../entity/User";
import { ResourceAvailability, ResourceCategory, ResourceType, SHARING_RADII_M } from "../entity/Resource";
import { DisputeKind } from "../entity/Dispute";

const id = z.coerce.number().int().positive();
const imageData = z.string().max(12 * 1024 * 1024);

// Password policy (P1-07): at least 8 characters with a letter and a digit. Login does not re-check it,
// so older accounts and seeded demo accounts can still sign in.
export const passwordPolicy = z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128)
    .regex(/[A-Za-z]/, "Password must contain a letter")
    .regex(/[0-9]/, "Password must contain a number");

export const idParam = (name: string) => z.object({ [name]: id });

const optionalText = (max: number) =>
    z
        .string()
        .trim()
        .max(max)
        .nullish()
        .transform((v) => (v === undefined ? undefined : v === "" || v === null ? null : v));

const phoneField = optionalText(30).refine(
    (v) => v == null || /^\+?[0-9 ()-]{7,20}$/.test(v),
    "Enter a valid phone number"
);

// ---- Auth ----
export const registerSchema = z.object({
    name: z.string().trim().min(1, "Name is required").max(100),
    email: z.string().trim().toLowerCase().max(254).pipe(z.email("Invalid email")),
    password: passwordPolicy,
    phone: phoneField,
});

export const loginSchema = z.object({
    email: z.string().trim().toLowerCase().pipe(z.email("Invalid email")),
    password: z.string().min(1).max(128),
});

export const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });
export const logoutSchema = z.object({ refreshToken: z.string().min(20).max(200).optional() });
export const verifyEmailSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code") });

// ---- Users / profile ----
export const updateProfileSchema = z.object({
    name: z.string().trim().min(1, "Name is required").max(100).optional(),
    phone: phoneField,
    address: optionalText(300),
    bio: optionalText(500),
    avatarBase64: imageData.nullish(),
    removeAvatar: z.boolean().optional(),
});

const coord = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
export const setLocationSchema = z.union([
    coord,
    z.object({ query: z.string().trim().min(3, "Enter at least 3 characters").max(200) }),
]);

export const communityVerificationSchema = z.object({
    note: z.string().trim().min(10, "Tell us a little more (10+ characters)").max(1000),
});

// ---- Resources ----
const category = z.enum(ResourceCategory);
const radiusM = z.coerce
    .number()
    .refine((v) => (SHARING_RADII_M as readonly number[]).includes(v), "Radius must be 500, 1000, 2000 or 5000 metres");
const lngLat = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) });
const duration = z.coerce.number().int().min(1).max(365);

// Repeated (`?category=a&category=b`) or comma separated (`?category=a,b`) values both work.
const listParam = <T extends z.ZodType>(item: T) =>
    z.preprocess(
        (v) =>
            v === undefined || v === ""
                ? undefined
                : (Array.isArray(v) ? v : [v]).flatMap((x) => String(x).split(",")).map((x) => x.trim()).filter(Boolean),
        z.array(item).min(1).max(10).optional()
    );

// GET /discovery/nearby (FR-C-1..4). Radius is metres from the fixed set; paused (UNAVAILABLE) items are never listed.
export const discoveryQuerySchema = z.object({
    lat: z.coerce.number().min(-90).max(90),
    lng: z.coerce.number().min(-180).max(180),
    radius_m: z.coerce
        .number()
        .refine((v) => (SHARING_RADII_M as readonly number[]).includes(v), "Radius must be 500, 1000, 2000 or 5000 metres")
        .default(5000),
    category: listParam(category),
    availability: listParam(z.enum([ResourceAvailability.AVAILABLE, ResourceAvailability.RESERVED, ResourceAvailability.BORROWED]))
        .transform((v) => v ?? [ResourceAvailability.AVAILABLE]),
    sort: z.enum(["distance", "recent"]).default("distance"),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    offset: z.coerce.number().int().min(0).max(10000).default(0),
});

// Refundable security deposit in INR, set by the owner on a loan listing. Empty / 0 = no deposit. Razorpay needs >= ₹1.
const deposit = z.coerce
    .number()
    .min(0)
    .max(100000)
    .refine((v) => v === 0 || v >= 1, "A deposit must be at least ₹1")
    .nullish()
    .transform((v) => (v ? Math.round(v * 100) / 100 : null));

export const createResourceSchema = z
    .object({
        title: z.string().trim().min(1).max(150),
        description: z.string().trim().min(1).max(2000),
        category,
        resource_type: z.enum(ResourceType).default(ResourceType.LOAN),
        sharing_radius_m: radiusM.default(2000),
        lending_duration_days: duration.nullish().transform((v) => v ?? undefined),
        security_deposit_amount: deposit,
        location: lngLat,
    })
    .refine((v) => v.resource_type === ResourceType.LOAN || v.security_deposit_amount === null, {
        message: "Donations cannot have a deposit",
        path: ["security_deposit_amount"],
    });

// Owner edit. `availability` only toggles pause/resume; RESERVED/BORROWED are driven by the request flow.
export const updateResourceSchema = z
    .object({
        title: z.string().trim().min(1).max(150),
        description: z.string().trim().min(1).max(2000),
        category,
        resource_type: z.enum(ResourceType),
        sharing_radius_m: radiusM,
        lending_duration_days: duration.nullable(),
        security_deposit_amount: deposit,
        location: lngLat,
        availability: z.enum(["AVAILABLE", "UNAVAILABLE"]),
    })
    .partial()
    .refine((v) => Object.keys(v).length > 0, "Nothing to update");

// Attach an image: either base64 (local storage) or a URL returned by a signed direct upload.
export const addResourceImageSchema = z
    .object({ imageBase64: imageData.optional(), url: z.url().max(500).optional() })
    .refine((v) => !!v.imageBase64 !== !!v.url, "Provide either imageBase64 or url");

export const removeResourceImageSchema = z.object({ url: z.string().min(1).max(500) });

export const seedNearMeSchema = z.object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
});

// ---- Requests ----
// Dates are calendar days (YYYY-MM-DD or ISO). Window rules that depend on the item are checked in the service.
export const createRequestSchema = z
    .object({
        resourceId: id,
        requested_start: z.coerce.date().optional(),
        requested_end: z.coerce.date().optional(),
    })
    .refine((v) => !v.requested_start || !v.requested_end || v.requested_end >= v.requested_start, {
        message: "requested_end must be on or after requested_start",
        path: ["requested_end"],
    });

export const ownerReviewSchema = z.object({
    isOk: z.boolean(),
    reason: z.string().trim().max(1000).optional(),
});

// Owner reports that the borrower never collected an approved item. `penalize` is opt-in: false by default.
export const reportNoShowSchema = z.object({
    penalize: z.boolean().default(false),
});

// The borrower hands the item back: photos are optional here and required by the service when a deposit is held.
// (Express 5 leaves the body undefined when nothing was sent, hence the preprocess.)
export const returnItemSchema = z.preprocess((v) => v ?? {}, z.object({ evidenceBase64: z.array(imageData).max(3).optional() }));

// ---- Disputes ----
const evidenceImages = z.array(imageData).max(3).optional();
export const openDisputeSchema = z.object({
    kind: z.enum(DisputeKind).optional(),
    reason: z.string().trim().min(10, "Describe what happened (10+ characters)").max(2000),
    evidenceBase64: evidenceImages,
});
export const respondDisputeSchema = z.object({
    text: z.string().trim().min(3, "Write your side of the story").max(2000),
    evidenceBase64: evidenceImages,
});
const ownerPercent = z.coerce.number().int().min(0).max(100);
export const settlementSchema = z.object({ ownerPercent });
// Admin decision: the share of the deposit the OWNER receives (0 = full refund to the borrower, 100 = owner keeps it).
// `refundRequester` is the old boolean form (true = 0, false = 100).
export const resolveDisputeSchema = z
    .object({
        ownerPercent: ownerPercent.optional(),
        refundRequester: z.boolean().optional(),
        adminNotes: z.string().trim().max(2000).optional(),
        // The admin confirms the owner has the item back (needed for a full refund when no return is recorded).
        itemRecovered: z.boolean().optional(),
    })
    .refine((v) => v.ownerPercent !== undefined || v.refundRequester !== undefined, { message: "Provide ownerPercent" })
    .transform((v) => ({ ownerPercent: v.ownerPercent ?? (v.refundRequester ? 0 : 100), adminNotes: v.adminNotes, itemRecovered: v.itemRecovered }));
export const disputesQuerySchema = z.object({ state: z.enum(["open", "resolved"]).default("open") });
export const payoutsQuerySchema = z.object({ state: z.enum(["pending", "paid"]).default("pending") });
export const payoutPaidSchema = z.object({ note: z.string().trim().max(500).optional() });

// ---- Payments (Razorpay) ----
// The amount is never client-supplied: it is the deposit on the request (set by the owner on the listing).
export const createOrderSchema = z.object({ requestId: id });

export const verifyPaymentSchema = z.object({
    razorpay_order_id: z.string().trim().min(1, "razorpay_order_id is required"),
    razorpay_payment_id: z.string().trim().min(1, "razorpay_payment_id is required"),
    razorpay_signature: z.string().trim().min(1, "razorpay_signature is required"),
    requestId: id,
});

// ---- Reviews ----
export const createReviewSchema = z.object({
    revieweeId: id,
    requestId: id,
    rating: z.number().int().min(1).max(5),
    comment: z.string().trim().min(1).max(1000),
});

// ---- Chat ----
export const sendMessageSchema = z
    .object({
        text: z.string().max(2000).nullish(),
        imageBase64: imageData.nullish(),
    })
    .refine((v) => (v.text && v.text.trim()) || v.imageBase64, { message: "Message must have text or an image" });

// ---- Notifications ----
export const listNotificationsSchema = z.object({
    unread: z
        .enum(["true", "false", "1", "0"])
        .optional()
        .transform((v) => v === "true" || v === "1"),
    limit: z.coerce.number().int().min(1).max(50).default(20),
    offset: z.coerce.number().int().min(0).default(0),
});

// ---- Reputation / reviews list ----
export const pageQuerySchema = z.object({
    limit: z.coerce.number().int().min(1).max(50).default(20),
    offset: z.coerce.number().int().min(0).default(0),
});

// ---- Community groups (P6-04) ----
export const createGroupSchema = z.object({
    name: z.string().trim().min(3, "Name must be at least 3 characters").max(80),
    description: z.string().trim().max(500).optional(),
});
export const listGroupsSchema = pageQuerySchema.extend({
    q: z.string().trim().max(80).optional(),
    mine: z
        .enum(["true", "false", "1", "0"])
        .optional()
        .transform((v) => v === "true" || v === "1"),
});
export const announcementSchema = z.object({
    title: z.string().trim().min(1).max(150),
    body: z.string().trim().min(1).max(2000),
});

// ---- Admin & moderation (Phase 7) ----
const searchText = z.string().trim().max(100).optional();
const reasonText = z.string().trim().min(3, "Give a short reason (3+ characters)").max(1000);
const optionalNote = z.string().trim().max(1000).optional();

export const adminUsersQuerySchema = pageQuerySchema.extend({
    q: searchText,
    status: z.enum(["all", "suspended", ...Object.values(VerificationStatus)] as [string, ...string[]]).default("all"),
});
export const suspendUserSchema = z.object({ reason: reasonText });
export const noteSchema = z.object({ note: optionalNote });
export const verificationDecisionSchema = z.object({ decision: z.enum(["approve", "reject"]), note: optionalNote });

export const adminResourcesQuerySchema = pageQuerySchema.extend({
    q: searchText,
    state: z.enum(["all", "hidden", "deleted"]).default("all"),
});
export const reasonSchema = z.object({ reason: reasonText });

export const createReportSchema = z.object({
    target_type: z.enum(ReportTargetType),
    target_id: id,
    reason: z.enum(ReportReason),
    details: z.string().trim().max(1000).optional(),
    request_id: id.optional(),
});
export const adminReportsQuerySchema = pageQuerySchema.extend({
    status: z.enum(["all", ...Object.values(ReportStatus)] as [string, ...string[]]).default(ReportStatus.OPEN),
    type: z.enum(ReportTargetType).optional(),
});
export const resolveReportSchema = z.object({
    outcome: z.enum(["resolved", "dismissed"]),
    action: z.enum(["none", "hide_resource", "remove_resource", "suspend_user"]).default("none"),
    note: reasonText,
});
