/**
 * The site's API runs behind Vercel, which turns away any request body over 4.5 MB before it reaches Eregion
 * (413 FUNCTION_PAYLOAD_TOO_LARGE). Art over SEND_LIMIT is re-encoded in the browser as WebP at quality 90 and
 * full size, the format the site's imported art uses, and made smaller only when that is still too big.
 */

/** Under Vercel's 4.5 MB, with room for the form fields that travel with the file. */
export const SEND_LIMIT = 4 * 1024 * 1024;

/** The encodings to try, best first: full size at quality 90, then lower quality, then smaller. */
export const SHRINK_STEPS: ReadonlyArray<{ scale: number; quality: number }> = [
  { scale: 1, quality: 0.9 },
  { scale: 1, quality: 0.82 },
  { scale: 0.85, quality: 0.82 },
  { scale: 0.7, quality: 0.8 },
  { scale: 0.55, quality: 0.8 },
];

/** Whether a file is too big to send as it is. Smaller files go untouched, so nothing is lost on them. */
export function needsShrinking(file: { size: number }): boolean {
  return file.size > SEND_LIMIT;
}

/** The file's name with a new extension: "Witch-king.png" and "webp" give "Witch-king.webp". */
export function renamed(name: string, extension: string): string {
  const dot = name.lastIndexOf(".");
  return `${dot > 0 ? name.slice(0, dot) : name}.${extension}`;
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * The file to upload: the file itself when it is small enough, otherwise the same picture as WebP (or JPEG, in a
 * browser that cannot write WebP), at the first of SHRINK_STEPS that fits. When nothing fits, or the browser cannot
 * read the image, the original goes and the server's answer explains.
 */
export async function prepareArt(file: File): Promise<File> {
  if (!needsShrinking(file)) return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  try {
    for (const step of SHRINK_STEPS) {
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * step.scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * step.scale));
      const context = canvas.getContext("2d");
      if (!context) return file;
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      let blob = await encode(canvas, "image/webp", step.quality);
      if (blob?.type !== "image/webp") {
        // A browser that cannot write WebP hands back a PNG. JPEG instead, on white so transparent parts do not turn black.
        context.globalCompositeOperation = "destination-over";
        context.fillStyle = "#fff";
        context.fillRect(0, 0, canvas.width, canvas.height);
        blob = await encode(canvas, "image/jpeg", step.quality);
      }
      if (blob && blob.size <= SEND_LIMIT) {
        return new File([blob], renamed(file.name, blob.type === "image/webp" ? "webp" : "jpg"), { type: blob.type });
      }
    }
  } finally {
    bitmap.close();
  }
  return file;
}
