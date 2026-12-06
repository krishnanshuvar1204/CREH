import { useRef, useState } from "react";
import { AlertTriangle, ImagePlus, Loader2, X } from "lucide-react";
import { api, apiError } from "../lib/api";
import { fileToUploadDataUrl } from "../lib/imageUpload";
import type { DisputeKind } from "../types";

const MAX_PHOTOS = 3;

export const kindLabel: Record<DisputeKind, string> = {
  NON_RETURN: "Item not returned",
  DAMAGE: "Damaged or incomplete on return",
  NOT_AS_DESCRIBED: "Item not as described",
  OTHER: "Something else",
};

interface Photo {
  file: File;
  preview: string;
}

// Photo picker shared by the "open a case" and "respond" forms. Photos are compressed in the browser.
export function usePhotos() {
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [error, setError] = useState("");
  const add = (files: File[]) => {
    const room = MAX_PHOTOS - photos.length;
    setPhotos((cur) => [...cur, ...files.slice(0, Math.max(room, 0)).map((file) => ({ file, preview: URL.createObjectURL(file) }))]);
    setError(files.length > room ? `You can attach up to ${MAX_PHOTOS} photos.` : "");
  };
  const remove = (p: Photo) => {
    URL.revokeObjectURL(p.preview);
    setPhotos((cur) => cur.filter((x) => x !== p));
  };
  const encode = () => Promise.all(photos.map((p) => fileToUploadDataUrl(p.file)));
  return { photos, error, add, remove, encode, full: photos.length >= MAX_PHOTOS };
}

export function PhotoPicker({ state, required, label }: { state: ReturnType<typeof usePhotos>; required?: boolean; label?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div>
      <span className="mb-1.5 block text-sm font-semibold">
        {label ?? "Photos or screenshots"}{" "}
        <span className="font-normal text-slate-500">({required ? "required" : "optional"}, up to {MAX_PHOTOS})</span>
      </span>
      <div className="flex flex-wrap gap-2">
        {state.photos.map((p) => (
          <div key={p.preview} className="relative size-20 overflow-hidden rounded-xl bg-emerald-100">
            <img src={p.preview} alt="" className="size-full object-cover" />
            <button
              type="button"
              aria-label="Remove photo"
              onClick={() => state.remove(p)}
              className="absolute right-1 top-1 grid size-5 place-items-center rounded-full bg-ink/70 text-white hover:bg-ink"
            >
              <X className="size-3" />
            </button>
          </div>
        ))}
        {!state.full && (
          <button
            type="button"
            onClick={() => ref.current?.click()}
            className="grid size-20 place-items-center rounded-xl border border-dashed border-ink/25 bg-white text-slate-500 transition hover:border-emerald-600 hover:text-emerald-700"
          >
            <span className="flex flex-col items-center gap-1 text-xs font-semibold">
              <ImagePlus className="size-5" /> Add
            </span>
          </button>
        )}
      </div>
      <input
        ref={ref}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        onChange={(e) => {
          state.add(Array.from(e.target.files ?? []));
          e.target.value = "";
        }}
      />
      {state.error && <p className="mt-1.5 text-xs font-semibold text-red-700">{state.error}</p>}
    </div>
  );
}

interface Props {
  requestId: number;
  title: string;
  role: "owner" | "borrower";
  overdue?: boolean; // owner of an overdue loan: this is a non-return claim
  onClose: () => void;
  onDone: (message: string) => void;
}

const inputCls =
  "w-full rounded-xl bg-white px-4 py-3 text-[15px] ring-1 ring-ink/15 transition placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600";

// Opens a case. Either side can: the owner after a return (or once a loan is overdue), the borrower while holding the item.
export default function DisputeModal({ requestId, title, role, overdue, onClose, onDone }: Props) {
  const kinds: DisputeKind[] = role === "owner" ? ["DAMAGE", "OTHER"] : ["NOT_AS_DESCRIBED", "OTHER"];
  const [kind, setKind] = useState<DisputeKind>(kinds[0]);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const photos = usePhotos();

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const evidenceBase64 = await photos.encode();
      await api.post(`/requests/${requestId}/disputes`, {
        ...(overdue ? {} : { kind }),
        reason: reason.trim(),
        evidenceBase64,
      });
      onDone("Case opened. The other person has been asked to respond; you can also propose how the deposit is split.");
    } catch (err) {
      setError(err instanceof Error && !("response" in err) ? err.message : apiError(err, "We couldn’t open the case. Please try again."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-ink/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Open a case"
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="rise max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-3xl bg-cream p-7 shadow-[0_40px_80px_-20px_rgba(11,42,34,0.6)]"
      >
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight">{overdue ? "Claim a non-return" : "Open a case"}</h2>
          <p className="mt-1 text-sm text-slate-600">
            About “{title}”. The deposit stays held while this is open. The other person can respond and you can agree a split between you; if you can’t, an admin decides.
          </p>
        </div>

        {!overdue && (
          <div>
            <label htmlFor="kind" className="mb-1.5 block text-sm font-semibold">What went wrong?</label>
            <select id="kind" value={kind} onChange={(e) => setKind(e.target.value as DisputeKind)} className={inputCls}>
              {kinds.map((k) => (
                <option key={k} value={k}>{kindLabel[k]}</option>
              ))}
            </select>
          </div>
        )}

        <div>
          <label htmlFor="reason" className="mb-1.5 block text-sm font-semibold">Describe what happened</label>
          <textarea
            id="reason"
            required
            minLength={10}
            maxLength={2000}
            rows={4}
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={overdue ? "When it was due, how you tried to reach them…" : "e.g. The drill bit case is missing and the handle is cracked"}
            className={inputCls}
          />
        </div>

        <PhotoPicker state={photos} />

        {error && (
          <p role="alert" className="flex items-start gap-2 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800">
            <AlertTriangle className="mt-0.5 size-4 shrink-0" /> {error}
          </p>
        )}

        <div className="flex justify-end gap-3">
          <button type="button" onClick={onClose} className="rounded-full bg-white px-4 py-2.5 text-sm font-bold ring-1 ring-ink/15 transition hover:ring-emerald-600">
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy || reason.trim().length < 10}
            className="flex items-center gap-2 rounded-full bg-red-600 px-5 py-2.5 text-sm font-bold text-white transition hover:bg-red-700 disabled:opacity-50"
          >
            {busy && <Loader2 className="size-4 animate-spin" />} Open case
          </button>
        </div>
      </form>
    </div>
  );
}
