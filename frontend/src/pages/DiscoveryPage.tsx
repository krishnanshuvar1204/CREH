import { depositOf, inr } from "../lib/money";
import { useState, useEffect, useMemo, useRef } from "react";
import { Link } from "react-router-dom";
import ReportModal from "../components/ReportModal";
import Map, { Marker, NavigationControl } from "react-map-gl/mapbox";
import "mapbox-gl/dist/mapbox-gl.css";
import {
  Package,
  Search,
  Star,
  Flag,
  MapPin,
  X,
  Wrench,
  Tent,
  Bike,
  ChefHat,
  Camera,
  Sprout,
  Gift,
  Clock,
  ShieldCheck,
  Check,
  List,
  Map as MapIcon,
  SearchX,
  Loader2,
  LocateFixed,
  RefreshCw,
} from "lucide-react";
import { useInfiniteQuery, useQuery, type InfiniteData } from "@tanstack/react-query";
import { api, apiError } from "../lib/api";
import { withMockFallback, type WithMock } from "../mocks/withMockFallback";
import { mockDiscovery } from "../mocks/fixtures";
import DemoBadge from "../components/DemoBadge";
import { useAuthStore } from "../stores/authStore";

import {
  CATEGORIES,
  DISCOVERY_AVAILABILITY,
  RADII_M,
  categoryLabel,
  formatDistanceM,
  imageSrc,
  radiusLabel,
} from "../lib/resourceMeta";
import type { DiscoveryResponse, DiscoverySort, UserProfile } from "../types";

const MAPBOX_TOKEN = import.meta.env.VITE_MAPBOX_TOKEN;

const categoryIcons: Record<string, any> = {
  tools: Wrench,
  outdoors: Tent,
  camping: Tent,
  sports: Bike,
  bikes: Bike,
  kitchen: ChefHat,
  photo: Camera,
  garden: Sprout,
};

const iconFor = (category?: string) => {
  const key = Object.keys(categoryIcons).find((k) => category?.toLowerCase().includes(k));
  return key ? categoryIcons[key] : Package;
};

// Rough distance used only to decide whether the map has moved far enough from the search origin to offer "Search here".
function distanceM(lat1: number, lng1: number, lat2: number, lng2: number) {
  const rad = (d: number) => (d * Math.PI) / 180;
  const a =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(a));
}

const DEFAULT_ORIGIN = { lat: 37.8, lng: -122.4 };
const PAGE_SIZE = 20;

type RequestStatus = "idle" | "sending" | "sent" | "error";

