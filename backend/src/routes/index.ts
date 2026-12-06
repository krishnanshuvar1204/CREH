import { Router } from "express";
import { env } from "../config/env";
import { optionalAuth, requireAdmin, requireAuth, requireVerified } from "../middleware/auth";
import {
    announcementLimiter,
    chatLimiter,
    groupCreateLimiter,
    listingCreateLimiter,
    loginLimiter,
    readLimiter,
    refreshLimiter,
    registerLimiter,
    reportLimiter,
    requestCreateLimiter,
    reviewLimiter,
    verifyLimiter,
    writeLimiter,
} from "../middleware/rateLimit";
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
    confirmReceived,
    createRequest,
    denyReceived,
    acceptSettlement,
    escalateDispute,
    getDisputes,
    getMyRequests,
    getPayouts,
    getRequestDispute,
    markPayoutPaid,
    openDispute,
    ownerReviewReturn,
    pickupRequest,
    proposeSettlement,
    rejectRequest,
    reportNoShow,
    resolveDispute,
    respondToDispute,
    returnResource,
} from "../controllers/RequestController";
import { createOrder, verifyPayment } from "../controllers/PaymentController";
import * as adminCtl from "../controllers/AdminController";
import { getNearby } from "../controllers/DiscoveryController";
import { addReview, getPendingReviews, getUserReputation, getUserReviews } from "../controllers/ReviewController";
import {
    createGroup,
    getGroup,
    joinGroup,
    leaveGroup,
    listAnnouncements,
    listGroups,
    postAnnouncement,
} from "../controllers/GroupController";
import { getMessages, sendMessage } from "../controllers/ChatController";
import { getNotifications, readAllNotifications, readNotification } from "../controllers/NotificationController";

const router = Router();
// P8-02: every route gets a per-client read/write budget; content-creating routes get a tighter one below.
router.use(readLimiter, writeLimiter);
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
router.post("/resources", requireAuth, requireVerified, listingCreateLimiter, validate(schemas.createResourceSchema), createResource);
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
router.post("/requests", requireAuth, requireVerified, requestCreateLimiter, validate(schemas.createRequestSchema), createRequest);
router.post("/requests/:requestId/approve", requireAuth, requestIdParams, approveRequest);
router.post("/requests/:requestId/reject", requireAuth, requestIdParams, rejectRequest);
router.post("/requests/:requestId/cancel", requireAuth, requestIdParams, cancelRequest);
router.post("/requests/:requestId/pickup", requireAuth, requestIdParams, pickupRequest);
router.post("/requests/:requestId/received", requireAuth, requestIdParams, confirmReceived);
router.post("/requests/:requestId/not-received", requireAuth, requestIdParams, denyReceived);
router.post("/requests/:requestId/no-show", requireAuth, requestIdParams, validate(schemas.reportNoShowSchema), reportNoShow);
router.post("/create-order", requireAuth, validate(schemas.createOrderSchema), createOrder);
router.post("/verify-payment", requireAuth, validate(schemas.verifyPaymentSchema), verifyPayment);
router.post("/requests/:requestId/return", requireAuth, requestIdParams, validate(schemas.returnItemSchema), returnResource);

// ---- Disputes: either party opens a case, the other responds, they can settle, or an admin decides ----
const disputeIdParams = validate(schemas.idParam("disputeId"), "params");
router.post("/requests/:requestId/disputes", requireAuth, reportLimiter, requestIdParams, validate(schemas.openDisputeSchema), openDispute);
router.get("/requests/:requestId/dispute", requireAuth, requestIdParams, getRequestDispute);
router.post("/disputes/:disputeId/respond", requireAuth, disputeIdParams, validate(schemas.respondDisputeSchema), respondToDispute);
router.post("/disputes/:disputeId/settlement", requireAuth, disputeIdParams, validate(schemas.settlementSchema), proposeSettlement);
router.post("/disputes/:disputeId/settlement/accept", requireAuth, disputeIdParams, acceptSettlement);
router.post("/disputes/:disputeId/escalate", requireAuth, disputeIdParams, escalateDispute);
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
    chatLimiter,
    requestIdParams,
    validate(schemas.sendMessageSchema),
    sendMessage
);

