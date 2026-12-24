import type { WearRoutePayload } from '../shared/wearProtocol';
import type { TrackPoint } from './hikeTracking';

export interface HikeRecorderState {
  status: 'idle' | 'recording' | 'paused';
  startedAtMs: number | null;
  pausedAtMs?: number | null;
  pausedDurationMs?: number;
  backgroundLocationGranted?: boolean;
  points: TrackPoint[];
  offRouteDistanceM: number | null;
  isOffRoute: boolean;
}

export interface HikeRecorderModule {
  isHikeRecorderSupported(): boolean;
  loadHikeRecorderState(): Promise<HikeRecorderState>;
  startHikeRecording(activeRoutePayload?: WearRoutePayload | null): Promise<HikeRecorderState>;
  pauseHikeRecording(): Promise<HikeRecorderState>;
  resumeHikeRecording(): Promise<HikeRecorderState>;
  stopHikeRecording(): Promise<TrackPoint[]>;
  clearHikeRecorderState(): Promise<void>;
}
