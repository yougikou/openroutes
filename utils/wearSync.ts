import type { FeatureCollection } from 'geojson';

export type WearSyncStatus = 'sent' | 'unavailable' | 'not_paired' | 'error';

export interface WearSyncCapabilities {
  supported: boolean;
  nativeModuleLinked: boolean;
  platform: 'ios' | 'android' | 'web';
}

export interface WearSyncResult {
  status: WearSyncStatus;
  routeId: number;
  tileCount: number;
  totalTileBytes: number;
  message?: string;
}

export interface SendRouteToWatchInput {
  routeId: number;
  title: string;
  geojson: FeatureCollection;
}

export declare function getWearSyncCapabilities(): Promise<WearSyncCapabilities>;
export declare function sendRouteToWatch(input: SendRouteToWatchInput): Promise<WearSyncResult>;
