import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bell, CheckCheck } from "lucide-react";
import { api } from "../lib/api";
import { withMockFallback } from "../mocks/withMockFallback";
import { mockNotifications } from "../mocks/notifications";
import DemoBadge from "./DemoBadge";
import type { NotificationsResponse } from "../types";

const KEY = ["notifications"];

const ago = (iso: string) => {
  const min = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  if (min < 60 * 24) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 60 / 24)} d ago`;
};

// Bell with unread count and a dropdown list (P5-05). Polls every 30 s while signed in.
export default function NotificationBell() {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  const { data } = useQuery({
    queryKey: KEY,
    queryFn: () =>
      withMockFallback<NotificationsResponse>(
        async () => (await api.get("/notifications", { params: { limit: 20 } })).data,
        mockNotifications
      ),
    refetchInterval: 30_000,
    refetchOnWindowFocus: true,
  });
  const list = data?.data;
  const isMock = data?.isMock ?? false;
  const unread = list?.unread_count ?? 0;
  const items = (list?.items ?? []).filter((n) => !onlyUnread || !n.read_at);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Writes never pretend to succeed (SPEC 7b): on failure the list simply stays as it was.
  const markRead = useMutation({
    mutationFn: (id: number) => api.post(`/notifications/${id}/read`),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });
  const markAll = useMutation({
    mutationFn: () => api.post("/notifications/read-all"),
    onSuccess: () => qc.invalidateQueries({ queryKey: KEY }),
  });

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen((o) => !o)}
        className="text-gray-600 hover:text-emerald-600 relative"
        aria-label={`Notifications${unread ? `, ${unread} unread` : ""}`}
        aria-expanded={open}
      >
        <Bell className="w-5 h-5" />
        {unread > 0 && (
          <span className="absolute -top-1.5 -right-2 bg-red-500 text-white text-[10px] font-bold rounded-full min-w-4 h-4 px-1 flex items-center justify-center">
            {unread > 9 ? "9+" : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-3 w-[min(22rem,calc(100vw-2rem))] bg-white border border-ink/10 rounded-2xl shadow-xl z-50 overflow-hidden">
          <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-gray-100">
            <span className="font-bold text-gray-900">Notifications</span>
            <div className="flex items-center gap-3 text-xs font-semibold">
              <button onClick={() => setOnlyUnread((v) => !v)} className={onlyUnread ? "text-emerald-700" : "text-gray-500 hover:text-gray-900"}>
                Unread only
              </button>
              <button
                onClick={() => markAll.mutate()}
                disabled={unread === 0 || isMock}
                className="inline-flex items-center gap-1 text-emerald-700 disabled:text-gray-300"
              >
                <CheckCheck className="w-3.5 h-3.5" /> Mark all read
              </button>
            </div>
          </div>
          {isMock && <div className="px-4 pt-3"><DemoBadge /></div>}

          <ul className="max-h-96 overflow-y-auto divide-y divide-gray-100">
            {items.length === 0 && (
              <li className="px-4 py-8 text-center text-sm text-gray-500">{onlyUnread ? "You're all caught up." : "No notifications yet."}</li>
            )}
            {items.map((n) => (
              <li key={n.id} className={n.read_at ? "bg-white" : "bg-emerald-50/60"}>
                <button
                  className="w-full text-left px-4 py-3 hover:bg-gray-50"
                  onClick={() => {
                    if (!n.read_at && !isMock) markRead.mutate(n.id);
                  }}
                >
                  <div className="flex items-start gap-2">
                    {!n.read_at && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-emerald-500" aria-label="Unread" />}
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-gray-900">{n.title}</p>
                      <p className="text-sm text-gray-600 mt-0.5">{n.body}</p>
                      <p className="text-xs text-gray-400 mt-1">{ago(n.created_at)}</p>
                    </div>
                  </div>
                </button>
              </li>
            ))}
          </ul>
          <Link to="/profile" onClick={() => setOpen(false)} className="block text-center text-sm font-semibold text-emerald-700 hover:bg-gray-50 py-2.5 border-t border-gray-100">
            Open dashboard
          </Link>
        </div>
      )}
    </div>
  );
}
