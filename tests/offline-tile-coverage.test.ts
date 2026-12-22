import test from 'node:test';
import assert from 'node:assert/strict';
import type { FeatureCollection, Geometry } from 'geojson';
// @ts-expect-error TS5097: Node needs the explicit extension for native TypeScript tests.
import { computeTileCacheExpiryMs, findNearestMissingTile, getCorridorTileUrls as tiles, isTileCacheStale, parseOsmTileCoords, pickNextIncompleteLevel, summarizeOfflineLevels, tileBoundsLatLng, tileCacheKey } from '../utils/offlineTileCoverage.ts';

const route = (geometry: Geometry): FeatureCollection => ({
  type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry }],
});
const line = (coordinates: number[][]) => route({ type: 'LineString', coordinates });
const path = [[0, 0], [0.01, 0]];
const zoom = { minZoom: 12, maxZoom: 12 };

test('normal route covers four tiles around the origin', () => {
  const result = tiles(line(path), zoom);
  assert.deepEqual(result.map(t => [t.x, t.y]), [
    [2047, 2047], [2048, 2047], [2047, 2048], [2048, 2048],
  ]);
  assert.equal(result[0].url, 'https://tile.openstreetmap.org/12/2047/2047.png');
});

test('crossings stay at both world edges in either direction', () => {
  for (const x of [179.99, -179.99, 180]) {
    const result = tiles(line([[x, 0], [-x, 0.01]]), { ...zoom, maxTiles: 8 });
    assert.deepEqual(new Set(result.map(t => t.x)), new Set([0, 4095]));
  }
});

test('missing features and point-only routes have no track', () => {
  for (const features of [undefined, {}, [], route({ type: 'Point', coordinates: [0, 0] }).features]) {
    assert.throws(() => tiles({ type: 'FeatureCollection', features } as FeatureCollection, zoom), /usable LineString/);
  }
});

test('nested multipart lines cover both segments without duplicates', () => {
  const other = [[2, 2], [2.01, 2]];
  const mixed = route({ type: 'GeometryCollection', geometries: [
    { type: 'MultiLineString', coordinates: [path, other, path] },
  ] });
  const urls = tiles(mixed, zoom).map(t => t.url);
  assert.deepEqual(urls.sort(), [line(path), line(other)].flatMap(r => tiles(r, zoom).map(t => t.url)).sort());
});

test('tile budget is enforced', () => {
  assert.throws(() => tiles(line(path), { ...zoom, maxTiles: 1 }), RangeError);
});

test('invalid options are rejected', () => {
  for (const invalid of [{ minZoom: -1 }, { maxZoom: 23 }, { minZoom: 13 }, { maxZoom: 12.5 },
    { corridorRadiusMeters: Infinity }, { corridorRadiusMeters: 0 }, { maxTiles: 0 }]) {
    assert.throws(() => tiles(line(path), { ...zoom, ...invalid }), RangeError);
  }
  assert.throws(() => tiles(line(path), { ...zoom, tileUrlTemplate: '{z}' }), /tileUrlTemplate/);
});

test('polar tracks clamp to the outer rows', () => {
  for (const lat of [90, -90]) {
    const result = tiles(line([[0, lat], [0.01, lat]]), zoom);
    assert.deepEqual(new Set(result.map(t => t.y)), new Set([lat > 0 ? 0 : 4095]));
  }
});

test('invalid coordinates cannot create a segment', () => {
  for (const p of [[Infinity, 0], [0, NaN], [181, 0], [0, -91], null]) {
    assert.throws(() => tiles(line([[0, 0], p]), zoom), /usable LineString/);
  }
});

test('non-finite or null elevation values do not invalidate horizontal coordinates', () => {
  const withElevation = line([[0, 0, Number.NaN], [0.01, 0, null] as any]);
  assert.deepEqual(tiles(withElevation, zoom), tiles(line(path), zoom));
});

test('tileBoundsLatLng returns the world bounds at z0 and standard tile bounds', () => {
  const world = tileBoundsLatLng(0, 0, 0);
  assert.ok(Math.abs(world[0][0] - -85.0511287798066) < 1e-10);
  assert.equal(world[0][1], -180);
  assert.ok(Math.abs(world[1][0] - 85.0511287798066) < 1e-10);
  assert.equal(world[1][1], 180);

  const easternNorthTile = tileBoundsLatLng(1, 0, 1);
  assert.ok(Math.abs(easternNorthTile[0][0]) < 1e-10);
  assert.equal(easternNorthTile[0][1], 0);
  assert.ok(Math.abs(easternNorthTile[1][0] - 85.0511287798066) < 1e-10);
  assert.equal(easternNorthTile[1][1], 180);
});

