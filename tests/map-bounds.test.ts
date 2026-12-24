import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error Node loads TypeScript source directly and requires the extension.
import { computeBoundsCamera } from '../utils/mapBounds.ts';

test('fits a typical trail bounds at street/hiking zoom rather than world view', () => {
  const camera = computeBoundsCamera(
    [139.55, 35.62, 139.62, 35.67],
    390,
    844,
    { top: 100, right: 40, bottom: 180, left: 40 },
    15,
  );
  assert.ok(camera.center[0] > 139.54 && camera.center[0] < 139.63);
  assert.ok(camera.center[1] > 35.60 && camera.center[1] < 35.68);
  assert.ok(camera.zoom >= 11 && camera.zoom <= 15, `expected trail zoom, got ${camera.zoom}`);
});

test('fits Japan route extent respecting maxZoom=8', () => {
  const camera = computeBoundsCamera(
    [130.0, 31.0, 145.0, 44.0],
    390,
    844,
    { top: 70, right: 54, bottom: 120, left: 54 },
    8,
  );
  assert.ok(camera.center[0] > 134 && camera.center[0] < 141);
  assert.ok(camera.center[1] > 35 && camera.center[1] < 41);
  assert.ok(camera.zoom >= 3 && camera.zoom <= 8, `expected regional zoom, got ${camera.zoom}`);
});

test('handles single-point degenerate bounds safely using maxZoom', () => {
  const camera = computeBoundsCamera([139.7, 35.68, 139.7, 35.68], 390, 844, {}, 14);
  assert.equal(camera.zoom, 14);
  assert.ok(Math.abs(camera.center[0] - 139.7) < 1e-4);
  assert.ok(Math.abs(camera.center[1] - 35.68) < 1e-4);
});

test('clamps invalid coordinates cleanly to minZoom', () => {
  const camera = computeBoundsCamera([NaN, 35, 139, 36], 390, 844, {}, 15, 2);
  assert.equal(camera.zoom, 2);
  assert.ok(Number.isFinite(camera.center[0]) && Number.isFinite(camera.center[1]));
});
