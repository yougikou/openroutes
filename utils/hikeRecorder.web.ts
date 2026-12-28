import AsyncStorage from '@react-native-async-storage/async-storage';
import { computeOffRouteStatus, type WearRoutePayload } from '../shared/wearProtocol';
import { shouldAcceptTrackPoint, shouldTriggerOffRouteAlert } from './hikeTracking';
import type { HikeRecorderState } from './hikeRecorder';
import type { TrackPoint } from './hikeTracking';

const STORAGE_KEY = 'openroutes_active_hike_state_web';

interface StoredWebHikeRecord extends HikeRecorderState {
  activeRoutePayload?: WearRoutePayload | null;
  lastAlertAtMs?: number | null;
}

const idleRecord = (): StoredWebHikeRecord => ({
  status: 'idle',
  startedAtMs: null,
  pausedAtMs: null,
  pausedDurationMs: 0,
  backgroundLocationGranted: false,
  points: [],
  offRouteDistanceM: null,
  isOffRoute: false,
  activeRoutePayload: null,
  lastAlertAtMs: null,
});

const publicState = (record: StoredWebHikeRecord): HikeRecorderState => ({
  status: record.status,
  startedAtMs: record.startedAtMs,
  pausedAtMs: record.pausedAtMs ?? null,
  pausedDurationMs: record.pausedDurationMs ?? 0,
  backgroundLocationGranted: false,
  points: record.points,
  offRouteDistanceM: record.offRouteDistanceM,
  isOffRoute: record.isOffRoute,
});

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
  removeEventListener?: (type: 'release', listener: () => void) => void;
}

let watchId: number | null = null;
let wakeLockSentinel: WakeLockSentinelLike | null = null;
let wakeLockReleaseListener: (() => void) | null = null;
let visibilityListenerAttached = false;
let activeRecord: StoredWebHikeRecord | null = null;
const wakeLockSubscribers = new Set<(active: boolean) => void>();

const notifyWakeLockSubscribers = (): void => {
  const active = Boolean(wakeLockSentinel && !wakeLockSentinel.released);
  wakeLockSubscribers.forEach((listener) => listener(active));
};

const readRecord = async (): Promise<StoredWebHikeRecord> => {
  if (activeRecord) return activeRecord;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return idleRecord();
    const parsed = JSON.parse(raw) as Partial<StoredWebHikeRecord>;
    if (!Array.isArray(parsed.points) || !['idle', 'recording', 'paused'].includes(String(parsed.status))) {
      return idleRecord();
    }
    activeRecord = {
      ...idleRecord(),
      ...parsed,
      points: parsed.points as TrackPoint[],
      status: parsed.status as HikeRecorderState['status'],
    };
    return activeRecord;
  } catch (error) {
    console.warn('Could not read saved web hike state:', error);
    return idleRecord();
  }
};

const writeRecord = async (record: StoredWebHikeRecord): Promise<void> => {
  activeRecord = record;
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(record));
  } catch (error) {
    console.warn('Could not persist web hike state:', error);
  }
};

const handleVisibilityChange = (): void => {
  if (typeof document === 'undefined' || document.visibilityState !== 'visible') return;
  void (async () => {
    const record = await readRecord();
    if (record.status === 'recording') {
      await requestWakeLock();
    }
  })();
};

const attachVisibilityListener = (): void => {
  if (visibilityListenerAttached || typeof document === 'undefined') return;
  document.addEventListener('visibilitychange', handleVisibilityChange);
  visibilityListenerAttached = true;
};

const detachVisibilityListener = (): void => {
  if (!visibilityListenerAttached || typeof document === 'undefined') return;
  document.removeEventListener('visibilitychange', handleVisibilityChange);
  visibilityListenerAttached = false;
};

const requestWakeLock = async (): Promise<boolean> => {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as Navigator & {
    wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
  };
  if (!nav.wakeLock) {
    notifyWakeLockSubscribers();
    return false;
  }
  if (wakeLockSentinel && !wakeLockSentinel.released) {
    notifyWakeLockSubscribers();
    return true;
  }
  try {
    const sentinel = await nav.wakeLock.request('screen');
    const onRelease = () => {
      if (wakeLockSentinel === sentinel) {
        wakeLockSentinel = null;
        wakeLockReleaseListener = null;
        notifyWakeLockSubscribers();
      }
    };
    wakeLockSentinel = sentinel;
    wakeLockReleaseListener = onRelease;
    sentinel.addEventListener?.('release', onRelease);
    notifyWakeLockSubscribers();
    return true;
  } catch {
    // Wake Lock may be rejected by browser power policies or non-visible tabs.
    notifyWakeLockSubscribers();
    return false;
  }
};

const releaseWakeLock = async (): Promise<void> => {
  const sentinel = wakeLockSentinel;
  const listener = wakeLockReleaseListener;
  wakeLockSentinel = null;
  wakeLockReleaseListener = null;
  if (sentinel) {
    if (listener) sentinel.removeEventListener?.('release', listener);
    try {
      await sentinel.release();
    } catch {
      // Ignore release errors when the document is already hidden.
    }
  }
  notifyWakeLockSubscribers();
};

