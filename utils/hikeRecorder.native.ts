import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform, Vibration } from 'react-native';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { computeOffRouteStatus, type WearRoutePayload } from '../shared/wearProtocol';
import i18n from '../components/i18n/i18n';
import { shouldAcceptTrackPoint, shouldTriggerOffRouteAlert } from './hikeTracking';
import type { HikeRecorderState } from './hikeRecorder';
import type { TrackPoint } from './hikeTracking';

const TASK_NAME = 'OPENROUTES_HIKE_TRACKING';
const STORAGE_KEY = 'openroutes_active_hike_state';

interface StoredHikeRecord extends HikeRecorderState {
  activeRoutePayload?: WearRoutePayload | null;
  lastAlertAtMs?: number | null;
}

const idleRecord = (): StoredHikeRecord => ({
  status: 'idle',
  startedAtMs: null,
  pausedAtMs: null,
  pausedDurationMs: 0,
  backgroundLocationGranted: true,
  points: [],
  offRouteDistanceM: null,
  isOffRoute: false,
  activeRoutePayload: null,
  lastAlertAtMs: null,
});

const publicState = (record: StoredHikeRecord): HikeRecorderState => ({
  status: record.status,
  startedAtMs: record.startedAtMs,
  pausedAtMs: record.pausedAtMs ?? null,
  pausedDurationMs: record.pausedDurationMs ?? 0,
  backgroundLocationGranted: record.backgroundLocationGranted ?? true,
  points: record.points,
  offRouteDistanceM: record.offRouteDistanceM,
  isOffRoute: record.isOffRoute,
});

const readRecord = async (): Promise<StoredHikeRecord> => {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return idleRecord();
    const value = JSON.parse(raw) as Partial<StoredHikeRecord>;
    if (!Array.isArray(value.points) || !['idle', 'recording', 'paused'].includes(String(value.status))) return idleRecord();
    return {
      ...idleRecord(),
      ...value,
      points: value.points as TrackPoint[],
      status: value.status as HikeRecorderState['status'],
    };
  } catch (error) {
    console.warn('Could not read saved hike recording:', error);
    return idleRecord();
  }
};

const writeRecord = async (record: StoredHikeRecord): Promise<void> => {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(record));
};

const stopLocationUpdatesIfStarted = async (): Promise<void> => {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(TASK_NAME)) {
      await Location.stopLocationUpdatesAsync(TASK_NAME);
    }
  } catch (error) {
    console.warn('Could not stop the hike location task:', error);
  }
};

const locationTask = async ({ data, error }: TaskManager.TaskManagerTaskBody<{ locations?: Location.LocationObject[] }>) => {
  if (error) {
    console.warn('Hike location task reported an error:', error);
    return;
  }
  const locations = data?.locations;
  if (!Array.isArray(locations) || locations.length === 0) return;

  const record = await readRecord();
  if (record.status !== 'recording') return;
  let lastAlertAtMs = record.lastAlertAtMs ?? null;
  let offRouteDistanceM = record.offRouteDistanceM;
  let isOffRoute = record.isOffRoute;
  const points = [...record.points];

  for (const location of locations) {
    const candidate: TrackPoint = {
      lat: location.coords.latitude,
      lng: location.coords.longitude,
      ...(typeof location.coords.altitude === 'number' ? { eleM: location.coords.altitude } : {}),
      timestampMs: location.timestamp,
      ...(typeof location.coords.accuracy === 'number' ? { accuracyM: location.coords.accuracy } : {}),
    };
    if (!shouldAcceptTrackPoint(points[points.length - 1] ?? null, candidate)) continue;
    points.push(candidate);

    if (record.activeRoutePayload) {
      try {
        const status = computeOffRouteStatus(candidate.lat, candidate.lng, record.activeRoutePayload);
        offRouteDistanceM = status.distanceFromRouteM;
        isOffRoute = status.isOffRoute;
        if (status.isOffRoute && shouldTriggerOffRouteAlert(lastAlertAtMs, candidate.timestampMs)) {
          Vibration.vibrate([0, 300, 150, 300]);
          lastAlertAtMs = candidate.timestampMs;
        }
      } catch (offRouteError) {
        console.warn('Could not calculate hike off-route status:', offRouteError);
      }
    }
  }

  if (points.length !== record.points.length || offRouteDistanceM !== record.offRouteDistanceM || isOffRoute !== record.isOffRoute) {
    await writeRecord({ ...record, points, offRouteDistanceM, isOffRoute, lastAlertAtMs });
  }
};

