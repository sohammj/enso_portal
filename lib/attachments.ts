export type Attachment = {
  id: string;
  clientId: string;
  appointmentId: string | null;
  name: string;
  size: number;
  createdAt: string;
  url: string;
};

export const MAX_ATTACHMENT_SIZE = 3 * 1024 * 1024;
export const ATTACHMENT_ACCEPT = "application/pdf,image/png,image/jpeg";

export function attachmentMime(bytes: Uint8Array) {
  const startsWith = (signature: number[]) =>
    signature.every((value, index) => bytes[index] === value);
  if (startsWith([37, 80, 68, 70, 45])) return "application/pdf";
  if (startsWith([137, 80, 78, 71, 13, 10, 26, 10])) return "image/png";
  if (startsWith([255, 216, 255])) return "image/jpeg";
  return null;
}
