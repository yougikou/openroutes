export interface ImageCompressionStep {
  maxDimension: number;
  quality: number;
}

export const DEFAULT_COVER_TARGET_BYTES = 450 * 1024;

export const COVER_COMPRESSION_STEPS: readonly ImageCompressionStep[] = [
  { maxDimension: 1280, quality: 0.78 },
  { maxDimension: 1024, quality: 0.68 },
  { maxDimension: 960, quality: 0.58 },
  { maxDimension: 800, quality: 0.5 },
];

export const estimateBase64ByteSize = (value: string): number => {
  const cleaned = value.replace(/^data:[^;,]+;base64,/i, '').replace(/\s/g, '');
  if (!cleaned) return 0;
  const padding = cleaned.endsWith('==') ? 2 : cleaned.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
};

export const computeResizeTarget = (
  width: number | null | undefined,
  height: number | null | undefined,
  maxDimension: number,
): { width: number } | { height: number } | null => {
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    !Number.isFinite(maxDimension) ||
    maxDimension <= 0
  ) {
    return null;
  }

  if (Math.max(width, height) <= maxDimension) {
    return null;
  }

  return width >= height ? { width: Math.round(maxDimension) } : { height: Math.round(maxDimension) };
};

export const formatImageSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};