if (Platform.OS !== 'web' && !TaskManager.isTaskDefined(TASK_NAME)) {
  TaskManager.defineTask(TASK_NAME, locationTask);
}

const getLocationOptions = (): Location.LocationTaskOptions => ({
  accuracy: Location.Accuracy.Balanced,
  distanceInterval: 8,
  timeInterval: 5000,
  showsBackgroundLocationIndicator: true,
  foregroundService: {
    notificationTitle: 'OpenRoutes',
    notificationBody: i18n.t('hike_recording'),
  },
});

const ensureLocationPermissions = async (request: boolean): Promise<{ backgroundGranted: boolean }> => {
  const foreground = request
    ? await Location.requestForegroundPermissionsAsync()
    : await Location.getForegroundPermissionsAsync();
  if (foreground.status !== 'granted') {
    throw new Error('Location permission is required to record a hike. Enable location access in device settings and try again.');
  }
  const background = request
    ? await Location.requestBackgroundPermissionsAsync()
    : await Location.getBackgroundPermissionsAsync();
  return { backgroundGranted: background.status === 'granted' };
};

export const isHikeRecorderSupported = (): boolean => Platform.OS !== 'web';

export const loadHikeRecorderState = async (): Promise<HikeRecorderState> => publicState(await readRecord());

export const startHikeRecording = async (activeRoutePayload?: WearRoutePayload | null): Promise<HikeRecorderState> => {
  const { backgroundGranted } = await ensureLocationPermissions(true);
  const existing = await readRecord();
  if (existing.status === 'recording') return publicState(existing);
  await stopLocationUpdatesIfStarted();
  const record: StoredHikeRecord = {
    ...idleRecord(),
    status: 'recording',
    startedAtMs: Date.now(),
    pausedAtMs: null,
    pausedDurationMs: 0,
    backgroundLocationGranted: backgroundGranted,
    activeRoutePayload: activeRoutePayload ?? null,
  };
  await writeRecord(record);
  try {
    await Location.startLocationUpdatesAsync(TASK_NAME, getLocationOptions());
  } catch (error) {
    await writeRecord(idleRecord());
    throw error;
  }
  return publicState(record);
};

export const pauseHikeRecording = async (): Promise<HikeRecorderState> => {
  const record = await readRecord();
  if (record.status !== 'recording') return publicState(record);
  await stopLocationUpdatesIfStarted();
  const paused = { ...record, status: 'paused' as const, pausedAtMs: Date.now() };
  await writeRecord(paused);
  return publicState(paused);
};

export const resumeHikeRecording = async (): Promise<HikeRecorderState> => {
  const record = await readRecord();
  if (record.status !== 'paused') return publicState(record);
  const { backgroundGranted } = await ensureLocationPermissions(false);
  const extraPausedMs = record.pausedAtMs ? Math.max(0, Date.now() - record.pausedAtMs) : 0;
  const resumed: StoredHikeRecord = {
    ...record,
    status: 'recording',
    pausedAtMs: null,
    pausedDurationMs: (record.pausedDurationMs ?? 0) + extraPausedMs,
    backgroundLocationGranted: backgroundGranted,
  };
  await writeRecord(resumed);
  try {
    await Location.startLocationUpdatesAsync(TASK_NAME, getLocationOptions());
  } catch (error) {
    await writeRecord(record);
    throw error;
  }
  return publicState(resumed);
};

export const stopHikeRecording = async (): Promise<TrackPoint[]> => {
  await stopLocationUpdatesIfStarted();
  const record = await readRecord();
  await writeRecord({
    ...record,
    status: 'idle',
    pausedAtMs: null,
    offRouteDistanceM: null,
    isOffRoute: false,
    activeRoutePayload: null,
    lastAlertAtMs: null,
  });
  return record.points;
};

export const clearHikeRecorderState = async (): Promise<void> => {
  await stopLocationUpdatesIfStarted();
  await AsyncStorage.removeItem(STORAGE_KEY);
};
