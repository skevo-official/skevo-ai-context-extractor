import { ExtractOptionsSchema, type ExtractOptions } from "../schemas/extraction";

export const ALLOWED_MIME = ["image/png", "image/jpeg", "image/webp"] as const;
export const DEFAULT_MAX_IMAGE_BYTES = 4_000_000; // Vercel body limit is ~4.5 MB

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public headers?: Record<string, string>,
  ) {
    super(message);
  }
}

export function maxImageBytes(): number {
  const n = Number(process.env.MAX_IMAGE_BYTES);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_MAX_IMAGE_BYTES;
}

/** Detect the real image type from magic bytes, not the client-declared MIME. */
export function sniffImageMime(b: Uint8Array): (typeof ALLOWED_MIME)[number] | null {
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (
    b.length >= 12 &&
    String.fromCharCode(b[0], b[1], b[2], b[3]) === "RIFF" &&
    String.fromCharCode(b[8], b[9], b[10], b[11]) === "WEBP"
  )
    return "image/webp";
  return null;
}

export interface ValidatedUpload {
  bytes: Uint8Array;
  mime: (typeof ALLOWED_MIME)[number];
  options: ExtractOptions;
}

export async function parseUpload(req: Request): Promise<ValidatedUpload> {
  const ctype = req.headers.get("content-type") ?? "";
  if (!ctype.toLowerCase().startsWith("multipart/form-data"))
    throw new ApiError(415, "unsupported_content_type", "Use multipart/form-data.");

  const limit = maxImageBytes();
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit + 100_000)
    throw new ApiError(413, "file_too_large", `Image must be at most ${limit} bytes.`);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    throw new ApiError(400, "invalid_form", "Could not parse multipart body.");
  }

  const file = form.get("file") ?? form.get("image");
  if (!(file instanceof File) || file.size === 0)
    throw new ApiError(400, "missing_file", "Provide a non-empty image in the 'file' field.");
  if (file.size > limit) throw new ApiError(413, "file_too_large", `Image must be at most ${limit} bytes.`);

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffImageMime(bytes);
  if (!mime) throw new ApiError(415, "unsupported_image_type", "Only PNG, JPG, JPEG and WEBP are accepted.");

  const include = form.get("include_complete_extraction");
  const parsed = ExtractOptionsSchema.safeParse({
    context_mode: form.get("context_mode") ?? undefined,
    include_complete_extraction: include === null ? undefined : String(include).toLowerCase() !== "false",
  });
  if (!parsed.success) throw new ApiError(400, "invalid_options", "Invalid context_mode.");

  return { bytes, mime, options: parsed.data };
}
