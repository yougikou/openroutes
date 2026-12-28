import AsyncStorage from '@react-native-async-storage/async-storage';
import type { FeatureCollection } from 'geojson';
import { buildRecordedTrackRecord, sortRecordedTracks } from './recordedTrackMeta';
import type { RecordedTrackMeta, SaveRecordedTrackInput } from './recordedTrackMeta';

export { buildRecordedTrackRecord, sortRecordedTracks };
export type { RecordedTrackMeta, SaveRecordedTrackInput };

export const RECORDED_TRACKS_INDEX_KEY = 'openroutes_recorded_tracks_index_v1';
const RECORDED_TRACK_DATA_PREFIX = 'openroutes_recorded_track_data_v1:';

const dataKeyFor = (id: string): string => `${RECORDED_TRACK_DATA_PREFIX}${id}`;

const createTrackId = (recordedAtMs: number): string =>
  `trk_${recordedAtMs}_${Math.random().toString(36).slice(2, 8)}`;

export const listRecordedTracks = async (): Promise<RecordedTrackMeta[]> => {
  try {
    const raw = await AsyncStorage.getItem(RECORDED_TRACKS_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (item): item is RecordedTrackMeta =>
        Boolean(item) && typeof item.id === 'string' && typeof item.title === 'string' && Number.isFinite(item.recordedAtMs),
    );
    return sortRecordedTracks(valid);
  } catch (error) {
    console.warn('Could not read recorded tracks index:', error);
    return [];
  }
};

export const getRecordedTrackGeoJson = async (id: string): Promise<FeatureCollection | null> => {
  if (!id) return null;
  try {
    const raw = await AsyncStorage.getItem(dataKeyFor(id));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FeatureCollection;
    if (!parsed || parsed.type !== 'FeatureCollection' || !Array.isArray(parsed.features)) {
      return null;
    }
    return parsed;
  } catch (error) {
    console.warn('Could not load recorded track GeoJSON:', error);
    return null;
  }
};

export const saveRecordedTrack = async (input: SaveRecordedTrackInput): Promise<RecordedTrackMeta> => {
  const stamp = Number.isFinite(input.recordedAtMs)
    ? (input.recordedAtMs as number)
    : input.points[input.points.length - 1]?.timestampMs ?? Date.now();
  const id = createTrackId(stamp);
  const { meta, serialized } = buildRecordedTrackRecord({ ...input, recordedAtMs: stamp }, id);

  await AsyncStorage.setItem(dataKeyFor(id), serialized);
  try {
    const existing = await listRecordedTracks();
    const next = sortRecordedTracks([meta, ...existing.filter((item) => item.id !== id)]);
    await AsyncStorage.setItem(RECORDED_TRACKS_INDEX_KEY, JSON.stringify(next));
  } catch (error) {
    // Clean up orphaned payload if index write fails.
    await AsyncStorage.removeItem(dataKeyFor(id)).catch(() => undefined);
    throw error;
  }
  return meta;
};

export const deleteRecordedTrack = async (id: string): Promise<void> => {
  if (!id) return;
  const existing = await listRecordedTracks();
  const next = existing.filter((item) => item.id !== id);
  await AsyncStorage.setItem(RECORDED_TRACKS_INDEX_KEY, JSON.stringify(next));
  await AsyncStorage.removeItem(dataKeyFor(id)).catch(() => undefined);
};
