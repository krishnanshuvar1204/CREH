import type { AdminDispute, DiscoveryResponse, DiscoverySort, ExchangeRequest, Resource } from "../types";

// Demo data only. Never contains real user data. Typed against the API response types.

export const mockResources = (): Resource[] => [
  {
    id: 101,
    title: "DeWalt Power Drill",
    category: "tools",
    resource_type: "LOAN",
    sharing_radius_m: 2000,
    image_urls: [],
    availability: "AVAILABLE",
    description: "Hardly used power drill, perfect for home projects.",
    is_donation: false,
    lending_duration_days: 7,
    security_deposit_amount: 500,
    location: { coordinates: [-122.41, 37.79] },
    owner: { id: 9001, name: "Alice", reputation: 4.8 },
  },
  {
    id: 102,
    title: "Camping Tent (4 Person)",
    category: "outdoors",
    resource_type: "LOAN",
    sharing_radius_m: 2000,
    image_urls: [],
    availability: "AVAILABLE",
    description: "Waterproof tent, great for weekend trips.",
    is_donation: false,
    lending_duration_days: 14,
    security_deposit_amount: null,
    location: { coordinates: [-122.39, 37.81] },
    owner: { id: 9002, name: "Bob", reputation: 5.0 },
  },
  {
    id: 103,
    title: "Folding Tables (x2)",
    category: "furniture",
    resource_type: "DONATION",
    sharing_radius_m: 5000,
    image_urls: [],
    availability: "AVAILABLE",
    description: "Perfect for garage sales or community events. Free to borrow.",
    is_donation: true,
    lending_duration_days: 2,
    security_deposit_amount: null,
    location: { coordinates: [-122.43, 37.77] },
    owner: { id: 9001, name: "Alice", reputation: 4.8 },
  },
];

// Demo discovery results placed around the search origin so they always show up wherever the map is centred.
// Applies the same filters the API would (radius, category, availability, sort) so the UI behaves the same offline.
export const mockDiscovery = (q: {
  lat: number;
  lng: number;
  radius_m: number;
  category: string[];
  availability: string[];
  sort: DiscoverySort;
}): DiscoveryResponse => {
  const offsets: [number, number][] = [
    [0.0035, 0.002], // ~0.45 km
    [-0.009, 0.006], // ~1.2 km
    [0.02, -0.015], // ~2.8 km
  ];
  const items = mockResources()
    .map((r, i) => {
      const [dLat, dLng] = offsets[i % offsets.length];
      const dy = dLat * 111320;
      const dx = dLng * 111320 * Math.cos((q.lat * Math.PI) / 180);
      return {
        ...r,
        availability: i === 1 ? ("RESERVED" as const) : r.availability,
        location: { type: "Point" as const, coordinates: [q.lng + dLng, q.lat + dLat] as [number, number] },
        distance_m: Math.round(Math.hypot(dx, dy) / 50) * 50,
      };
    })
    .filter((r) => r.distance_m <= q.radius_m && r.distance_m <= r.sharing_radius_m)
    .filter((r) => !q.category.length || q.category.includes(r.category))
    .filter((r) => q.availability.includes(r.availability))
    .sort((a, b) => (q.sort === "recent" ? b.id - a.id : a.distance_m - b.distance_m));
  return { items, total: items.length, limit: 20, offset: 0, has_more: false };
};

const now = () => new Date().toISOString();
const dayIso = (offset: number) => new Date(Date.now() + offset * 864e5).toISOString().slice(0, 10);
const mockDates = (startOffset: number, endOffset: number) => ({
  requested_start: dayIso(startOffset),
  requested_end: dayIso(endOffset),
  due_date: null,
  approved_at: null,
  picked_up_at: null,
  returned_at: null,
});

// Requests for the signed-in user: one they are borrowing, one they are lending.
export const mockRequests = (userId: number, userName: string): ExchangeRequest[] => {
  const [drill, tent] = mockResources() as (Resource & { owner: NonNullable<Resource["owner"]> })[];
  return [
    {
      id: 9001,
      status: "APPROVED",
      security_deposit_amount: 500,
      deposit_paid: false,
      deposit: { amount: 500, status: "unpaid", refunded: 0, refund_due: 0, owner_share: 0, owner_paid_out: false },
      status_reason: null,
      ...mockDates(1, 4),
      created_at: now(),
      resource: drill,
      requester: { id: userId, name: userName },
    },
    {
      id: 9002,
      status: "PENDING",
      security_deposit_amount: null,
      deposit_paid: false,
      deposit: null,
      status_reason: null,
      ...mockDates(2, 5),
      created_at: now(),
      resource: { ...tent, owner: { id: userId, name: userName } },
      requester: { id: 9003, name: "Carol" },
    },
  ];
};

export const mockDisputes = (): AdminDispute[] => [
  {
    id: 9001,
    kind: "DAMAGE",
    reason: "Item returned with a cracked handle.",
    evidence_urls: [],
    status: "OPEN",
    created_at: now(),
    response_due_at: null,
    response_text: "It was already cracked when I picked it up.",
    response_evidence_urls: [],
    responded_at: now(),
    proposed_owner_percent: null,
    proposed_by_id: null,
    owner_countered: false,
    borrower_countered: false,
    escalated_at: null,
    escalated_by_id: null,
    resolved_owner_percent: null,
    resolution: null,
    resolved_at: null,
    admin_notes: null,
    raised_by: { id: 9001, name: "Alice", role: "owner" },
    request: { id: 9001, status: "DISPUTED", due_date: null, returned_at: now() },
    item_returned: true,
    resource: { id: 101, title: "DeWalt Power Drill" },
    owner: { id: 9001, name: "Alice" },
    borrower: { id: 9010, name: "Demo Borrower" },
    deposit: { amount: 500, status: "held", refunded: 0, refund_due: 0, owner_share: 0, owner_paid_out: false },
    awaiting_response: false,
    can_decide: true,
  },
];
