export interface ChartImageInput {
  mimeType: 'image/png' | 'image/jpeg' | 'image/webp';
  data: string;
}

export interface ChartAnalysisRequest {
  imageBase64: string;
  imageBase64_2: string;
  screenshotTakenJustNow?: boolean;
}

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const IMAGE_DATA_URI = /^data:(image\/(?:png|jpe?g|webp));base64,([A-Za-z0-9+/]+={0,2})$/i;

function parseImage(value: unknown): ChartImageInput | null {
  if (typeof value !== 'string') return null;
  const match = IMAGE_DATA_URI.exec(value);
  if (!match) return null;
  const data = match[2];
  const buffer = Buffer.from(data, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES || buffer.toString('base64') !== data) return null;
  const mimeType = match[1].toLowerCase().replace('image/jpg', 'image/jpeg') as ChartImageInput['mimeType'];
  const isPng = buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const isJpeg = buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255;
  const isWebp = buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  if ((mimeType === 'image/png' && !isPng) || (mimeType === 'image/jpeg' && !isJpeg) || (mimeType === 'image/webp' && !isWebp)) return null;
  return { mimeType, data };
}

export function validateChartAnalysisRequest(value: unknown): { ok: true; images: [ChartImageInput, ChartImageInput]; screenshotTakenJustNow: boolean } | { ok: false; error: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, error: 'Provide exactly two chart screenshots.' };
  }
  const body = value as Partial<ChartAnalysisRequest>;
  const allowedKeys = new Set(['imageBase64', 'imageBase64_2', 'screenshotTakenJustNow']);
  if (Object.keys(body).some(key => !allowedKeys.has(key)) || !Object.prototype.hasOwnProperty.call(body, 'imageBase64') || !Object.prototype.hasOwnProperty.call(body, 'imageBase64_2')) {
    return { ok: false, error: 'Provide exactly two chart screenshots and no extra image inputs.' };
  }
  if (body.screenshotTakenJustNow !== undefined && typeof body.screenshotTakenJustNow !== 'boolean') {
    return { ok: false, error: 'Screenshot timing confirmation must be checked or unchecked.' };
  }
  const first = parseImage(body.imageBase64);
  const second = parseImage(body.imageBase64_2);
  if (!first || !second) {
    return { ok: false, error: 'Upload exactly two valid PNG, JPEG, or WebP screenshots, each no larger than 10 MB.' };
  }
  return { ok: true, images: [first, second], screenshotTakenJustNow: body.screenshotTakenJustNow !== false };
}
