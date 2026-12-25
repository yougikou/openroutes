import test from 'node:test';
import assert from 'node:assert/strict';
import type { FeatureCollection, Geometry, Position } from 'geojson';
import { DOMParser } from '@xmldom/xmldom';
// @ts-expect-error Node loads TypeScript source directly and requires the extension.
import { buildStandardGpx } from '../utils/gpxExport.ts';
// @ts-expect-error Node loads TypeScript source directly and requires the extension.
import { buildWearRoutePayload, computeOffRouteStatus, DEFAULT_MAX_WEAR_PAYLOAD_BYTES, selectWatchTileEntries, wearTileFileName } from '../shared/wearProtocol.ts';

const collection = (features: FeatureCollection['features']): FeatureCollection => ({ type: 'FeatureCollection', features });
const lineRoute = (coordinates: Position[], properties: Record<string, unknown> = {}): FeatureCollection => collection([
  { type: 'Feature', properties, geometry: { type: 'LineString', coordinates } },
]);
const serializedBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

test('buildStandardGpx escapes XML text, writes metadata, elevation, timestamps, and endpoint flags', () => {
  const route = lineRoute([[1, 2, 12.5], [1.01, 2.01, 15]], {
    coordTimes: ['2024-03-01T10:00:00Z', '2024-03-01T10:01:00Z'],
  });
  const xml = buildStandardGpx(route, {
    title: `Rock & <River> "Trail" 'Loop'`,
    description: `A & B < C > D "E" 'F'`,
  });

  assert.match(xml, /xmlns="http:\/\/www\.topografix\.com\/GPX\/1\/1"/);
  assert.match(xml, /creator="OpenRoutes"/);
  assert.match(xml, /<name>Rock &amp; &lt;River&gt; &quot;Trail&quot; &apos;Loop&apos;<\/name>/);
  assert.match(xml, /<desc>A &amp; B &lt; C &gt; D &quot;E&quot; &apos;F&apos;<\/desc>/);
  assert.match(xml, /<ele>12\.5<\/ele>/);
  assert.match(xml, /<time>2024-03-01T10:00:00\.000Z<\/time>/);
  assert.match(xml, /<name>Start<\/name>/);
  assert.match(xml, /<name>Finish<\/name>/);
  assert.equal(new DOMParser().parseFromString(xml, 'application/xml').getElementsByTagName('parsererror').length, 0);
});

test('buildStandardGpx keeps point waypoints and omits synthesized flags when point features exist', () => {
  const route = collection([
    { type: 'Feature', properties: { name: 'Lookout & shelter' }, geometry: { type: 'Point', coordinates: [1, 2, 99] } },
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] } },
  ]);
  const xml = buildStandardGpx(route, { title: 'Route' });
  assert.match(xml, /<wpt lat="2" lon="1"><name>Lookout &amp; shelter<\/name><ele>99<\/ele><\/wpt>/);
  assert.doesNotMatch(xml, /<name>Start<\/name>/);
  assert.doesNotMatch(xml, /<name>Finish<\/name>/);
});

test('buildStandardGpx omits endpoint flags when requested and rejects empty or invalid tracks', () => {
  const valid = lineRoute([[0, 0], [1, 1]]);
  assert.doesNotMatch(buildStandardGpx(valid, { title: 'Route', includeWaypoints: false }), /<wpt\b/);
  for (const route of [collection([]), lineRoute([[Number.NaN, 0], [Number.POSITIVE_INFINITY, 1]])]) {
    assert.throws(() => buildStandardGpx(route, { title: 'Route' }), /zero valid track points/);
  }
});