export const isScreenWakeLockSupported = (): boolean =>
  typeof navigator !== 'undefined' && 'wakeLock' in navigator;

export const isScreenWakeLockActive = (): boolean =>
  Boolean(wakeLockSentinel && !wakeLockSentinel.released);

export const subscribeScreenWakeLock = (listener: (active: boolean) => void): (() => void) => {
  wakeLockSubscribers.add(listener);
  listener(isScreenWakeLockActive());
  return () => {
    wakeLockSubscribers.delete(listener);
  };
};

export const ensureScreenWakeLock = async (): Promise<boolean> => {
  attachVisibilityListener();
  return requestWakeLock();
};

const stopWatch = (): void => {
  if (watchId !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
    navigator.geolocation.clearWatch(watchId);
  }
  watchId = null;
};

const startWatch = (): void => {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    throw new Error('Geolocation is not supported in this browser.');
  }
  stopWatch();
  watchId = navigator.geolocation.watchPosition(
    (position) => {
      void (async () => {
        const record = await readRecord();
        if (record.status !== 'recording') return;
        const candidate: TrackPoint = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          ...(typeof position.coords.altitude === 'number' ? { eleM: position.coords.altitude } : {}),
          timestampMs: position.timestamp || Date.now(),
          ...(typeof position.coords.accuracy === 'number' ? { accuracyM: position.coords.accuracy } : {}),
        };
        if (!shouldAcceptTrackPoint(record.points[record.points.length - 1] ?? null, candidate)) return;
        const points = [...record.points, candidate];
        let offRouteDistanceM = record.offRouteDistanceM;
        let isOffRoute = record.isOffRoute;
        let lastAlertAtMs = record.lastAlertAtMs ?? null;

        if (record.activeRoutePayload) {
          try {
            const status = computeOffRouteStatus(candidate.lat, candidate.lng, record.activeRoutePayload);
            offRouteDistanceM = status.distanceFromRouteM;
            isOffRoute = status.isOffRoute;
            if (status.isOffRoute && shouldTriggerOffRouteAlert(lastAlertAtMs, candidate.timestampMs)) {
              if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
                navigator.vibrate([300, 150, 300]);
              }
              lastAlertAtMs = candidate.timestampMs;
            }
          } catch (offRouteError) {
            console.warn('Could not calculate web off-route status:', offRouteError);
          }
        }
        await writeRecord({ ...record, points, offRouteDistanceM, isOffRoute, lastAlertAtMs });
      })();
    },
    (geoError) => {
      console.warn('Web geolocation watch error:', geoError);
    },
    { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 },
  );
};

export const isHikeRecorderSupported = (): boolean =>
  typeof navigator !== 'undefined' && Boolean(navigator.geolocation);

export const loadHikeRecorderState = async (): Promise<HikeRecorderState> => publicState(await readRecord());

export const startHikeRecording = async (activeRoutePayload?: WearRoutePayload | null): Promise<HikeRecorderState> => {
  if (!isHikeRecorderSupported()) {
    throw new Error('Geolocation is not supported in this browser.');
  }
  const existing = await readRecord();
  if (existing.status === 'recording') {
    attachVisibilityListener();
    await requestWakeLock();
    if (watchId === null) startWatch();
    return publicState(existing);
  }
  const record: StoredWebHikeRecord = {
    ...idleRecord(),
    status: 'recording',
    startedAtMs: Date.now(),
    pausedAtMs: null,
    pausedDurationMs: 0,
    backgroundLocationGranted: false,
    activeRoutePayload: activeRoutePayload ?? null,
  };
  await writeRecord(record);
  attachVisibilityListener();
  await requestWakeLock();
  startWatch();
  return publicState(record);
};

export const pauseHikeRecording = async (): Promise<HikeRecorderState> => {
  const record = await readRecord();
  if (record.status !== 'recording') return publicState(record);
  stopWatch();
  detachVisibilityListener();
  await releaseWakeLock();
  const paused: StoredWebHikeRecord = { ...record, status: 'paused', pausedAtMs: Date.now() };
  await writeRecord(paused);
  return publicState(paused);
};

export const resumeHikeRecording = async (): Promise<HikeRecorderState> => {
  const record = await readRecord();
  if (record.status !== 'paused') return publicState(record);
  const extraPausedMs = record.pausedAtMs ? Math.max(0, Date.now() - record.pausedAtMs) : 0;
  const resumed: StoredWebHikeRecord = {
    ...record,
    status: 'recording',
    pausedAtMs: null,
    pausedDurationMs: (record.pausedDurationMs ?? 0) + extraPausedMs,
    backgroundLocationGranted: false,
  };
  await writeRecord(resumed);
  attachVisibilityListener();
  await requestWakeLock();
  startWatch();
  return publicState(resumed);
};

export const stopHikeRecording = async (): Promise<TrackPoint[]> => {
  stopWatch();
  detachVisibilityListener();
  await releaseWakeLock();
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
  stopWatch();
  detachVisibilityListener();
  await releaseWakeLock();
  activeRecord = null;
  await AsyncStorage.removeItem(STORAGE_KEY);
};