test('tileBoundsLatLng protects tile matrix boundaries and rejects invalid zoom', () => {
  assert.deepEqual(tileBoundsLatLng(-10, -1, 1), tileBoundsLatLng(0, 0, 1));
  assert.deepEqual(tileBoundsLatLng(8, 8, 1), tileBoundsLatLng(1, 1, 1));
  assert.throws(() => tileBoundsLatLng(0, 0, -1), RangeError);
  assert.throws(() => tileBoundsLatLng(0, 0, 23), RangeError);
  assert.throws(() => tileBoundsLatLng(Number.NaN, 0, 1), RangeError);
});

test('tileCacheKey uses the zoom, x, y path format', () => {
  assert.equal(tileCacheKey(15, 16384, 10892), '15/16384/10892');
});

test('parseOsmTileCoords accepts canonical and a/b/c OSM tile URLs with query strings and fragments', () => {
  assert.deepEqual(parseOsmTileCoords('https://tile.openstreetmap.org/12/2047/2048.png'), { z: 12, x: 2047, y: 2048 });
  for (const subdomain of ['a', 'b', 'c']) {
    assert.deepEqual(
      parseOsmTileCoords(`https://${subdomain}.tile.openstreetmap.org/0/0/0.png?token=ignored#tile`),
      { z: 0, x: 0, y: 0 },
    );
  }
});

test('parseOsmTileCoords rejects non-OSM URLs, invalid paths, and out-of-range tile coordinates', () => {
  for (const url of [
    'http://tile.openstreetmap.org/1/0/0.png',
    'https://example.com/1/0/0.png',
    'https://d.tile.openstreetmap.org/1/0/0.png',
    'https://tile.openstreetmap.org/1/0/0.jpg',
    'https://tile.openstreetmap.org/1/0/0.png/extra',
    'https://tile.openstreetmap.org/1.5/0/0.png',
    'https://tile.openstreetmap.org/23/0/0.png',
    'https://tile.openstreetmap.org/1/2/0.png',
    'https://tile.openstreetmap.org/1/0/2.png',
    'not a URL',
  ]) {
    assert.equal(parseOsmTileCoords(url), null, url);
  }
});

test('summarizeOfflineLevels orders levels and counts cached, remaining, percent, and completion', () => {
  const plan = [
    { x: 1, y: 1, z: 14, url: '' },
    { x: 2, y: 1, z: 14, url: '' },
    { x: 1, y: 1, z: 16, url: '' },
  ];
  const summary = summarizeOfflineLevels(plan, new Set([tileCacheKey(14, 1, 1)]));
  assert.deepEqual(summary, [
    { zoom: 14, total: 2, cached: 1, remaining: 1, percent: 50, complete: false },
    { zoom: 15, total: 0, cached: 0, remaining: 0, percent: 100, complete: true },
    { zoom: 16, total: 1, cached: 0, remaining: 1, percent: 0, complete: false },
  ]);
});

test('findNearestMissingTile picks the nearest missing tile by normal distance', () => {
  const localTiles = [
    { x: 120, y: 128, z: 8, url: 'near' },
    { x: 130, y: 128, z: 8, url: 'far' },
  ];
  const [[south, west], [north, east]] = tileBoundsLatLng(120, 128, 8);
  assert.equal(findNearestMissingTile(localTiles, new Set(), 8, (south + north) / 2, (west + east) / 2)?.url, 'near');
});

test('findNearestMissingTile wraps distance at the antimeridian and returns null when complete', () => {
  const tilesAtZoom = [
    { x: 0, y: 128, z: 8, url: 'west' },
    { x: 255, y: 128, z: 8, url: 'east' },
    { x: 80, y: 128, z: 8, url: 'far' },
  ];
  assert.equal(findNearestMissingTile(tilesAtZoom, new Set(), 8, 0, 179.9)?.url, 'east');
  assert.equal(findNearestMissingTile(tilesAtZoom, new Set(), 8, 0, -179.9)?.url, 'west');
  const closerCached = new Set([tileCacheKey(8, 255, 128)]);
  assert.equal(findNearestMissingTile(tilesAtZoom, closerCached, 8, 0, 179.9)?.url, 'west');
  assert.equal(findNearestMissingTile(tilesAtZoom, new Set(tilesAtZoom.map(tile => tileCacheKey(tile.z, tile.x, tile.y))), 8, 0, 0), null);
});

