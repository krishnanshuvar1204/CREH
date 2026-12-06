// Shapes returned by the API. Mock fixtures in src/mocks use these same types so they cannot drift silently.

export interface PublicUser {
  id: number;
  name: string;
  email?: string;
  phone?: string | null;
  reputation?: number | string;
  verification_status?: string;
}

export type ResourceCategory = "tools" | "electronics" | "outdoors" | "furniture" | "kitchen" | "books" | "other";
export type ResourceAvailability = "AVAILABLE" | "RESERVED" | "BORROWED" | "UNAVAILABLE";
export type ResourceType = "LOAN" | "DONATION";

export interface Resource {
  id: number;
  title: string;
  description: string;
  category: ResourceCategory;
  resource_type: ResourceType;
  is_donation: boolean;
  lending_duration_days: number | null;
  // Refundable deposit in INR, set by the owner (loans only). The API sends a number from discovery and a decimal string elsewhere.
  security_deposit_amount: number | string | null;
  sharing_radius_m: number;
  image_urls: string[];
  availability: ResourceAvailability;
  location: { type?: "Point"; coordinates: [number, number] }; // [lng, lat]
  owner?: PublicUser;
  // Discovery only: distance from the search origin, rounded to 50 m. `location` is an approximate pin there.
  distance_m?: number;
}

export type DiscoverySort = "distance" | "recent";

// GET /discovery/nearby
export interface DiscoveryResponse {
  items: Resource[];
  total: number;
  limit: number;
  offset: number;
  has_more: boolean;
}

export type RequestStatus =
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "CANCELLED"
  | "EXPIRED"
  | "SUPERSEDED"
  | "ACTIVE"
  | "OVERDUE"
  | "RETURNED_PENDING_REVIEW"
  | "COMPLETED"
  | "DISPUTED"
  | "RESOLVED_REFUNDED"
  | "RESOLVED_PAID_TO_OWNER";

// What both parties see about the deposit (amounts in INR).
export type DepositStatus = "unpaid" | "held" | "refunded" | "refund_pending" | "split" | "forfeited";
export interface DepositSummary {
  amount: number;
  status: DepositStatus;
  refunded: number;
  refund_due: number;
  owner_share: number;
  owner_paid_out: boolean;
}

export interface ExchangeRequest {
  id: number;
  status: RequestStatus;
  // Snapshot of the listing's deposit at request time (owner-set; the borrower cannot change it).
  security_deposit_amount: number | string | null;
  deposit_paid: boolean;
  deposit: DepositSummary | null;
  status_reason: string | null;
  return_evidence_urls?: string[];
  borrower_confirmed_pickup_at?: string | null;
  pickup_denied_at?: string | null;
  requested_start: string | null;
  requested_end: string | null;
  due_date: string | null;
  approved_at: string | null;
  picked_up_at: string | null;
  returned_at: string | null;
  created_at: string;
  resource: Resource & { owner: PublicUser };
  requester: PublicUser;
}

export type DisputeKind = "NON_RETURN" | "DAMAGE" | "NOT_AS_DESCRIBED" | "OTHER";

interface DisputeBase {
  id: number;
  kind: DisputeKind;
  reason: string;
  evidence_urls: string[];
  status: "OPEN" | "RESOLVED";
  created_at: string;
  response_due_at: string | null;
  response_text: string | null;
  response_evidence_urls: string[];
  responded_at: string | null;
  proposed_owner_percent: number | null;
  proposed_by_id: number | null;
  owner_countered: boolean;
  borrower_countered: boolean;
  escalated_at: string | null;
  escalated_by_id: number | null;
  resolved_owner_percent: number | null;
  resolution: "ADMIN" | "SETTLEMENT" | null;
  resolved_at: string | null;
  admin_notes: string | null;
}

// GET /requests/:id/dispute (what a party of the exchange sees)
export interface Dispute extends DisputeBase {
  request_id: number;
  my_role: "owner" | "requester";
  opened_by: "owner" | "requester";
  deposit: DepositSummary | null;
  can_respond: boolean;
  can_propose: boolean;
  can_accept: boolean;
  can_escalate: boolean;
}

// GET /disputes (admin queue)
export interface AdminDispute extends DisputeBase {
  raised_by: { id: number; name: string; role: "owner" | "requester" };
  request: { id: number; status: RequestStatus; due_date: string | null; returned_at: string | null };
  // True once the borrower recorded a return (or an admin confirmed the owner has the item back).
  item_returned: boolean;
  resource: { id: number; title: string };
  owner: { id: number; name: string };
  borrower: { id: number; name: string };
  deposit: DepositSummary | null;
  awaiting_response: boolean;
  can_decide: boolean;
}

// GET /admin/payouts
export interface Payout {
  payment_id: number;
  request_id: number;
  resource_title: string;
  owner: { id: number; name: string; email: string };
  borrower: { id: number; name: string };
  deposit: number;
  owner_share: number;
  refunded_to_borrower: number;
  refund_pending: boolean;
  refund_error: string | null;
  settled_at: string | null;
  paid_out_at: string | null;
  payout_note: string | null;
}

