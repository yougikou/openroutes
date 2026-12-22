import type { WearRoutePayload } from '../shared/wearProtocol';
import type { HikeRecorderState } from './hikeRecorder';
import type { TrackPoint } from './hikeTracking';

const idleState = (): HikeRecorderState => ({
  status: 'idle',
  startedAtMs: null,
  points: [],
  offRouteDistanceM: null,
  isOffRoute: false,
});

export const isHikeRecorderSupported = (): boolean => false;
export const loadHikeRecorderState = async (): Promise<HikeRecorderState> => idleState();
export const startHikeRecording = async (_activeRoutePayload?: WearRoutePayload | null): Promise<HikeRecorderState> => idleState();
export const pauseHikeRecording = async (): Promise<HikeRecorderState> => idleState();
export const resumeHikeRecording = async (): Promise<HikeRecorderState> => idleState();
export const stopHikeRecording = async (): Promise<TrackPoint[]> => [];
export const clearHikeRecorderState = async (): Promise<void> => undefined;
