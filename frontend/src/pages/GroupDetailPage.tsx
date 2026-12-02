import { useState } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Megaphone, Users } from "lucide-react";
import { api, apiError } from "../lib/api";
import { withMockFallback } from "../mocks/withMockFallback";
import { mockAnnouncements, mockGroups } from "../mocks/trust";
import DemoBadge from "../components/DemoBadge";
import { useAuthStore } from "../stores/authStore";
import type { AnnouncementsResponse, CommunityGroup } from "../types";

const inputCls =
  "w-full rounded-xl bg-white px-4 py-3 text-[15px] ring-1 ring-ink/15 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600";

export default function GroupDetailPage() {
  const groupId = Number(useParams().groupId);
  const user = useAuthStore((st) => st.user);
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState("");

  const group = useQuery({
    queryKey: ["group", groupId, user?.id],
    queryFn: () =>
      withMockFallback<CommunityGroup>(async () => (await api.get(`/groups/${groupId}`)).data, () => mockGroups()[0]),
    retry: false,
  });
  const g = group.data?.data;
  const feed = useQuery({
    queryKey: ["announcements", groupId],
    queryFn: () =>
      withMockFallback<AnnouncementsResponse>(async () => (await api.get(`/groups/${groupId}/announcements`)).data, mockAnnouncements),
    enabled: !!g?.is_member,
    retry: false,
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["group", groupId] });
    qc.invalidateQueries({ queryKey: ["groups"] });
    qc.invalidateQueries({ queryKey: ["announcements", groupId] });
  };
  const membership = useMutation({
    mutationFn: (action: "join" | "leave") => api.post(`/groups/${groupId}/${action}`),
    onSuccess: refresh,
    onError: (e) => setError(apiError(e, "Something went wrong")),
  });
  const post = useMutation({
    mutationFn: () => api.post(`/groups/${groupId}/announcements`, { title, body }),
    onSuccess: () => {
      setTitle("");
      setBody("");
      setError("");
      refresh();
    },
    onError: (e) => setError(apiError(e, "Could not post the announcement")),
  });

  if (group.isLoading) return <Loader2 className="mx-auto my-24 size-8 animate-spin text-emerald-600" />;
  if (group.isError || !g) {
    return (
      <div className="mx-auto my-auto max-w-md px-6 py-24 text-center">
        <h1 className="text-2xl font-extrabold">Group not found</h1>
        <Link to="/groups" className="mt-4 inline-block font-bold text-emerald-700 underline">All groups</Link>
      </div>
    );
  }

  return (
    <div className="w-full flex-1 bg-cream text-ink">
      <div className="mx-auto max-w-3xl px-5 py-10 sm:px-8">
        <Link to="/groups" className="flex items-center gap-1.5 text-sm font-semibold text-slate-600 hover:text-emerald-700">
          <ArrowLeft className="size-4" /> All groups
        </Link>
        <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-3xl font-extrabold tracking-[-0.03em]">{g.name}</h1>
            <p className="mt-1 flex items-center gap-2 text-sm font-semibold text-slate-500">
              <Users className="size-4" /> {g.member_count} member{g.member_count === 1 ? "" : "s"}
            </p>
          </div>
          <div className="flex items-center gap-3">
            {group.data?.isMock && <DemoBadge />}
            {user && !g.is_member && (
              <button onClick={() => membership.mutate("join")} disabled={membership.isPending} className="rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700">
                Join group
              </button>
            )}
            {user && g.is_member && g.my_role !== "owner" && (
              <button onClick={() => membership.mutate("leave")} disabled={membership.isPending} className="rounded-full bg-white px-5 py-2.5 text-sm font-bold ring-1 ring-ink/15">
                Leave
              </button>
            )}
            {!user && <Link to="/auth" className="rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white">Log in to join</Link>}
          </div>
        </div>
        {g.description && <p className="mt-4 text-slate-700">{g.description}</p>}
        {error && <p className="mt-3 text-sm font-semibold text-red-700">{error}</p>}

        {g.my_role === "owner" && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              post.mutate();
            }}
            className="mt-8 space-y-3 rounded-2xl bg-white p-5 ring-1 ring-ink/10"
          >
            <p className="flex items-center gap-2 font-display font-bold"><Megaphone className="size-4 text-emerald-700" /> Announce to members</p>
            <input className={inputCls} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Title" maxLength={150} required />
            <textarea className={inputCls} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Message (every member is notified)" maxLength={2000} rows={3} required />
            <button disabled={post.isPending} className="flex items-center gap-2 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white disabled:opacity-60">
              {post.isPending && <Loader2 className="size-4 animate-spin" />} Post
            </button>
          </form>
        )}

        <h2 className="mt-10 font-display text-xl font-bold">Announcements</h2>
        {!g.is_member ? (
          <p className="mt-3 rounded-2xl bg-white p-6 text-center text-slate-600 ring-1 ring-ink/10">Join the group to see its announcements.</p>
        ) : (
          <ul className="mt-4 space-y-3">
            {feed.data?.data.items.map((a) => (
              <li key={a.id} className="rounded-2xl bg-white p-5 ring-1 ring-ink/10">
                <h3 className="font-display font-bold">{a.title}</h3>
                <p className="mt-1 whitespace-pre-wrap text-[15px]">{a.body}</p>
                <p className="mt-2 text-xs text-slate-500">{a.author.name} · {new Date(a.created_at).toLocaleString()}</p>
              </li>
            ))}
            {feed.data && !feed.data.data.items.length && <li className="rounded-2xl bg-white p-6 text-center text-slate-600 ring-1 ring-ink/10">Nothing posted yet.</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