export type VerificationStatus = "unverified" | "email_verified" | "community_pending" | "community_verified";

// GET /users/me
export interface UserProfile {
  id: number;
  name: string;
  email: string;
  role: "member" | "admin";
  verification_status: VerificationStatus;
  phone: string | null;
  address: string | null;
  bio: string | null;
  avatar_url: string | null;
  reputation_score: string;
  community_verification_note: string | null;
  community_verification_submitted_at: string | null;
  home_location: { lat: number; lng: number } | null;
  created_at: string;
}

export type NotificationType =
  | "request_new"
  | "request_approved"
  | "request_rejected"
  | "request_cancelled"
  | "request_superseded"
  | "deposit_paid"
  | "pickup_confirmed"
  | "return_submitted"
  | "return_confirmed"
  | "dispute_opened"
  | "dispute_resolved"
  | "due_soon"
  | "overdue"
  | "overdue_reminder"
  | "review_received"
  | "group_announcement"
  | "moderation_notice"
  | "deposit_refunded"
  | "request_expired"
  | "settlement_proposed"
  | "pickup_reminder"
  | "payment_reminder"
  | "no_show_reported"
  | "handover_claimed"
  | "handover_disputed";

export interface AppNotification {
  id: number;
  type: NotificationType;
  title: string;
  body: string;
  request_id: number | null;
  read_at: string | null;
  email_status: "pending" | "sent" | "failed" | "skipped";
  created_at: string;
}

// GET /notifications
export interface NotificationsResponse {
  items: AppNotification[];
  total: number;
  unread_count: number;
  limit: number;
  offset: number;
}

// ---- Phase 6: trust & community ----
export interface Badge {
  key: string;
  label: string;
  description: string;
}

// GET /users/:id/reputation
export interface Reputation {
  user_id: number;
  name: string;
  avatar_url?: string | null;
  score: number;
  review_count: number;
  average_rating: number | null;
  completed_exchanges: number;
  badges: Badge[];
}

export interface Review {
  id: number;
  rating: number;
  comment: string;
  created_at: string;
  reviewer: { id: number; name: string };
  resource_title: string | null;
}

// GET /users/:id/reviews
export interface ReviewsResponse {
  total: number;
  items: Review[];
}

// GET /users/me/pending-reviews
export interface PendingReview {
  request_id: number;
  resource_title: string;
  reviewee: { id: number; name: string };
  completed_at: string;
}

export interface CommunityGroup {
  id: number;
  name: string;
  description: string;
  created_at: string;
  member_count: number;
  is_member: boolean;
  my_role: "owner" | "member" | null;
}

export interface GroupAnnouncement {
  id: number;
  title: string;
  body: string;
  created_at: string;
  author: { id: number; name: string };
}

// GET /groups/:id/announcements
export interface AnnouncementsResponse {
  total: number;
  items: GroupAnnouncement[];
}

// ---- Phase 7: admin & moderation ----
export interface AdminAnalytics {
  generated_at: string;
  users: { total: number; suspended: number; email_verified: number; community_verified: number; community_pending: number; new_last_30_days: number };
  listings: {
    total: number;
    hidden: number;
    donations: number;
    new_last_30_days: number;
    by_category: Record<string, number>;
    by_availability: Record<string, number>;
  };
  exchanges: {
    total: number;
    completed: number;
    in_progress: number;
    overdue: number;
    new_last_30_days: number;
    by_status: Record<string, number>;
    avg_hours_to_approval: number | null;
    completion_rate: number | null;
  };
  moderation: { open_reports: number; open_disputes: number; reviews: number; groups: number };
}

export interface AdminUser {
  id: number;
  name: string;
  email: string;
  role: "member" | "admin";
  verification_status: VerificationStatus;
  reputation_score: string;
  suspended_at: string | null;
  community_verification_note: string | null;
  community_verification_submitted_at: string | null;
  created_at: string;
}

export interface AdminResource {
  id: number;
  title: string;
  category: ResourceCategory;
  resource_type: ResourceType;
  availability: ResourceAvailability;
  hidden_at: string | null;
  hidden_reason: string | null;
  deleted_at: string | null;
  created_at: string;
  owner: { id: number; name: string };
}

export type ReportReason = "spam" | "inappropriate" | "unsafe" | "scam" | "harassment" | "other";

export interface AdminReport {
  id: number;
  target_type: "user" | "resource";
  target_id: number;
  reason: ReportReason;
  details: string;
  status: "OPEN" | "RESOLVED" | "DISMISSED";
  action_taken: string | null;
  resolution_note: string | null;
  created_at: string;
  resolved_at: string | null;
  reporter: { id: number; name: string };
  target_user: { id: number; name: string; suspended: boolean } | null;
  target_resource: { id: number; title: string; hidden: boolean; deleted: boolean } | null;
}

export interface Paged<T> {
  total: number;
  items: T[];
}

export interface AuditEntry {
  id: number;
  action: string;
  target_type: string;
  target_id: number;
  note: string | null;
  created_at: string;
  admin: { id: number; name: string };
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, any>) => {
      open: () => void;
      on: (event: string, cb: (response: any) => void) => void;
    };
  }
}