// ---- Notifications (own only) ----
router.get("/notifications", requireAuth, validate(schemas.listNotificationsSchema, "query"), getNotifications);
router.post("/notifications/read-all", requireAuth, readAllNotifications);
router.post("/notifications/:notificationId/read", requireAuth, validate(schemas.idParam("notificationId"), "params"), readNotification);

// ---- Reviews ----
router.post("/reviews", requireAuth, reviewLimiter, validate(schemas.createReviewSchema), addReview);
router.get("/users/me/pending-reviews", requireAuth, getPendingReviews);
router.get(
    "/users/:userId/reviews",
    validate(schemas.idParam("userId"), "params"),
    validate(schemas.pageQuerySchema, "query"),
    getUserReviews
);
router.get("/users/:userId/reputation", validate(schemas.idParam("userId"), "params"), getUserReputation);

// ---- Community groups ----
const groupIdParams = validate(schemas.idParam("groupId"), "params");
router.get("/groups", optionalAuth, validate(schemas.listGroupsSchema, "query"), listGroups);
router.post("/groups", requireAuth, requireVerified, groupCreateLimiter, validate(schemas.createGroupSchema), createGroup);
router.get("/groups/:groupId", optionalAuth, groupIdParams, getGroup);
router.post("/groups/:groupId/join", requireAuth, requireVerified, groupIdParams, joinGroup);
router.post("/groups/:groupId/leave", requireAuth, groupIdParams, leaveGroup);
router.get(
    "/groups/:groupId/announcements",
    requireAuth,
    groupIdParams,
    validate(schemas.pageQuerySchema, "query"),
    listAnnouncements
);
router.post(
    "/groups/:groupId/announcements",
    requireAuth,
    announcementLimiter,
    groupIdParams,
    validate(schemas.announcementSchema),
    postAnnouncement
);

// ---- Reports (any verified member) ----
router.post("/reports", requireAuth, requireVerified, reportLimiter, validate(schemas.createReportSchema), adminCtl.createReport);

// ---- Admin (P7): every /admin/* route requires the admin role ----
const admin = Router();
admin.use(requireAuth, requireAdmin);
const userIdParams = validate(schemas.idParam("userId"), "params");
admin.get("/analytics/summary", adminCtl.getAnalytics);
admin.get("/audit-log", validate(schemas.pageQuerySchema, "query"), adminCtl.getAuditLog);
admin.get("/users", validate(schemas.adminUsersQuerySchema, "query"), adminCtl.listUsers);
admin.get("/users/:userId", userIdParams, adminCtl.getUser);
admin.post("/users/:userId/suspend", userIdParams, validate(schemas.suspendUserSchema), adminCtl.suspendUser);
admin.post("/users/:userId/unsuspend", userIdParams, validate(schemas.noteSchema), adminCtl.unsuspendUser);
admin.post("/users/:userId/verification", userIdParams, validate(schemas.verificationDecisionSchema), adminCtl.decideVerification);
admin.get("/resources", validate(schemas.adminResourcesQuerySchema, "query"), adminCtl.listResources);
admin.post("/resources/:resourceId/hide", resourceIdParams, validate(schemas.reasonSchema), adminCtl.hideResource);
admin.post("/resources/:resourceId/unhide", resourceIdParams, validate(schemas.noteSchema), adminCtl.unhideResource);
admin.post("/resources/:resourceId/remove", resourceIdParams, validate(schemas.reasonSchema), adminCtl.removeResource);
admin.get("/reports", validate(schemas.adminReportsQuerySchema, "query"), adminCtl.listReports);
admin.post("/reports/:reportId/resolve", validate(schemas.idParam("reportId"), "params"), validate(schemas.resolveReportSchema), adminCtl.resolveReport);
admin.get("/payouts", validate(schemas.payoutsQuerySchema, "query"), getPayouts);
admin.post("/payouts/:paymentId/paid", validate(schemas.idParam("paymentId"), "params"), validate(schemas.payoutPaidSchema), markPayoutPaid);
router.use("/admin", admin);

// ---- Admin: disputes ----
router.get("/disputes", requireAuth, requireAdmin, validate(schemas.disputesQuerySchema, "query"), getDisputes);

router.post(
    "/disputes/:disputeId/resolve",
    requireAuth,
    requireAdmin,
    validate(schemas.idParam("disputeId"), "params"),
    validate(schemas.resolveDisputeSchema),
    resolveDispute
);

export default router;
