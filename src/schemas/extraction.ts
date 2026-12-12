import { z } from "zod";

export const PRIORITIES = ["critical", "high", "medium", "low"] as const;
export const INFO_TYPES = [
  "error",
  "code",
  "code_reference",
  "file",
  "dependency",
  "function",
  "terminal_output",
  "ui",
  "log",
  "text",
  "other",
] as const;

export const ContextModeSchema = z.enum(["default"]).default("default");

/** Parsed multipart options for POST /api/v1/extract */
export const ExtractOptionsSchema = z.object({
  context_mode: ContextModeSchema,
  include_complete_extraction: z.boolean().default(true),
});
export type ExtractOptions = z.infer<typeof ExtractOptionsSchema>;

export const ImportantItemSchema = z.object({
  content: z.string(),
  priority: z.enum(PRIORITIES),
  type: z.enum(INFO_TYPES),
  /** "visible" = read directly from the image; "interpretation" = AI-generated */
  source: z.enum(["visible", "interpretation"]).default("visible"),
  uncertain: z.boolean().default(false),
});
export type ImportantItem = z.infer<typeof ImportantItemSchema>;

export const ExtractedContentSchema = z.object({
  text: z.string(),
  /** Verbatim transcription. U+FFFD marks characters the model could not read. */
  code: z.string(),
  language: z.string().nullable(),
  /** 1-based line numbers in `code` that are NOT verified (possibly misread). */
  uncertain_lines: z.array(z.number().int().positive()).default([]),
});

export const ExtractResponseSchema = z.object({
  success: z.literal(true),
  request_id: z.string(),
  input_type: z.literal("screenshot"),
  /** Cleaned extraction. */
  extracted_content: ExtractedContentSchema,
  /** Raw extraction, kept separate. Omitted if include_complete_extraction=false. */
  complete_extraction: ExtractedContentSchema.optional(),
  important_information: z.array(ImportantItemSchema),
  optimized_context: z.string(),
  metadata: z.object({
    processing_status: z.enum(["completed", "partial"]),
    context_mode: z.string(),
    model: z.string().optional(),
    warnings: z.array(z.string()).default([]),
    cleaning: z.object({ removed_lines: z.number() }).optional(),
    verification: z
      .object({
        image_quality: z.enum(["clear", "slightly_blurry", "blurry", "unreadable", "unknown"]),
        /** false = do not treat the code as exact; null = no code. */
        code_verified: z.boolean().nullable(),
        consistency_check: z.enum(["not_run", "stable", "unstable", "failed"]),
        unstable_lines: z.number().int(),
      })
      .optional(),
  }),
});
export type ExtractResponse = z.infer<typeof ExtractResponseSchema>;

export const ErrorResponseSchema = z.object({
  success: z.literal(false),
  request_id: z.string(),
  error: z.object({ code: z.string(), message: z.string() }),
});
export type ErrorResponse = z.infer<typeof ErrorResponseSchema>;
