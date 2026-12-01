import type { NotificationsResponse } from "../types";

// Demo data only (SPEC 7b). Shown with a "Demo data" badge when the API is unreachable.
export const mockNotifications = (): NotificationsResponse => {
  const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
  const base = { request_id: null, email_status: "skipped" as const };
  return {
    items: [
      { ...base, id: -1, type: "request_new", title: "New request for DeWalt Power Drill", body: "Alice would like to borrow \"DeWalt Power Drill\". Open your dashboard to approve or decline.", read_at: null, created_at: ago(5) },
      { ...base, id: -2, type: "due_soon", title: "Return due soon: Camping Tent", body: "\"Camping Tent\" is due back tomorrow.", read_at: null, created_at: ago(180) },
      { ...base, id: -3, type: "return_confirmed", title: "Exchange completed: Folding Tables", body: "The owner confirmed the return. Thank you!", read_at: ago(1000), created_at: ago(1500) },
    ],
    total: 3,
    unread_count: 2,
    limit: 20,
    offset: 0,
  };
};
