import "server-only";
import sharp from "sharp";
import { ApiError } from "./http";
import { ALLOWED_ATTACHMENT_TYPES, isAllowedAttachment } from "./attachments";

export const MAX_PHOTO_BYTES = 30 * 1024 * 1024;

export type ProcessedUpload = { data: Buffer; thumb: Buffer | null; contentType: string };

// Images are normalized to JPEG (EXIF rotation baked in) with a square cover
// thumbnail; PDFs are stored verbatim with no thumbnail. Anything else is rejected.
export async function processUpload(buffer: Buffer, contentType: string): Promise<ProcessedUpload> {
  if (!ALLOWED_ATTACHMENT_TYPES.includes(contentType)) throw new ApiError(400, "Only JPEG, PNG, WebP, GIF, and PDF uploads are supported", "unsupported_photo_type");
  if (!isAllowedAttachment(contentType, buffer)) throw new ApiError(400, "The file content does not match its declared type", "photo_content_mismatch");
  if (contentType === "application/pdf") return { data: buffer, thumb: null, contentType };
  const data = await sharp(buffer).rotate().jpeg({ quality: 88 }).toBuffer();
  const thumb = await sharp(buffer).rotate().resize(480, 480, { fit: "cover" }).jpeg({ quality: 78 }).toBuffer();
  return { data, thumb, contentType: "image/jpeg" };
}
