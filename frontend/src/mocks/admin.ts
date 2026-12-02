import type { AdminAnalytics, AdminReport, AdminResource, AdminUser, AuditEntry, Paged } from "../types";

// Demo data only (SPEC 7b). Shown with a "Demo data" badge when the API is unreachable.
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

export const mockAnalytics = (): AdminAnalytics => ({
  generated_at: new Date().toISOString(),
  users: { total: 42, suspended: 1, email_verified: 36, community_verified: 9, community_pending: 2, new_last_30_days: 11 },
  listings: {
    total: 58,
    hidden: 1,
    donations: 7,
    new_last_30_days: 14,
    by_category: { tools: 20, outdoors: 12, kitchen: 9, electronics: 8, books: 5, furniture: 3, other: 1 },
    by_availability: { AVAILABLE: 40, RESERVED: 5, BORROWED: 9, UNAVAILABLE: 4 },
  },
  exchanges: {
    total: 77,
    completed: 52,
    in_progress: 12,
    overdue: 2,
    new_last_30_days: 23,
    by_status: { COMPLETED: 50, ACTIVE: 8, PENDING: 6, REJECTED: 5, CANCELLED: 4, OVERDUE: 2, APPROVED: 2 },
    avg_hours_to_approval: 6.4,
    completion_rate: 85.2,
  },
  moderation: { open_reports: 2, open_disputes: 1, reviews: 61, groups: 4 },
});

export const mockAdminUsers = (): Paged<AdminUser> => ({
  total: 2,
  items: [
    { id: -1, name: "Demo Member", email: "member@example.test", role: "member", verification_status: "community_pending", reputation_score: "4.20", suspended_at: null, community_verification_note: "I live on Maple Street. Sample note.", community_verification_submitted_at: ago(1), created_at: ago(20) },
    { id: -2, name: "Demo Suspended", email: "suspended@example.test", role: "member", verification_status: "email_verified", reputation_score: "3.10", suspended_at: ago(2), community_verification_note: null, community_verification_submitted_at: null, created_at: ago(60) },
  ],
});

export const mockAdminResources = (): Paged<AdminResource> => ({
  total: 1,
  items: [{ id: -1, title: "Demo Ladder", category: "tools", resource_type: "LOAN", availability: "AVAILABLE", hidden_at: null, hidden_reason: null, deleted_at: null, created_at: ago(5), owner: { id: -1, name: "Demo Member" } }],
});

export const mockReports = (): Paged<AdminReport> => ({
  total: 1,
  items: [
    { id: -1, target_type: "resource", target_id: -1, reason: "unsafe", details: "Sample report: ladder looks broken.", status: "OPEN", action_taken: null, resolution_note: null, created_at: ago(1), resolved_at: null, reporter: { id: -2, name: "Demo Reporter" }, target_user: { id: -1, name: "Demo Member", suspended: false }, target_resource: { id: -1, title: "Demo Ladder", hidden: false, deleted: false } },
  ],
});

export const mockAudit = (): Paged<AuditEntry> => ({
  total: 1,
  items: [{ id: -1, action: "resource.hide", target_type: "resource", target_id: -1, note: "Sample entry", created_at: ago(1), admin: { id: -9, name: "Demo Admin" } }],
});
