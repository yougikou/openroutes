import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

const REGISTRY_KEY = 'offline_tile_urls_by_route';
const TILE_CACHE_NAME = 'osm-tiles';

type Registry = Record<string, string[]>;

export interface OfflineTileRemovalResult {
  /** Number of cached responses deleted. */
  deleted: number;
  /** Number of this route's tile URLs still referenced by another saved route. */
  retained: number;
  /** True when the registry was unreadable, so no cache entries were deleted. */
  registryUnreadable?: boolean;
}

let registryQueue: Promise<void> = Promise.resolve();

const withRegistryLock = async <T>(operation: () => Promise<T>): Promise<T> => {
  const result = registryQueue.then(operation, operation);
  registryQueue = result.then(() => undefined, () => undefined);
  return result;
};

const cacheIdentity = (value: string): string | null => {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' ||
        (url.hostname !== 'tile.openstreetmap.org' && !/^[abc]\.tile\.openstreetmap\.org$/.test(url.hostname))) {
      return null;
    }
    // The service worker looks up tile responses with ignoreSearch=true.
    // Use that same identity when deciding whether another route still needs a tile.
    url.hostname = 'tile.openstreetmap.org';
    url.search = '';
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
};

const normalizeTileUrls = (urls: string[]): string[] => {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const value of urls) {
    if (typeof value !== 'string') continue;
    const identity = cacheIdentity(value);
    if (!identity || seen.has(identity)) continue;
    seen.add(identity);
    normalized.push(value);
  }

  return normalized;
};

const readRegistry = async (): Promise<Registry | null> => {
  try {
    const raw = await AsyncStorage.getItem(REGISTRY_KEY);
    if (raw === null) return {};

    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;

    const registry: Registry = {};
    for (const [routeId, value] of Object.entries(parsed)) {
      if (!Array.isArray(value) || value.some((url) => typeof url !== 'string')) return null;
      registry[routeId] = normalizeTileUrls(value);
    }
    return registry;
  } catch {
    return null;
  }
};

const writeRegistry = async (registry: Registry): Promise<void> => {
  await AsyncStorage.setItem(REGISTRY_KEY, JSON.stringify(registry));
};

const deleteUnreferencedTiles = async (
  tileUrls: string[],
  registryAfterWrite: Registry,
): Promise<OfflineTileRemovalResult> => {
  const candidates = new Map<string, string>();
  for (const url of tileUrls) {
    const identity = cacheIdentity(url);
    if (identity) candidates.set(identity, url);
  }

  const stillReferenced = new Set<string>();
  for (const urls of Object.values(registryAfterWrite)) {
    for (const url of urls) {
      const identity = cacheIdentity(url);
      if (identity) stillReferenced.add(identity);
    }
  }

  const deletable = [...candidates.entries()].filter(([identity]) => !stillReferenced.has(identity));
  const retained = candidates.size - deletable.length;
  if (deletable.length === 0 || Platform.OS !== 'web' || typeof caches === 'undefined') {
    return { deleted: 0, retained };
  }

  try {
    const cache = await caches.open(TILE_CACHE_NAME);
    let deleted = 0;
    for (const [, url] of deletable) {
      const canonical = new URL(url);
      canonical.hostname = 'tile.openstreetmap.org';
      const hosts = ['tile.openstreetmap.org', 'a.tile.openstreetmap.org', 'b.tile.openstreetmap.org', 'c.tile.openstreetmap.org'];
      let removed = false;
      for (const hostname of hosts) {
        const variant = new URL(canonical);
        variant.hostname = hostname;
        removed = (await cache.delete(variant.toString(), { ignoreSearch: true })) || removed;
      }
      if (removed) deleted += 1;
    }
    return { deleted, retained };
  } catch (error) {
    console.warn('Could not remove unused offline map tiles:', error);
    return { deleted: 0, retained };
  }
};

/** Replace the tile references associated with an offline route. */
export const replaceOfflineTileRefs = async (routeId: number, tileUrls: string[]): Promise<void> => {
  if (!Number.isSafeInteger(routeId) || routeId < 1) {
    throw new Error('A valid route ID is required to save offline tile references.');
  }

  await withRegistryLock(async () => {
    const registry = await readRegistry();
    if (!registry) {
      throw new Error('The offline tile registry is unreadable; refusing to overwrite saved tile references.');
    }
    const routeKey = String(routeId);
    const previousUrls = registry[routeKey] || [];
    registry[routeKey] = normalizeTileUrls(tileUrls);
    await writeRegistry(registry);
    // Delete only after the updated reference set has been persisted successfully.
    await deleteUnreferencedTiles(previousUrls, registry);
  });
};

/**
 * Remove a route's references and delete tiles that no other saved route uses.
 * If there are no references (or the registry is corrupt), leave the tile cache intact.
 */
export const removeOfflineTileRefs = async (routeId: number): Promise<OfflineTileRemovalResult> => {
  if (!Number.isSafeInteger(routeId) || routeId < 1) {
    return { deleted: 0, retained: 0 };
  }

  return withRegistryLock(async () => {
    const registry = await readRegistry();
    if (!registry) return { deleted: 0, retained: 0, registryUnreadable: true };

    const routeKey = String(routeId);
    const routeUrls = registry[routeKey];
    if (!routeUrls || routeUrls.length === 0) {
      delete registry[routeKey];
      await writeRegistry(registry);
      return { deleted: 0, retained: 0 };
    }

    delete registry[routeKey];
    await writeRegistry(registry);

    return deleteUnreferencedTiles(routeUrls, registry);
  });
};
