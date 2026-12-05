import type { AnnouncementsResponse, CommunityGroup, PendingReview, Reputation, ReviewsResponse } from "../types";

// Demo data only (SPEC 7b). Shown with a "Demo data" badge when the API is unreachable.
const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

export const mockReputation = (userId: number): Reputation => ({
  user_id: userId,
  name: "Sample Neighbour",
  avatar_url: null,
  score: 4.62,
  review_count: 6,
  average_rating: 4.83,
  completed_exchanges: 7,
  badges: [
    { key: "first_exchange", label: "First exchange", description: "Completed a first exchange" },
    { key: "reliable_5", label: "Reliable neighbour", description: "Completed 5 exchanges" },
    { key: "top_rated", label: "Top rated", description: "Average rating of 4.8+ across 5+ reviews" },
  ],
});

export const mockReviews = (): ReviewsResponse => ({
  total: 2,
  items: [
    { id: -1, rating: 5, comment: "Super friendly and on time. Sample review.", created_at: ago(3), reviewer: { id: 9001, name: "Alice" }, resource_title: "DeWalt Power Drill" },
    { id: -2, rating: 4, comment: "Item was exactly as described. Sample review.", created_at: ago(30), reviewer: { id: 9002, name: "Bob" }, resource_title: "Camping Tent" },
  ],
});

export const mockPendingReviews = (): PendingReview[] => [];

export const mockGroups = (): CommunityGroup[] => [
  { id: -1, name: "Maple Street Neighbours", description: "Sample group for borrowing around Maple Street.", created_at: ago(40), member_count: 12, is_member: false, my_role: null },
  { id: -2, name: "Weekend Makers", description: "Tools, workshop gear and project help. Sample group.", created_at: ago(10), member_count: 5, is_member: true, my_role: "member" },
];

export const mockAnnouncements = (): AnnouncementsResponse => ({
  total: 1,
  items: [{ id: -1, title: "Tool swap Saturday", body: "Bring what you can spare. This is a sample announcement.", created_at: ago(1), author: { id: 9001, name: "Alice" } }],
});
