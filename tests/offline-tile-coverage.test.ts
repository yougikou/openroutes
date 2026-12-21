import test from 'node:test';
import assert from 'node:assert/strict';
import type { FeatureCollection, Geometry } from 'geojson';
// @ts-expect-error TS5097: Node needs the explicit extension for native TypeScript tests.
import { getCorridorTileUrls as tiles, tileBoundsLatLng, tileCacheKey } from '../utils/offlineTileCoverage.ts';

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
