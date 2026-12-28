import type { FeatureCollection } from 'geojson';
// @ts-expect-error Node loads TypeScript source directly during unit tests.
import { summarizeHikeTrack, trackPointsToGeoJson } from './hikeTracking.ts';
import type { TrackPoint } from './hikeTracking';

export interface RecordedTrackMeta {
  id: string;
  title: string;
  recordedAtMs: number;
  distanceM: number;
  elevationGainM: number;
  durationMs: number;
  pointCount: number;
  sizeBytes: number;
  referenceRouteId?: number;
  referenceRouteTitle?: string;
}

export interface SaveRecordedTrackInput {
  title: string;
  points: TrackPoint[];
  durationMs?: number;
  referenceRouteId?: number;
  referenceRouteTitle?: string;
  recordedAtMs?: number;
}

const estimateUtf8Bytes = (text: string): number => {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
};

export const sortRecordedTracks = (items: RecordedTrackMeta[]): RecordedTrackMeta[] =>
  [...items].sort((a, b) => b.recordedAtMs - a.recordedAtMs);

export const buildRecordedTrackRecord = (
  input: SaveRecordedTrackInput,
  id: string,
): { meta: RecordedTrackMeta; geojson: FeatureCollection; serialized: string } => {
  if (!Array.isArray(input.points) || input.points.length < 2) {
    throw new Error('At least two track points are required to save a recorded track.');
  }
  const cleanTitle = input.title.trim() || 'Recorded track';
  const summary = summarizeHikeTrack(input.points);
  const geojson = trackPointsToGeoJson(input.points, cleanTitle);
  const serialized = JSON.stringify(geojson);
  const recordedAtMs = Number.isFinite(input.recordedAtMs)
    ? (input.recordedAtMs as number)
    : input.points[input.points.length - 1]?.timestampMs ?? Date.now();
  const durationMs = typeof input.durationMs === 'number' && Number.isFinite(input.durationMs)
    ? Math.max(0, input.durationMs)
    : summary.durationMs;

  const meta: RecordedTrackMeta = {
    id,
    title: cleanTitle,
    recordedAtMs,
    distanceM: summary.distanceM,
    elevationGainM: summary.elevationGainM,
    durationMs,
    pointCount: summary.pointCount,
    sizeBytes: estimateUtf8Bytes(serialized),
    ...(typeof input.referenceRouteId === 'number' && Number.isSafeInteger(input.referenceRouteId) && input.referenceRouteId >= 1
      ? { referenceRouteId: input.referenceRouteId }
      : {}),
    ...(input.referenceRouteTitle?.trim()
      ? { referenceRouteTitle: input.referenceRouteTitle.trim() }
      : {}),
  };

  return { meta, geojson, serialized };
};
