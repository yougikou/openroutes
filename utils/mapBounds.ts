export interface BoundsPadding {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}

export interface BoundsCamera {
  center: [number, number];
  zoom: number;
}

const WORLD_TILE_SIZE = 512;
const MAX_MERCATOR_LAT = 85.05112878;

const clampLat = (lat: number): number =>
  Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));

const latToMercatorY = (lat: number): number => {
  const rad = (clampLat(lat) * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
};

const mercatorYToLat = (y: number): number => {
  const n = Math.PI - 2 * Math.PI * y;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
};

/**
 * Compute an initial MapLibre camera { center: [lng, lat], zoom } that fits
 * [west, south, east, north] inside the given viewport and padding.
 */
export function computeBoundsCamera(
  bounds: [number, number, number, number],
  viewportWidth: number,
  viewportHeight: number,
  padding: BoundsPadding = {},
  maxZoom = 15,
  minZoom = 1,
): BoundsCamera {
  const [rawWest, rawSouth, rawEast, rawNorth] = bounds;
  if (
    !Number.isFinite(rawWest) || !Number.isFinite(rawSouth) ||
    !Number.isFinite(rawEast) || !Number.isFinite(rawNorth)
  ) {
    return { center: [139.6917, 35.6895], zoom: minZoom };
  }

  const west = Math.min(rawWest, rawEast);
  const east = Math.max(rawWest, rawEast);
  const south = clampLat(Math.min(rawSouth, rawNorth));
  const north = clampLat(Math.max(rawSouth, rawNorth));

  const padTop = Math.max(0, padding.top ?? 0);
  const padRight = Math.max(0, padding.right ?? 0);
  const padBottom = Math.max(0, padding.bottom ?? 0);
  const padLeft = Math.max(0, padding.left ?? 0);

  const usableWidth = Math.max(64, viewportWidth - padLeft - padRight);
  const usableHeight = Math.max(64, viewportHeight - padTop - padBottom);

  const lngSpan = Math.max(0, Math.min(360, east - west));
  const yNorth = latToMercatorY(north);
  const ySouth = latToMercatorY(south);
  const ySpan = Math.abs(ySouth - yNorth);

  let zoom = maxZoom;
  if (lngSpan > 1e-6 || ySpan > 1e-6) {
    const zoomX = lngSpan > 1e-6 ? Math.log2((usableWidth / WORLD_TILE_SIZE) / (lngSpan / 360)) : maxZoom;
    const zoomY = ySpan > 1e-6 ? Math.log2((usableHeight / WORLD_TILE_SIZE) / ySpan) : maxZoom;
    zoom = Math.min(zoomX, zoomY);
  }

  const clampedZoom = Math.max(minZoom, Math.min(maxZoom, zoom));
  const scale = WORLD_TILE_SIZE * 2 ** clampedZoom;

  // Offset center so the bounds visually sit centered within the padded safe rect.
  const centerLngRaw = (west + east) / 2;
  const centerYRaw = (yNorth + ySouth) / 2;
  const offsetX = (padRight - padLeft) / 2;
  const offsetY = (padBottom - padTop) / 2;
  const centerLng = Math.max(-180, Math.min(180, centerLngRaw + (offsetX / scale) * 360));
  const centerY = Math.max(0, Math.min(1, centerYRaw + offsetY / scale));

  return {
    center: [centerLng, mercatorYToLat(centerY)],
    zoom: Number(clampedZoom.toFixed(2)),
  };
}
