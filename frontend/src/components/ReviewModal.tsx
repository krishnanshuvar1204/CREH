import { useState } from "react";
import { Loader2, Star, X } from "lucide-react";
import { api, apiError } from "../lib/api";

interface Props {
  requestId: number;
  reviewee: { id: number; name: string };
  resourceTitle: string;
  onClose: () => void;
  onDone: () => void;
}

// Review prompt after a completed exchange (P6-05). Writes never fall back to mock data.
export default function ReviewModal({ requestId, reviewee, resourceTitle, onClose, onDone }: Props) {
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async () => {
    if (!rating) return setError("Pick a star rating");
    if (!comment.trim()) return setError("Add a short comment");
    setBusy(true);
    setError("");
    try {
      await api.post("/reviews", { revieweeId: reviewee.id, requestId, rating, comment: comment.trim() });
      onDone();
    } catch (e) {
      setError(apiError(e, "Could not save your review"));
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-ink/50 p-4" role="dialog" aria-modal="true" aria-label="Leave a review">
      <div className="w-full max-w-md rounded-3xl bg-cream p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-display text-xl font-extrabold">Review {reviewee.name}</h2>
            <p className="mt-0.5 text-sm text-slate-600">How did "{resourceTitle}" go?</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 text-slate-500 hover:bg-white">
            <X className="size-5" />
          </button>
        </div>

        <div className="mt-5 flex gap-1" onMouseLeave={() => setHover(0)}>
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} onMouseEnter={() => setHover(n)} onClick={() => setRating(n)} aria-label={`${n} star${n > 1 ? "s" : ""}`}>
              <Star className={`size-9 transition ${n <= (hover || rating) ? "fill-amber-500 text-amber-500" : "text-slate-300"}`} />
            </button>
          ))}
        </div>

        <textarea
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          maxLength={1000}
          rows={4}
          placeholder="Was it on time, as described, friendly to deal with?"
          className="mt-4 w-full rounded-xl bg-white px-4 py-3 text-[15px] ring-1 ring-ink/15 focus:outline-none focus:ring-2 focus:ring-emerald-600"
        />
        {error && <p className="mt-2 text-sm font-semibold text-red-700">{error}</p>}

        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-full bg-white px-5 py-2.5 text-sm font-bold ring-1 ring-ink/15">
            Later
          </button>
          <button
            onClick={submit}
            disabled={busy}
            className="flex items-center gap-2 rounded-full bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {busy && <Loader2 className="size-4 animate-spin" />} Submit review
          </button>
        </div>
      </div>
    </div>
  );
}
