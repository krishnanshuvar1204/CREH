const PASSTHROUGH_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const DEFAULT_MAX_DIMENSION = 1600;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const SMALL_FILE_BYTES = 1_500_000;

export const readFileAsDataUrl = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error("Couldn't read the selected file."));
    reader.readAsDataURL(file);
  });

const loadImage = (file: File) =>
  new Promise<{ img: HTMLImageElement; cleanup: () => void }>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => resolve({ img, cleanup: () => URL.revokeObjectURL(url) });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Couldn't decode this image. Try a PNG, JPEG, or WebP file."));
    };
    img.src = url;
  });

const dataUrlBytes = (dataUrl: string) => {
  const comma = dataUrl.indexOf(",");
  if (comma === -1) return dataUrl.length;
  const b64 = dataUrl.slice(comma + 1);
  return Math.floor((b64.length * 3) / 4);
};

/**
 * Normalizes and compresses an image file into a base64 data URL ready for upload.
 * Keeps animated GIFs and small standard images intact; resizes/compresses large or
 * non-standard formats (e.g. AVIF, BMP, high-res camera photos) on an offscreen canvas.
 */
export async function fileToUploadDataUrl(
  file: File,
  opts: { maxDimension?: number; maxBytes?: number } = {}
): Promise<string> {
  const maxDimension = opts.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const mime = file.type.toLowerCase();

  if (!mime.startsWith("image/") && !/\.(png|jpe?g|webp|gif|avif|bmp)$/i.test(file.name)) {
    throw new Error("Please choose an image file (PNG, JPEG, WebP, or GIF).");
  }

  if (mime === "image/gif") {
    if (file.size > maxBytes) {
      throw new Error(`GIF is too large (max ${Math.round(maxBytes / (1024 * 1024))} MB).`);
    }
    return readFileAsDataUrl(file);
  }

  const { img, cleanup } = await loadImage(file);
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) throw new Error("Couldn't read image dimensions.");

    const scale = Math.min(1, maxDimension / Math.max(w, h));
    if (scale === 1 && file.size <= SMALL_FILE_BYTES && PASSTHROUGH_TYPES.has(mime)) {
      return await readFileAsDataUrl(file);
    }

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale));
    canvas.height = Math.max(1, Math.round(h * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return await readFileAsDataUrl(file);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    // Prefer WebP (preserves transparency and compresses well); fall back to JPEG if unsupported.
    const probe = canvas.toDataURL("image/webp", 0.85);
    const outType = probe.startsWith("data:image/webp") ? "image/webp" : "image/jpeg";
    if (outType === "image/webp" && dataUrlBytes(probe) <= maxBytes) return probe;

    for (const q of [0.85, 0.72, 0.55, 0.4]) {
      const candidate = canvas.toDataURL(outType, q);
      if (dataUrlBytes(candidate) <= maxBytes) return candidate;
    }

    throw new Error(`Image is still too large after compression (max ${Math.round(maxBytes / (1024 * 1024))} MB).`);
  } finally {
    cleanup();
  }
}