test('pickNextIncompleteLevel stays on current zoom, then chooses the lowest remaining level', () => {
  const levels = summarizeOfflineLevels([
    { x: 1, y: 1, z: 13, url: '' },
    { x: 1, y: 1, z: 14, url: '' },
    { x: 2, y: 1, z: 14, url: '' },
  ], new Set([tileCacheKey(13, 1, 1)]));
  assert.equal(pickNextIncompleteLevel(levels, 14)?.zoom, 14);
  assert.equal(pickNextIncompleteLevel(levels, 13)?.zoom, 14);
  assert.equal(pickNextIncompleteLevel(levels.map(level => ({ ...level, cached: level.total, remaining: 0, percent: 100, complete: true })), 13), null);
});

test('computeTileCacheExpiryMs includes OSM stale-while-revalidate after old max-age', () => {
  const nowMs = Date.parse('Mon, 21 Dec 2026 23:01:15 GMT');
  const expiry = computeTileCacheExpiryMs({
    cacheControl: 'max-age=12767, stale-while-revalidate=604800, stale-if-error=604800',
    date: 'Mon, 21 Dec 2026 23:01:15 GMT',
    age: '171894',
    expires: 'Thu, 10 Dec 2026 16:10:42 GMT',
  }, nowMs);

  assert.ok(expiry > nowMs);
  assert.equal(Math.round((expiry - nowMs) / 1000), 445_673);
});

test('computeTileCacheExpiryMs caps fresh OSM freshness at seven days', () => {
  const nowMs = Date.parse('Mon, 21 Dec 2026 23:01:15 GMT');
  const defaultAgeMs = 7 * 24 * 60 * 60 * 1000;
  const expiry = computeTileCacheExpiryMs({
    cacheControl: 'max-age=14343, stale-while-revalidate=604800',
    date: 'Mon, 21 Dec 2026 23:01:15 GMT',
    age: '0',
  }, nowMs, defaultAgeMs);

  assert.equal(expiry, nowMs + defaultAgeMs);
});

test('computeTileCacheExpiryMs expires max-age responses without stale-while-revalidate', () => {
  const nowMs = Date.parse('Mon, 21 Dec 2026 23:01:15 GMT');
  const expiry = computeTileCacheExpiryMs({
    cacheControl: 'max-age=12767',
    date: 'Mon, 21 Dec 2026 23:01:15 GMT',
    age: '171894',
  }, nowMs);

  assert.equal(expiry, nowMs);
});

test('computeTileCacheExpiryMs rejects no-store while keeping no-cache tiles eligible', () => {
  assert.equal(computeTileCacheExpiryMs({ cacheControl: 'public, no-store' }, 1234), 0);
  assert.equal(computeTileCacheExpiryMs({ cacheControl: 'no-cache' }, 1234), 1234 + 7 * 24 * 60 * 60 * 1000);
});

test('computeTileCacheExpiryMs honors expires when max-age is absent', () => {
  const expired = Date.parse('Thu, 10 Dec 2026 16:10:42 GMT');
  assert.equal(computeTileCacheExpiryMs({ expires: 'Thu, 10 Dec 2026 16:10:42 GMT' }, Date.now()), expired);
});

test('computeTileCacheExpiryMs defaults to seven days when headers are missing', () => {
  const nowMs = 1234;
  const defaultAgeMs = 7 * 24 * 60 * 60 * 1000;
  assert.equal(computeTileCacheExpiryMs({}, nowMs), nowMs + defaultAgeMs);
});

test('computeTileCacheExpiryMs starts a fresh seven-day window at local cache time', () => {
  const cachedAt = 1_798_000_000_000;
  const defaultAgeMs = 7 * 24 * 60 * 60 * 1000;
  assert.equal(computeTileCacheExpiryMs({
    cacheControl: 'max-age=10, no-cache',
    date: 'Thu, 10 Dec 2026 16:10:42 GMT',
    age: '999999',
    expires: 'Thu, 10 Dec 2026 16:10:42 GMT',
    cachedAt: String(cachedAt),
  }, cachedAt + 1, defaultAgeMs), cachedAt + defaultAgeMs);
});

test('tiles older than seven days are flagged stale without invalidating their cache entry', () => {
  const defaultAgeMs = 7 * 24 * 60 * 60 * 1000;
  const nowMs = 1_798_000_000_000;
  const cachedAt = nowMs - defaultAgeMs - 1;
  const headers = { cachedAt: String(cachedAt) };

  assert.ok(computeTileCacheExpiryMs(headers, nowMs, defaultAgeMs) < nowMs);
  assert.equal(isTileCacheStale(headers, nowMs, defaultAgeMs), true);
  assert.equal(isTileCacheStale({ cachedAt: String(nowMs - defaultAgeMs + 1) }, nowMs, defaultAgeMs), false);
  assert.equal(isTileCacheStale({ cacheControl: 'no-store', cachedAt: String(cachedAt) }, nowMs, defaultAgeMs), false);
});