export default function DiscoveryPage() {
  const [viewState, setViewState] = useState({
    longitude: -122.4,
    latitude: 37.8,
    zoom: 12,
  });

  const user = useAuthStore((st) => st.user);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  // Where the search is anchored. Defaults to the saved home location, then the device position, then a fallback.
  const [origin, setOrigin] = useState(DEFAULT_ORIGIN);
  const userMovedOrigin = useRef(false);
  const [radiusM, setRadiusM] = useState<number>(5000);
  const [categoryFilter, setCategoryFilter] = useState<string[]>([]);
  const [availability, setAvailability] = useState<string[]>(["AVAILABLE"]);
  const [sort, setSort] = useState<DiscoverySort>("distance");
  const [selectedResource, setSelectedResource] = useState<any>(null);
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);
  const [reportingResource, setReportingResource] = useState(false);
  const [hoveredId, setHoveredId] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [freeOnly, setFreeOnly] = useState(false);
  const [mobileView, setMobileView] = useState<"list" | "map">("list");
  const [requestStatus, setRequestStatus] = useState<RequestStatus>("idle");
  const [requestMessage, setRequestMessage] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const recenter = (lat: number, lng: number, zoom = 13) => {
    setOrigin({ lat, lng });
    setViewState((prev) => ({ ...prev, latitude: lat, longitude: lng, zoom }));
  };

  // Saved home location (P3-04) is the preferred default centre for signed-in users.
  const { data: profile } = useQuery({
    queryKey: ["me"],
    enabled: !!user,
    retry: false,
    queryFn: async () => (await api.get<UserProfile>("/users/me")).data,
  });
  const home = profile?.home_location ?? null;

  useEffect(() => {
    if (home && !userMovedOrigin.current) recenter(home.lat, home.lng);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [home?.lat, home?.lng]);

  // Device position: shows the "you are here" dot, and centres the search when there is no saved home.
  useEffect(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition((pos) => {
      const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      setUserLocation(here);
      if (!home && !userMovedOrigin.current) recenter(here.lat, here.lng);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Close the detail panel with Escape
  useEffect(() => {
    if (!selectedResource) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && closeDetail();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedResource]);

  const originKey = { lat: +origin.lat.toFixed(5), lng: +origin.lng.toFixed(5) };
  const filtersActive = categoryFilter.length > 0 || availability.join() !== "AVAILABLE" || sort !== "distance";

  const { data, isLoading, isFetching, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery<WithMock<DiscoveryResponse>, Error, InfiniteData<WithMock<DiscoveryResponse>, number>, unknown[], number>({
    queryKey: ["discovery", originKey, radiusM, categoryFilter, availability, sort],
    initialPageParam: 0,
    getNextPageParam: (last) => (last.data.has_more ? last.data.offset + last.data.items.length : undefined),
    queryFn: ({ pageParam }) =>
      withMockFallback<DiscoveryResponse>(
        async () =>
          (
            await api.get<DiscoveryResponse>("/discovery/nearby", {
              params: {
                ...originKey,
                radius_m: radiusM,
                category: categoryFilter.length ? categoryFilter.join(",") : undefined,
                availability: availability.join(","),
                sort,
                limit: PAGE_SIZE,
                offset: pageParam,
              },
            })
          ).data,
        () => mockDiscovery({ ...originKey, radius_m: radiusM, category: categoryFilter, availability, sort }),
        { fallbackOnEmpty: !filtersActive }
      ),
  });
  const resources = useMemo(() => data?.pages.flatMap((p) => p.data.items) ?? [], [data]);
  const total = data?.pages[0]?.data.total ?? 0;
  const isMock = data?.pages[0]?.isMock ?? false;

  const categories = CATEGORIES;
  const toggle = (list: string[], value: string) => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  const movedFromOrigin = distanceM(origin.lat, origin.lng, viewState.latitude, viewState.longitude) > 300;

  // Text search and "free only" refine the loaded page client-side; everything else is server-driven.
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return resources.filter((r) => {
      if (freeOnly && !r.is_donation) return false;
      if (q && !`${r.title} ${r.description} ${categoryLabel(r.category)}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [resources, query, freeOnly]);

  function openDetail(resource: any) {
    setSelectedResource(resource);
    setActivePhotoIdx(0);
    setRequestStatus("idle");
    setRequestMessage("");
    const today = new Date().toISOString().slice(0, 10);
    setStartDate(today);
    setEndDate(today);
  }

  function closeDetail() {
    setSelectedResource(null);
  }

  async function sendRequest() {
    if (!user) {
      setRequestStatus("error");
      setRequestMessage("Please log in to send a request.");
      return;
    }
    const donation = !!selectedResource.is_donation;
    if (!donation && (!startDate || !endDate || endDate < startDate)) {
      setRequestStatus("error");
      setRequestMessage("Choose a start date and an end date on or after it.");
      return;
    }
    setRequestStatus("sending");
    try {
      await api.post("/requests", {
        resourceId: selectedResource.id,
        ...(donation ? {} : { requested_start: startDate, requested_end: endDate }),
      });
      setRequestStatus("sent");
      setRequestMessage("Request sent. The owner will approve or decline it; track it on your dashboard.");
    } catch (e: any) {
      setRequestStatus("error");
      setRequestMessage(apiError(e, "We couldn’t send your request. Please try again."));
    }
  }

  return (
    <div className="relative flex h-[calc(100dvh-4rem-1px)] flex-1 flex-col bg-cream text-ink lg:flex-row">
      {/* Sidebar */}
      <aside
        className={`z-10 min-h-0 w-full flex-1 flex-col border-ink/10 bg-cream lg:flex lg:w-[26rem] lg:flex-none lg:border-r xl:w-[28rem] ${
          mobileView === "list" ? "flex" : "hidden"
        }`}
      >
        <div className="space-y-4 border-b border-ink/10 p-5">
          <div>
            <div className="flex items-center justify-between gap-3">
              <h1 className="text-3xl font-extrabold tracking-[-0.03em]">Discover nearby</h1>
              {isMock && <DemoBadge />}
            </div>
            <p className="mt-1 text-sm text-slate-600" aria-live="polite">
              {isLoading
                ? "Looking around…"
                : `${total} ${total === 1 ? "item" : "items"} within ${radiusLabel(radiusM)}${
                    visible.length !== resources.length ? ` · ${visible.length} match your search` : ""
                  }`}
            </p>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-emerald-700" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="What do you need?"
              aria-label="Search items"
              className="w-full rounded-full bg-white py-3.5 pl-12 pr-4 text-[15px] ring-1 ring-ink/10 transition placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none]" role="group" aria-label="Categories">
            <button
              onClick={() => setCategoryFilter([])}
              aria-pressed={categoryFilter.length === 0}
              className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition ${
                categoryFilter.length === 0 ? "bg-ink text-white" : "bg-white ring-1 ring-ink/10 hover:ring-emerald-600"
              }`}
            >
              All
            </button>
            {categories.map((c) => {
              const on = categoryFilter.includes(c.value);
              return (
                <button
                  key={c.value}
                  onClick={() => setCategoryFilter((list) => toggle(list, c.value))}
                  aria-pressed={on}
                  className={`shrink-0 rounded-full px-4 py-2 text-sm font-semibold transition ${
                    on ? "bg-ink text-white" : "bg-white ring-1 ring-ink/10 hover:ring-emerald-600"
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>

          <div className="rounded-2xl bg-white p-4 ring-1 ring-ink/10">
            <div className="mb-3 flex items-center gap-1.5 text-sm font-semibold">
              <LocateFixed className="size-4 text-emerald-600" /> Search radius
            </div>
            <div className="grid grid-cols-4 gap-2" role="group" aria-label="Search radius">
              {RADII_M.map((m) => (
                <button
                  key={m}
                  onClick={() => setRadiusM(m)}
                  aria-pressed={radiusM === m}
                  className={`rounded-full py-2 text-sm font-bold tabular-nums transition ${
                    radiusM === m ? "bg-emerald-600 text-white" : "bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
                  }`}
                >
                  {radiusLabel(m)}
                </button>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-ink/5 pt-3" role="group" aria-label="Availability">
              <span className="mr-1 text-sm font-semibold">Show</span>
              {DISCOVERY_AVAILABILITY.map((a) => {
                const on = availability.includes(a.value);
                return (
                  <button
                    key={a.value}
                    onClick={() =>
                      setAvailability((list) => {
                        const next = toggle(list, a.value);
                        return next.length ? next : list; // at least one status stays selected
                      })
                    }
                    aria-pressed={on}
                    className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${
                      on ? "bg-ink text-white" : "bg-white ring-1 ring-ink/10 hover:ring-emerald-600"
                    }`}
                  >
                    {a.label}
                  </button>
                );
              })}
            </div>

            <div className="mt-3 flex items-center justify-between gap-3 border-t border-ink/5 pt-3">
              <label htmlFor="sort" className="text-sm font-semibold">Sort by</label>
              <select
                id="sort"
                value={sort}
                onChange={(e) => setSort(e.target.value as DiscoverySort)}
                className="rounded-full bg-white px-3 py-1.5 text-sm font-semibold ring-1 ring-ink/10 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                <option value="distance">Nearest first</option>
                <option value="recent">Newest first</option>
              </select>
            </div>
            <label className="mt-3 flex cursor-pointer items-center justify-between border-t border-ink/5 pt-3 text-sm font-semibold">
              <span className="flex items-center gap-1.5"><Gift className="size-4 text-emerald-600" /> Free items only</span>
              <input
                type="checkbox"
                checked={freeOnly}
                onChange={(e) => setFreeOnly(e.target.checked)}
                className="size-4 accent-emerald-600"
              />
            </label>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-5">
          {isLoading ? (
            [0, 1, 2].map((i) => (
              <div key={i} className="flex animate-pulse gap-4 rounded-2xl bg-white p-4 ring-1 ring-ink/5">
                <div className="size-16 rounded-xl bg-emerald-100" />
                <div className="flex-1 space-y-2.5 pt-1">
                  <div className="h-4 w-2/3 rounded bg-slate-200" />
                  <div className="h-3 w-full rounded bg-slate-100" />
                  <div className="h-3 w-1/2 rounded bg-slate-100" />
                </div>
              </div>
            ))
          ) : visible.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-ink/20 px-6 py-12 text-center">
              <SearchX className="mx-auto size-9 text-emerald-700" />
              <p className="mt-4 font-display text-lg font-bold">Nothing matches yet</p>
              <p className="mt-1 text-sm text-slate-600">Try a wider radius or clear your filters.</p>
              <button
                onClick={() => {
                  setQuery("");
                  setCategoryFilter([]);
                  setAvailability(["AVAILABLE"]);
                  setSort("distance");
                  setFreeOnly(false);
                  setRadiusM(5000);
                }}
                className="mt-5 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-700"
              >
                Reset filters
              </button>
            </div>
          ) : (
            visible.map((resource: any) => {
              const Icon = iconFor(resource.category);
              const active = hoveredId === resource.id;
              return (
                <button
                  key={resource.id}
                  onClick={() => openDetail(resource)}
                  onMouseEnter={() => setHoveredId(resource.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  onFocus={() => setHoveredId(resource.id)}
                  onBlur={() => setHoveredId(null)}
                  className={`group flex w-full gap-4 rounded-2xl bg-white p-4 text-left ring-1 transition duration-300 hover:-translate-y-0.5 hover:shadow-[0_16px_32px_-18px_rgba(11,42,34,0.35)] ${
                    active ? "ring-2 ring-emerald-600" : "ring-ink/10"
                  }`}
                >
                  <span className="relative grid size-16 shrink-0 place-items-center overflow-hidden rounded-xl bg-emerald-100 text-emerald-700">
                    {resource.image_urls?.[0] ? (
                      <img src={imageSrc(resource.image_urls[0])} alt={resource.title} className="absolute inset-0 size-full object-cover" />
                    ) : (
                      <Icon className="size-7" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-start justify-between gap-2">
                      <span className="font-display text-lg font-bold leading-tight">{resource.title}</span>
                      {resource.distance_m != null && (
                        <span className="shrink-0 pt-0.5 text-xs font-semibold tabular-nums text-slate-500">{formatDistanceM(resource.distance_m)}</span>
                      )}
                    </span>
                    <span className="mt-1 line-clamp-2 block text-sm leading-snug text-slate-600">{resource.description}</span>
                    <span className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs font-semibold">
                      <span
                        className={`flex items-center gap-1 rounded-full px-2.5 py-1 ${
                          resource.is_donation ? "bg-amber-100 text-amber-900" : "bg-emerald-50 text-emerald-800"
                        }`}
                      >
                        {resource.is_donation ? <Gift className="size-3.5" /> : <Clock className="size-3.5" />}
                        {resource.is_donation ? "Free" : `${resource.lending_duration_days} days`}
                      </span>
                      {depositOf(resource.security_deposit_amount) > 0 && (
                        <span className="flex items-center gap-1 rounded-full bg-ink/5 px-2.5 py-1 text-ink/80" title="Refundable deposit, set by the owner">
                          <ShieldCheck className="size-3.5" /> {inr(resource.security_deposit_amount)} deposit
                        </span>
                      )}
                      <span className="text-slate-500">{categoryLabel(resource.category)}</span>
                      {resource.owner && (
                        <span className="ml-auto flex items-center gap-1 text-amber-700">
                          <Star className="size-3.5 fill-current" /> {resource.owner.reputation}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              );
            })
          )}
          {hasNextPage && !isLoading && (
            <button
              onClick={() => fetchNextPage()}
              disabled={isFetchingNextPage}
              className="mx-auto flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-bold ring-1 ring-ink/10 transition hover:ring-emerald-600 disabled:opacity-60"
            >
              {isFetchingNextPage && <Loader2 className="size-4 animate-spin" />}
              Load more
            </button>
          )}
        </div>
      </aside>

      {/* Map */}
      <div className={`relative min-h-0 flex-1 ${mobileView === "map" ? "block" : "hidden"} lg:block`}>
        <Map
          {...viewState}
          onMove={(evt) => setViewState(evt.viewState)}
          mapStyle="mapbox://styles/mapbox/light-v11"
          mapboxAccessToken={MAPBOX_TOKEN}
        >
          <NavigationControl position="top-right" />

          <Marker longitude={origin.lng} latitude={origin.lat}>
            <span title="Search centre" className="block size-3 rounded-full bg-ink ring-4 ring-white/70" />
          </Marker>

          {userLocation && (
            <Marker longitude={userLocation.lng} latitude={userLocation.lat}>
              <span className="relative grid size-5 place-items-center">
                <span className="ping-soft absolute inset-0 rounded-full bg-sky-500" />
                <span className="relative size-4 rounded-full border-2 border-white bg-sky-500 shadow-lg" />
              </span>
            </Marker>
          )}

          {visible.map((res: any) => {
            if (!res.location || !res.location.coordinates) return null;
            const [lng, lat] = res.location.coordinates;
            const Icon = iconFor(res.category);
            const active = hoveredId === res.id || selectedResource?.id === res.id;
            return (
              <Marker key={res.id} longitude={lng} latitude={lat} style={{ zIndex: active ? 10 : 1 }}>
                <button
                  onClick={() => openDetail(res)}
                  onMouseEnter={() => setHoveredId(res.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  aria-label={`View ${res.title}`}
                  className={`flex items-center gap-1.5 rounded-full border-2 border-white py-1.5 pl-2 pr-3 text-xs font-bold shadow-[0_8px_18px_-6px_rgba(11,42,34,0.5)] transition duration-300 ${
                    active ? "scale-110 bg-ink text-white" : "bg-emerald-600 text-white hover:scale-105"
                  }`}
                >
                  <Icon className="size-4" />
                  <span className="max-w-28 truncate">{res.is_donation ? "Free" : res.title}</span>
                </button>
              </Marker>
            );
          })}
        </Map>
        {movedFromOrigin && (
          <button
            onClick={() => {
              userMovedOrigin.current = true;
              setOrigin({ lat: viewState.latitude, lng: viewState.longitude });
            }}
            className="absolute left-1/2 top-4 z-10 flex -translate-x-1/2 items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-sm font-bold text-white shadow-[0_14px_30px_-10px_rgba(11,42,34,0.6)]"
          >
            <RefreshCw className={`size-4 ${isFetching ? "animate-spin" : ""}`} /> Search this area
          </button>
        )}
      </div>

      {/* Mobile list/map toggle */}
      <div className="absolute bottom-5 left-1/2 z-20 -translate-x-1/2 lg:hidden">
        <button
          onClick={() => setMobileView(mobileView === "list" ? "map" : "list")}
          className="flex items-center gap-2 rounded-full bg-ink px-5 py-3 text-sm font-bold text-white shadow-[0_14px_30px_-10px_rgba(11,42,34,0.6)]"
        >
          {mobileView === "list" ? <MapIcon className="size-4" /> : <List className="size-4" />}
          {mobileView === "list" ? "Show map" : "Show list"}
        </button>
      </div>

      {/* Detail dialog */}
      {selectedResource && (
        <div
          className="absolute inset-0 z-50 flex items-end justify-center bg-ink/50 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={closeDetail}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={selectedResource.title}
            onClick={(e) => e.stopPropagation()}
            className="rise flex max-h-full w-full max-w-lg flex-col overflow-hidden rounded-t-[2rem] bg-cream shadow-[0_40px_80px_-20px_rgba(11,42,34,0.6)] sm:rounded-[2rem]"
          >
            <div className="relative flex h-44 shrink-0 items-end overflow-hidden bg-emerald-600 p-6 sm:h-52">
              {selectedResource.image_urls?.[0] ? (
                <>
                  <img
                    src={imageSrc(selectedResource.image_urls[activePhotoIdx] ?? selectedResource.image_urls[0])}
                    alt={selectedResource.title}
                    className="absolute inset-0 size-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-ink/85 to-transparent" />
                </>
              ) : (
                <>
                  <div
                    className="absolute inset-0 opacity-30"
                    style={{
                      backgroundImage:
                        "linear-gradient(rgba(255,255,255,.25) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.25) 1px, transparent 1px)",
                      backgroundSize: "36px 36px",
                    }}
                  />
                  {(() => {
                    const Icon = iconFor(selectedResource.category);
                    return <Icon className="absolute right-8 top-8 size-20 text-white/25" />;
                  })()}
                </>
              )}
              <button
                onClick={closeDetail}
                aria-label="Close"
                className="absolute right-4 top-4 z-10 grid size-10 place-items-center rounded-full bg-ink/40 text-white backdrop-blur transition hover:bg-ink/70"
              >
                <X className="size-5" />
              </button>
              <div className="relative z-10">
                <span className="rounded-full bg-white/90 px-3 py-1 text-xs font-bold text-emerald-900">{categoryLabel(selectedResource.category)}</span>
                <h2 className="mt-2 text-3xl font-extrabold leading-tight tracking-tight text-white">{selectedResource.title}</h2>
              </div>
            </div>

            <div className="space-y-5 overflow-y-auto p-6 sm:p-7">
              {selectedResource.image_urls?.length > 1 && (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {selectedResource.image_urls.map((url: string, idx: number) => (
                    <button
                      key={url}
                      type="button"
                      onClick={() => setActivePhotoIdx(idx)}
                      className={`relative size-16 shrink-0 overflow-hidden rounded-xl bg-emerald-100 ring-2 transition ${
                        idx === activePhotoIdx ? "ring-emerald-600" : "ring-transparent opacity-75 hover:opacity-100"
                      }`}
                    >
                      <img src={imageSrc(url)} alt={`${selectedResource.title} ${idx + 1}`} className="size-full object-cover" />
                    </button>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-2xl bg-white p-4 ring-1 ring-ink/10">
                  <p className="text-xs font-semibold text-slate-500">Shared by</p>
                  <p className="mt-1 font-bold">
                    {selectedResource.owner ? (
                      <Link to={`/users/${selectedResource.owner.id}`} className="underline-offset-2 hover:text-emerald-700 hover:underline">
                        {selectedResource.owner.name}
                      </Link>
                    ) : (
                      "Community member"
                    )}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1 text-sm font-semibold text-amber-700">
                    <Star className="size-3.5 fill-current" /> {selectedResource.owner?.reputation ?? "–"}
                  </p>
                </div>
                <div className="rounded-2xl bg-white p-4 ring-1 ring-ink/10">
                  <p className="text-xs font-semibold text-slate-500">Terms</p>
                  <p className="mt-1 font-bold">
                    {selectedResource.is_donation ? "Free to keep" : `${selectedResource.lending_duration_days} days`}
                  </p>
                  {selectedResource.distance_m != null && (
                    <p className="mt-0.5 flex items-center gap-1 text-sm font-semibold text-emerald-700">
                      <MapPin className="size-3.5" /> about {formatDistanceM(selectedResource.distance_m)} away
                    </p>
                  )}
                </div>
              </div>

              <p className="leading-relaxed text-slate-700">{selectedResource.description}</p>

              {user && selectedResource.owner?.id !== user.id && selectedResource.id > 0 && (
                <button onClick={() => setReportingResource(true)} className="flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-red-700">
                  <Flag className="size-4" /> Report this listing
                </button>
              )}

              <p className="flex items-start gap-2 text-sm text-slate-600">
                <MapPin className="mt-0.5 size-4 shrink-0 text-emerald-700" />
                The pin shows an approximate area. The exact pickup spot is shared once the owner approves your request.
              </p>

              {!selectedResource.is_donation && (
                <fieldset className="space-y-3 rounded-2xl bg-white p-4 ring-1 ring-ink/10">
                  <legend className="px-1 text-xs font-semibold text-slate-500">When do you need it?</legend>
                  <div className="grid grid-cols-2 gap-3">
                    <label className="text-sm font-semibold">
                      From
                      <input
                        type="date"
                        value={startDate}
                        min={new Date().toISOString().slice(0, 10)}
                        onChange={(e) => {
                          setStartDate(e.target.value);
                          if (endDate < e.target.value) setEndDate(e.target.value);
                        }}
                        className="mt-1 w-full rounded-xl bg-white px-3 py-2.5 ring-1 ring-ink/15 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </label>
                    <label className="text-sm font-semibold">
                      Until
                      <input
                        type="date"
                        value={endDate}
                        min={startDate}
                        onChange={(e) => setEndDate(e.target.value)}
                        className="mt-1 w-full rounded-xl bg-white px-3 py-2.5 ring-1 ring-ink/15 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                      />
                    </label>
                  </div>
                  {selectedResource.lending_duration_days ? (
                    <p className="text-xs text-slate-500">This owner lends for up to {selectedResource.lending_duration_days} days.</p>
                  ) : null}
                  {depositOf(selectedResource.security_deposit_amount) > 0 ? (
                    <div className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-950 ring-1 ring-emerald-600/20">
                      <p className="flex items-center gap-2 font-bold">
                        <ShieldCheck className="size-4 shrink-0 text-emerald-700" />
                        Refundable deposit: {inr(selectedResource.security_deposit_amount)}
                      </p>
                      <p className="mt-1 text-xs text-emerald-900/80">
                        Set by the owner. You pay it online only after they approve your request, and it goes back to you in full when the item is returned in good shape.
                      </p>
                    </div>
                  ) : (
                    <p className="text-xs text-slate-500">No deposit is required for this item.</p>
                  )}
                </fieldset>
              )}

              {requestMessage && (
                <p
                  role="status"
                  className={`flex items-start gap-2 rounded-xl px-4 py-3 text-sm font-semibold ${
                    requestStatus === "sent" ? "bg-emerald-100 text-emerald-900" : "bg-red-50 text-red-800"
                  }`}
                >
                  {requestStatus === "sent" && <Check className="mt-0.5 size-4 shrink-0" />}
                  <span>
                    {requestMessage}{" "}
                    {requestStatus === "error" && !user && (
                      <Link to="/auth" className="underline underline-offset-2">Log in</Link>
                    )}
                    {requestStatus === "sent" && (
                      <Link to="/profile" className="underline underline-offset-2">Open dashboard</Link>
                    )}
                  </span>
                </p>
              )}

              <button
                onClick={sendRequest}
                disabled={requestStatus === "sending" || requestStatus === "sent"}
                className="flex w-full items-center justify-center gap-2 rounded-full bg-emerald-600 py-4 font-bold text-white shadow-[0_14px_28px_-12px_rgba(5,150,105,0.8)] transition duration-300 hover:-translate-y-0.5 hover:bg-emerald-700 disabled:translate-y-0 disabled:opacity-60 disabled:shadow-none"
              >
                {requestStatus === "sending" && <Loader2 className="size-5 animate-spin" />}
                {requestStatus === "sent" ? "Request sent" : requestStatus === "sending" ? "Sending…" : "Request this item"}
              </button>
            </div>
          </div>
        </div>
      )}
      {reportingResource && selectedResource && (
        <ReportModal targetType="resource" targetId={selectedResource.id} targetLabel={`"${selectedResource.title}"`} onClose={() => setReportingResource(false)} />
      )}
    </div>
  );
}
