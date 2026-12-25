import assert from 'node:assert/strict';
import test from 'node:test';
// @ts-expect-error Node loads TypeScript source directly and requires the extension.
import { COVER_COMPRESSION_STEPS, DEFAULT_COVER_TARGET_BYTES, computeResizeTarget, estimateBase64ByteSize, formatImageSize } from '../utils/imageCompression.ts';

test('estimateBase64ByteSize handles padding, data URLs, and whitespace', () => {
  assert.equal(estimateBase64ByteSize(''), 0);
  assert.equal(estimateBase64ByteSize('YQ=='), 1);
  assert.equal(estimateBase64ByteSize('YWI='), 2);
  assert.equal(estimateBase64ByteSize('YWJj'), 3);
  assert.equal(estimateBase64ByteSize('data:image/jpeg;base64,YWJj\nYQ=='), 4);
});

test('computeResizeTarget scales down only when exceeding maxDimension and preserves orientation', () => {
  assert.deepEqual(computeResizeTarget(4000, 3000, 1280), { width: 1280 });
  assert.deepEqual(computeResizeTarget(2000, 3000, 1280), { height: 1280 });
  assert.deepEqual(computeResizeTarget(1672, 941, 1024), { width: 1024 });
  assert.equal(computeResizeTarget(1280, 960, 1280), null);
  assert.equal(computeResizeTarget(800, 600, 1280), null);
  assert.equal(computeResizeTarget(0, 1000, 1280), null);
  assert.equal(computeResizeTarget(undefined, null, 1280), null);
});

test('COVER_COMPRESSION_STEPS strictly tighten dimensions and quality toward target budget', () => {
  assert.ok(DEFAULT_COVER_TARGET_BYTES > 0 && DEFAULT_COVER_TARGET_BYTES <= 512 * 1024);
  assert.ok(COVER_COMPRESSION_STEPS.length >= 2);
  for (let i = 1; i < COVER_COMPRESSION_STEPS.length; i += 1) {
    assert.ok(COVER_COMPRESSION_STEPS[i].maxDimension < COVER_COMPRESSION_STEPS[i - 1].maxDimension);
    assert.ok(COVER_COMPRESSION_STEPS[i].quality < COVER_COMPRESSION_STEPS[i - 1].quality);
  }
});

test('formatImageSize formats KB and MB cleanly', () => {
  assert.equal(formatImageSize(0), '0 KB');
  assert.equal(formatImageSize(200), '1 KB');
  assert.equal(formatImageSize(291 * 1024), '291 KB');
  assert.equal(formatImageSize(1.5 * 1024 * 1024), '1.5 MB');
});
