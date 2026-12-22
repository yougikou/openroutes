import type { Feature, FeatureCollection, LineString, Point } from 'geojson';

export interface TrackPoint {
  lat: number;
  lng: number;
  eleM?: number;
  timestampMs: number;
  accuracyM?: number;
}

export interface HikeSummary {
  pointCount: number;
  distanceM: number;
  elevationGainM: number;
  durationMs: number;
  isEmpty: boolean;
}

const EARTH_RADIUS_M = 6_371_008.8;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const haversineDistanceM = (first: TrackPoint, second: TrackPoint): number => {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const lat1 = radians(first.lat);
  const lat2 = radians(second.lat);
  const deltaLat = lat2 - lat1;
  const deltaLng = radians(second.lng - first.lng);
  const sinLat = Math.sin(deltaLat / 2);
  const sinLng = Math.sin(deltaLng / 2);
  const a = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(Math.min(1, a)));
};

export function shouldAcceptTrackPoint(
  previous: TrackPoint | null,
  next: TrackPoint,
  options: { maxAccuracyM?: number; minDistanceM?: number } = {},
): boolean {
  if (!isFiniteNumber(next.lat) || !isFiniteNumber(next.lng) || !isFiniteNumber(next.timestampMs)) return false;
  if (next.lat < -90 || next.lat > 90 || next.lng < -180 || next.lng > 180) return false;

  const maxAccuracyM = options.maxAccuracyM ?? 50;
  if (next.accuracyM !== undefined && (!isFiniteNumber(next.accuracyM) || next.accuracyM > maxAccuracyM)) return false;

  const minDistanceM = options.minDistanceM ?? 5;
  if (previous && isFiniteNumber(previous.lat) && isFiniteNumber(previous.lng) &&
      haversineDistanceM(previous, next) < minDistanceM) return false;

  return true;
}

export function summarizeHikeTrack(points: TrackPoint[]): HikeSummary {
  let distanceM = 0;
  let elevationGainM = 0;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    if (isFiniteNumber(previous.lat) && isFiniteNumber(previous.lng) &&
        isFiniteNumber(current.lat) && isFiniteNumber(current.lng)) {
      distanceM += haversineDistanceM(previous, current);
    }
    if (isFiniteNumber(previous.eleM) && isFiniteNumber(current.eleM)) {
      const gain = current.eleM - previous.eleM;
      if (gain >= 2) elevationGainM += gain;
    }
  }

  const firstTimestamp = points[0]?.timestampMs;
  const lastTimestamp = points[points.length - 1]?.timestampMs;
  const durationMs = isFiniteNumber(firstTimestamp) && isFiniteNumber(lastTimestamp)
    ? Math.max(0, lastTimestamp - firstTimestamp)
    : 0;

  return {
    pointCount: points.length,
    distanceM,
    elevationGainM,
    durationMs,
    isEmpty: points.length === 0,
  };
}

const toGeoJsonPoint = (point: TrackPoint): Point => ({
  type: 'Point',
  coordinates: isFiniteNumber(point.eleM) ? [point.lng, point.lat, point.eleM] : [point.lng, point.lat],
});

export function trackPointsToGeoJson(points: TrackPoint[], title: string): FeatureCollection {
  const coordTimes = points.map(point => new Date(point.timestampMs).toISOString());
  let geometry: LineString | Point | null = null;
  if (points.length === 1) {
    geometry = toGeoJsonPoint(points[0]);
  } else if (points.length >= 2) {
    geometry = {
      type: 'LineString',
      coordinates: points.map(point => isFiniteNumber(point.eleM)
        ? [point.lng, point.lat, point.eleM]
        : [point.lng, point.lat]),
    };
  }

  const features: Feature[] = geometry ? [{
    type: 'Feature',
    properties: { name: title, coordTimes },
    geometry,
  }] : [];

  return { type: 'FeatureCollection', features };
}

export function shouldTriggerOffRouteAlert(
  lastAlertAtMs: number | null,
  nowMs: number,
  cooldownMs = 60_000,
): boolean {
  return lastAlertAtMs === null || nowMs - lastAlertAtMs >= cooldownMs;
}
