import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error Node loads TypeScript source directly and requires the extension.
import { shouldAcceptTrackPoint, shouldTriggerOffRouteAlert, summarizeHikeTrack, trackPointsToGeoJson } from '../utils/hikeTracking.ts';
import type { TrackPoint } from '../utils/hikeTracking';

const point = (lat: number, lng: number, timestampMs: number, extras: Partial<TrackPoint> = {}): TrackPoint => ({
  lat,
  lng,
  timestampMs,
  ...extras,
});

test('track point filtering rejects GPS drift under five metres and accepts movement past the threshold', () => {
  const previous = point(0, 0, 1_000);
  assert.equal(shouldAcceptTrackPoint(previous, point(0, 0.00001, 2_000)), false);
  assert.equal(shouldAcceptTrackPoint(previous, point(0, 0.0001, 2_000)), true);
  assert.equal(shouldAcceptTrackPoint(null, point(0, 0, 1_000)), true);
});

test('track point filtering rejects poor accuracy and invalid positions', () => {
  assert.equal(shouldAcceptTrackPoint(null, point(1, 2, 1_000, { accuracyM: 50 })), true);
  assert.equal(shouldAcceptTrackPoint(null, point(1, 2, 1_000, { accuracyM: 50.1 })), false);
  assert.equal(shouldAcceptTrackPoint(null, point(91, 2, 1_000)), false);
  assert.equal(shouldAcceptTrackPoint(null, point(1, Number.NaN, 1_000)), false);
  assert.equal(shouldAcceptTrackPoint(null, point(1, 2, Number.POSITIVE_INFINITY)), false);
});

test('summary calculates distance, positive ascent with two metre noise filtering, and elapsed time', () => {
  const points = [
    point(0, 0, 1_000, { eleM: 100 }),
    point(0, 0.01, 31_000, { eleM: 101.5 }),
    point(0, 0.02, 61_000, { eleM: 106 }),
    point(0, 0.03, 91_000, { eleM: 104 }),
  ];
  const summary = summarizeHikeTrack(points);
  assert.ok(summary.distanceM > 3_330 && summary.distanceM < 3_350);
  assert.equal(summary.elevationGainM, 4.5);
  assert.equal(summary.durationMs, 90_000);
  assert.equal(summary.pointCount, 4);
  assert.equal(summary.isEmpty, false);
});

test('summary handles empty and single-point tracks and clamps reversed duration', () => {
  assert.deepEqual(summarizeHikeTrack([]), {
    pointCount: 0, distanceM: 0, elevationGainM: 0, durationMs: 0, isEmpty: true,
  });
  assert.deepEqual(summarizeHikeTrack([point(1, 2, 5_000, { eleM: 20 })]), {
    pointCount: 1, distanceM: 0, elevationGainM: 0, durationMs: 0, isEmpty: false,
  });
  assert.equal(summarizeHikeTrack([point(1, 2, 5_000), point(1, 2.01, 4_000)]).durationMs, 0);
});

test('GeoJSON track preserves two and three dimensional positions and aligned ISO coordinate times', () => {
  const points = [
    point(35, 139, 1_700_000_000_000, { eleM: 22.5 }),
    point(35.001, 139.002, 1_700_000_005_000),
    point(35.002, 139.004, 1_700_000_010_000, { eleM: 31 }),
  ];
  const result = trackPointsToGeoJson(points, 'Morning hike');
  assert.equal(result.type, 'FeatureCollection');
  assert.equal(result.features.length, 1);
  const feature = result.features[0];
  assert.equal(feature?.geometry?.type, 'LineString');
  if (feature?.geometry?.type !== 'LineString') assert.fail('Expected a LineString');
  assert.deepEqual(feature.geometry.coordinates, [[139, 35, 22.5], [139.002, 35.001], [139.004, 35.002, 31]]);
  assert.deepEqual(feature.properties?.coordTimes, points.map(item => new Date(item.timestampMs).toISOString()));
  assert.equal(feature.properties?.name, 'Morning hike');
});

test('GeoJSON track handles empty and single-point tracks with valid geometry', () => {
  assert.deepEqual(trackPointsToGeoJson([], 'Empty hike').features, []);
  const result = trackPointsToGeoJson([point(35, 139, 1_700_000_000_000)], 'Short hike');
  assert.equal(result.features[0]?.geometry?.type, 'Point');
  assert.deepEqual(result.features[0]?.properties?.coordTimes, ['2023-11-14T22:13:20.000Z']);
});

test('off-route alert allows the first alert and observes the cooldown', () => {
  assert.equal(shouldTriggerOffRouteAlert(null, 100), true);
  assert.equal(shouldTriggerOffRouteAlert(100, 60_099), false);
  assert.equal(shouldTriggerOffRouteAlert(100, 60_100), true);
  assert.equal(shouldTriggerOffRouteAlert(100, 5_100, 5_000), true);
});
