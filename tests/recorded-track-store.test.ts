import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error Node loads TypeScript source directly and requires the extension.
import { buildRecordedTrackRecord, sortRecordedTracks } from '../utils/recordedTrackMeta.ts';
import type { RecordedTrackMeta } from '../utils/recordedTrackMeta.ts';

test('buildRecordedTrackRecord creates metadata, GeoJSON, and byte size for valid points', () => {
  const result = buildRecordedTrackRecord(
    {
      title: '  Mount Takao  ',
      points: [
        { lat: 35.625, lng: 139.243, eleM: 200, timestampMs: 1_000 },
        { lat: 35.626, lng: 139.244, eleM: 215, timestampMs: 61_000 },
      ],
      durationMs: 60_000,
      referenceRouteId: 42,
      referenceRouteTitle: 'Takao Trail 1',
    },
    'trk_test_1',
  );

  assert.equal(result.meta.id, 'trk_test_1');
  assert.equal(result.meta.title, 'Mount Takao');
  assert.equal(result.meta.pointCount, 2);
  assert.equal(result.meta.durationMs, 60_000);
  assert.equal(result.meta.elevationGainM, 15);
  assert.equal(result.meta.referenceRouteId, 42);
  assert.equal(result.meta.referenceRouteTitle, 'Takao Trail 1');
  assert.ok(result.meta.distanceM > 100);
  assert.ok(result.meta.sizeBytes > 0);
  assert.equal(result.geojson.type, 'FeatureCollection');
  assert.equal(result.geojson.features.length, 1);
  assert.equal(result.geojson.features[0]?.geometry?.type, 'LineString');
});

test('buildRecordedTrackRecord rejects fewer than two points', () => {
  assert.throws(() =>
    buildRecordedTrackRecord(
      {
        title: 'Short',
        points: [{ lat: 35.625, lng: 139.243, timestampMs: 1_000 }],
      },
      'trk_short',
    ),
  );
});

test('sortRecordedTracks orders newest tracks first without mutating input', () => {
  const input: RecordedTrackMeta[] = [
    { id: 'old', title: 'Old', recordedAtMs: 100, distanceM: 0, elevationGainM: 0, durationMs: 0, pointCount: 2, sizeBytes: 10 },
    { id: 'new', title: 'New', recordedAtMs: 300, distanceM: 0, elevationGainM: 0, durationMs: 0, pointCount: 2, sizeBytes: 10 },
    { id: 'mid', title: 'Mid', recordedAtMs: 200, distanceM: 0, elevationGainM: 0, durationMs: 0, pointCount: 2, sizeBytes: 10 },
  ];
  const sorted = sortRecordedTracks(input);
  assert.deepEqual(sorted.map((item) => item.id), ['new', 'mid', 'old']);
  assert.deepEqual(input.map((item) => item.id), ['old', 'new', 'mid']);
});
