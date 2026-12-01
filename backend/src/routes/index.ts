import { Router } from "express";
import { env } from "../config/env";
import { optionalAuth, requireAdmin, requireAuth, requireVerified } from "../middleware/auth";
import { loginLimiter, refreshLimiter, registerLimiter, verifyLimiter } from "../middleware/rateLimit";
import { validate } from "../middleware/validate";
import * as schemas from "../schemas";
import { login, logout, refresh, register, resendVerification, verifyEmail } from "../controllers/AuthController";
import { getMe, setLocation, updateMe, verifyCommunity } from "../controllers/UserController";
import {
    addImage,
    createResource,
    deleteResource,
    getMyResources,
    getResource,
    getResourceOptions,
    removeImage,
    seedNearMe,
    signImageUpload,
    updateResource,
} from "../controllers/ResourceController";
import {
    approveRequest,
    cancelRequest,
    createRequest,
    getDisputes,
    getMyRequests,
    ownerReviewReturn,
    pickupRequest,
    processPayment,
    rejectRequest,
    resolveDispute,
    returnResource,
} from "../controllers/RequestController";
import { getNearby } from "../controllers/DiscoveryController";
import { addReview, getUserReviews } from "../controllers/ReviewController";
import { getMessages, sendMessage } from "../controllers/ChatController";
import { getNotifications, readAllNotifications, readNotification } from "../controllers/NotificationController";

const router = Router();
const requestIdParams = validate(schemas.idParam("requestId"), "params");
const resourceIdParams = validate(schemas.idParam("resourceId"), "params");

// ---- Auth (public) ----
router.post("/auth/register", registerLimiter, validate(schemas.registerSchema), register);
router.post("/auth/login", loginLimiter, validate(schemas.loginSchema), login);
router.post("/auth/refresh", refreshLimiter, validate(schemas.refreshSchema), refresh);
router.post("/auth/logout", validate(schemas.logoutSchema), logout);

// ---- Email verification (signed in, not necessarily verified) ----
router.post("/auth/verify", requireAuth, verifyLimiter, validate(schemas.verifyEmailSchema), verifyEmail);
router.post("/auth/verify/resend", requireAuth, verifyLimiter, resendVerification);

// ---- Discovery (public) ----
router.get("/discovery/nearby", validate(schemas.discoveryQuerySchema, "query"), getNearby);

// ---- Resources ----
router.get("/resources/options", getResourceOptions);
router.post("/resources", requireAuth, requireVerified, validate(schemas.createResourceSchema), createResource);
router.get("/resources/:resourceId", optionalAuth, resourceIdParams, getResource);
router.patch(
    "/resources/:resourceId",
    requireAuth,
    requireVerified,
    resourceIdParams,
    validate(schemas.updateResourceSchema),
    updateResource
);
router.delete("/resources/:resourceId", requireAuth, resourceIdParams, deleteResource);
router.post("/resources/:resourceId/images/sign", requireAuth, requireVerified, resourceIdParams, signImageUpload);
router.post(
    "/resources/:resourceId/images",
    requireAuth,
    requireVerified,
    resourceIdParams,
    validate(schemas.addResourceImageSchema),
    addImage
);
router.delete(
    "/resources/:resourceId/images",
    requireAuth,
    resourceIdParams,
    validate(schemas.removeResourceImageSchema),
    removeImage
);
if (env.ENABLE_DEV_ROUTES) {
    router.post("/resources/seed", requireAuth, validate(schemas.seedNearMeSchema), seedNearMe);
}

// ---- Current user's data ----
router.get("/users/me", requireAuth, getMe);
router.patch("/users/me", requireAuth, validate(schemas.updateProfileSchema), updateMe);
router.put("/users/me/location", requireAuth, validate(schemas.setLocationSchema), setLocation);
router.post("/users/me/verify-community", requireAuth, validate(schemas.communityVerificationSchema), verifyCommunity);
router.get("/users/me/resources", requireAuth, getMyResources);
router.get("/users/me/requests", requireAuth, getMyRequests);

// ---- Requests / exchange lifecycle (state table: services/requestStateMachine.ts) ----
router.post("/requests", requireAuth, requireVerified, validate(schemas.createRequestSchema), createRequest);
router.post("/requests/:requestId/approve", requireAuth, requestIdParams, approveRequest);
router.post("/requests/:requestId/reject", requireAuth, requestIdParams, rejectRequest);
router.post("/requests/:requestId/cancel", requireAuth, requestIdParams, cancelRequest);
router.post("/requests/:requestId/pickup", requireAuth, requestIdParams, pickupRequest);
router.post("/requests/:requestId/pay", requireAuth, requestIdParams, processPayment);
router.post("/requests/:requestId/return", requireAuth, requestIdParams, returnResource);
router.post(
    "/requests/:requestId/review-return",
    requireAuth,
    requestIdParams,
    validate(schemas.ownerReviewSchema),
    ownerReviewReturn
);

// ---- Chat (participants, or admin for disputed exchanges) ----
router.get("/requests/:requestId/messages", requireAuth, requestIdParams, getMessages);
router.post(
    "/requests/:requestId/messages",
    requireAuth,
    requestIdParams,
    validate(schemas.sendMessageSchema),
    sendMessage
);

// ---- Notifications (own only) ----
router.get("/notifications", requireAuth, validate(schemas.listNotificationsSchema, "query"), getNotifications);
router.post("/notifications/read-all", requireAuth, readAllNotifications);
router.post("/notifications/:notificationId/read", requireAuth, validate(schemas.idParam("notificationId"), "params"), readNotification);

// ---- Reviews ----
router.post("/reviews", requireAuth, validate(schemas.createReviewSchema), addReview);
router.get("/users/:userId/reviews", validate(schemas.idParam("userId"), "params"), getUserReviews);

// ---- Admin: disputes ----
router.get("/disputes", requireAuth, requireAdmin, getDisputes);
router.post(
    "/disputes/:disputeId/resolve",
    requireAuth,
    requireAdmin,
    validate(schemas.idParam("disputeId"), "params"),
    validate(schemas.resolveDisputeSchema),
    resolveDispute
);

export default router;