test('buildStandardGpx converts MultiLineString segments and aligns nested times', () => {
  const route = collection([{
    type: 'Feature',
    properties: { coordTimes: [['2024-01-01T00:00:00Z', '2024-01-01T00:01:00Z'], ['2024-01-01T00:02:00Z', '2024-01-01T00:03:00Z']] },
    geometry: { type: 'MultiLineString', coordinates: [[[0, 0], [1, 1]], [[2, 2, 3], [3, 3]]] },
  }]);
  const xml = buildStandardGpx(route, { title: 'Two parts' });
  assert.equal((xml.match(/<trkseg>/g) ?? []).length, 2);
  assert.equal((xml.match(/<trkpt\b/g) ?? []).length, 4);
  assert.match(xml, /<ele>3<\/ele>/);
  assert.match(xml, /<time>2024-01-01T00:03:00\.000Z<\/time>/);
});

test('buildWearRoutePayload computes route distance, ascent, bounds, endpoints, and bounded waypoints', () => {
  const route = collection([
    { type: 'Feature', properties: { name: 'Ridge' }, geometry: { type: 'Point', coordinates: [0.01, 0.001, 80] } },
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0, 10], [0, 0.01, 30], [0, 0.02, 25]] } },
  ]);
  const payload = buildWearRoutePayload(7, 'Hill route', route, { nowMs: 1234 });
  assert.equal(payload.version, 1);
  assert.equal(payload.routeId, 7);
  assert.equal(payload.updatedAt, 1234);
  assert.ok(payload.totalDistanceM > 2_200 && payload.totalDistanceM < 2_230);
  assert.equal(payload.totalAscentM, 20);
  assert.deepEqual(payload.simplifiedCoords[0], [0, 0, 10]);
  assert.deepEqual(payload.simplifiedCoords.at(-1), [0, 0.02, 25]);
  assert.equal(payload.bounds.south, 0);
  assert.equal(payload.bounds.north, 0.02);
  assert.ok(payload.waypoints.length <= 30);
  assert.ok(payload.waypoints.some(item => item.name === 'Start'));
  assert.ok(payload.waypoints.some(item => item.name === 'Finish'));
  assert.ok(payload.waypoints.some(item => item.name === 'Ridge'));
});

test('buildWearRoutePayload simplifies 5,000 points under 48 KB and preserves exact endpoints', () => {
  const coordinates: Position[] = [];
  for (let index = 0; index < 5_000; index += 1) {
    coordinates.push([12.123456789 + index * 0.00002, 45 + Math.sin(index / 12) * 0.0008, 100 + index % 25]);
  }
  const first = [...coordinates[0]];
  const last = [...coordinates[coordinates.length - 1]];
  const payload = buildWearRoutePayload(12, 'Long track', lineRoute(coordinates));
  assert.ok(serializedBytes(payload) <= DEFAULT_MAX_WEAR_PAYLOAD_BYTES);
  assert.deepEqual(payload.simplifiedCoords[0], first);
  assert.deepEqual(payload.simplifiedCoords.at(-1), last);
  assert.ok(payload.simplifiedCoords.length < coordinates.length);
});

test('buildWearRoutePayload caps source waypoints and handles null or non-finite elevations', () => {
  const waypoints = Array.from({ length: 40 }, (_, index) => ({
    type: 'Feature' as const,
    properties: { name: `Point ${index}` },
    geometry: { type: 'Point' as const, coordinates: [index / 100, 0] as Position },
  }));
  const route = collection([
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0, 10], [0.01, 0, null], [0.02, 0, Number.NaN], [0.03, 0, 40], [0.04, 0, 45]] } },
    ...waypoints,
  ]);
  const payload = buildWearRoutePayload(2, 'Mixed elevations', route);
  assert.equal(payload.totalAscentM, 5);
  assert.ok(payload.waypoints.length <= 30);
  assert.deepEqual(payload.simplifiedCoords[0], [0, 0, 10]);
  assert.deepEqual(payload.simplifiedCoords.at(-1), [0.04, 0, 45]);
  assert.ok(payload.simplifiedCoords.every(coordinate => coordinate.length === 2 || Number.isFinite(coordinate[2])));
});

