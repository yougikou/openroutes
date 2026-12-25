import type { SendRouteToWatchInput, WearSyncCapabilities, WearSyncResult } from './wearSync';

export const getWearSyncCapabilities = async (): Promise<WearSyncCapabilities> => ({
  supported: false,
  nativeModuleLinked: false,
  platform: 'web',
});

export const sendRouteToWatch = async (input: SendRouteToWatchInput): Promise<WearSyncResult> => ({
  status: 'unavailable',
  routeId: input.routeId,
  tileCount: 0,
  totalTileBytes: 0,
  message: 'Watch sync is available in the iOS and Android apps.',
});