test('buildWearRoutePayload supports MultiLineString and antimeridian routes, and rejects unusable input', () => {
  const multi = collection([{
    type: 'Feature', properties: {},
    geometry: { type: 'MultiLineString', coordinates: [[[179.9, 10], [180, 10.1]], [[-180, 10.1], [-179.9, 10.2]]] },
  }]);
  const payload = buildWearRoutePayload(4, 'Dateline', multi);
  assert.equal(payload.simplifiedCoords[0][0], 179.9);
  assert.equal(payload.simplifiedCoords.at(-1)?.[0], -179.9);
  assert.ok(Number.isFinite(payload.totalDistanceM));
  assert.throws(() => buildWearRoutePayload(1, 'Empty', collection([])), /usable track geometry/);
  assert.throws(() => buildWearRoutePayload(0, 'Invalid ID', lineRoute([[0, 0], [1, 1]])), /positive integer/);
  assert.throws(() => buildWearRoutePayload(1, 'Tiny budget', lineRoute([[0, 0], [1, 1]]), { maxBytes: 10 }), /cannot fit/);
});

test('computeOffRouteStatus reports distance, route progress, and forward waypoint bearing', () => {
  const route = collection([
    { type: 'Feature', properties: { name: 'Midpoint' }, geometry: { type: 'Point', coordinates: [0.015, 0] } },
    { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[0, 0], [0.02, 0]] } },
  ]);
  const payload = buildWearRoutePayload(5, 'East route', route);
  const onRoute = computeOffRouteStatus(0, 0.01, payload);
  const offRoute = computeOffRouteStatus(0.0011, 0.01, payload);
  const nearStart = computeOffRouteStatus(0, 0.001, payload);
  const nearEnd = computeOffRouteStatus(0, 0.019, payload);

  assert.equal(onRoute.isOffRoute, false);
  assert.ok(onRoute.distanceFromRouteM < 1);
  assert.equal(offRoute.isOffRoute, true);
  assert.ok(offRoute.distanceFromRouteM > 120);
  assert.ok(nearStart.remainingDistanceM! > nearEnd.remainingDistanceM!);
  assert.ok(nearStart.remainingDistanceM! > 1_900);
  assert.ok(nearEnd.remainingDistanceM! < 200);
  assert.equal(nearStart.nextWaypointIndex, payload.waypoints.findIndex(item => item.name === 'Midpoint'));
  assert.ok(nearStart.distanceToNextWaypointM! > 0);
  assert.ok(nearStart.bearingToNextWaypointDeg! >= 0 && nearStart.bearingToNextWaypointDeg! <= 360);
});

test('selectWatchTileEntries prioritizes lower zoom, deduplicates, and enforces tile and byte budgets', () => {
  const manifest = selectWatchTileEntries(42, [
    { z: 16, x: 1, y: 1, sizeBytes: 100 }, // excluded (> maxZoom 15)
    { z: 15, x: 10, y: 10, sizeBytes: 600 },
    { z: 14, x: 5, y: 5, sizeBytes: 400 },
    { z: 14, x: 5, y: 5, sizeBytes: 400 }, // duplicate
    { z: 15, x: 10, y: 11, sizeBytes: 500 },
    { z: 15, x: 11, y: 11, sizeBytes: 200 },
    { z: 14, x: 6, y: 5, sizeBytes: 0 }, // invalid empty tile
    { z: 14, x: 999_999, y: 5, sizeBytes: 100 }, // out of range
  ], { maxTiles: 3, maxBytes: 1100 });

  assert.equal(manifest.version, 1);
  assert.equal(manifest.routeId, 42);
  assert.equal(manifest.minZoom, 14);
  assert.equal(manifest.maxZoom, 15);
  assert.deepEqual(
    manifest.tiles.map((tile: { fileName: string }) => tile.fileName),
    [wearTileFileName(14, 5, 5), wearTileFileName(15, 10, 10)],
  );
  assert.equal(manifest.totalBytes, 1000);
  assert.throws(() => selectWatchTileEntries(0, []), /positive integer/);
  assert.throws(() => selectWatchTileEntries(1, [], { minZoom: 15, maxZoom: 14 }), /zoom range/);
});
