import test from "node:test";
import assert from "node:assert/strict";
import type { FeatureCollection, Geometry, Position } from "geojson";
import { DOMParser } from "@xmldom/xmldom";
// @ts-expect-error Node loads TypeScript source directly and requires the extension.
import * as geo from "../components/apis/GeoDataAPI.ts";

const data = (geometry?: Geometry, properties = {}): FeatureCollection => ({
  type: "FeatureCollection",
  features: geometry === undefined ? [] : [{ type: "Feature", geometry, properties }],
});
const line = (coordinates: Position[]): Geometry => ({ type: "LineString", coordinates });
const a = [0, 0], b = [1, 0];
const start = "2024-02-29T01:00:00Z", end = "2024-02-29T03:00:00Z";
const invalid = [null, undefined, false, 0, {}, "", " ", "bad", "9999-99-99", "2024-02-30"];
const badPoints = [[NaN, 0], [Infinity, 1], [181, 0], [-181, 0], [0, 91], [0, -91], []];

test("record date prefers timestamps and never serializes geometry", () => {
  const route = data(line([a, b]), { name: "2000-01-01", time: "2020-01-01", coordTimes: [invalid, [start]] });
  Object.defineProperty(route, "toJSON", { value: () => assert.fail() });
  assert.equal(geo.extractRecordDate(route)?.toISOString(), "2024-02-29T00:00:00.000Z");
  assert.equal(geo.extractRecordDate(data(null, { time: end }))?.getUTCDate(), 29);
  assert.equal(geo.extractRecordDate(data(null, { name: "2024-02-30 hike 2024-03-01" }))?.getUTCMonth(), 2);
  assert.equal(geo.extractRecordDate(data(null, { coordTimes: invalid, time: "2024-02-30" })), null);
  assert.equal(geo.extractRecordDate(data()), null);
  assert.equal(geo.extractRecordDate({ type: "FeatureCollection", features: null } as unknown as FeatureCollection), null);
});

test("GPX metadata dates support prefixed tags and reject invalid values", () => {
  const prefixed = new DOMParser().parseFromString(
    `<g:gpx xmlns:g="http://www.topografix.com/GPX/1/1"><g:metadata><g:time>${start}</g:time></g:metadata></g:gpx>`,
    "text/xml",
  );
  const invalid = new DOMParser().parseFromString(
    "<gpx><metadata><time>2024-02-30T01:00:00Z</time></metadata></gpx>",
    "text/xml",
  );
  assert.equal(geo.extractGpxMetadataDate(prefixed as unknown as Document)?.toISOString(), new Date(start).toISOString());
  assert.equal(geo.extractGpxMetadataDate(invalid as unknown as Document), null);
});

test("duration ignores invalid values and handles unsorted and nested timestamps", () => {
  const timed = (coordTimes: unknown[]) => geo.calculateDuration(data(line([a, b]), { coordTimes }));
  assert.equal(timed([...invalid, end, start]), 2);
  assert.equal(timed([...invalid, end]), null);
  assert.equal(timed([start, start]), null);
  assert.equal(timed([start, "2024-02-29T01:00:01Z"]), 0.1);
  const multi = data({ type: "MultiLineString", coordinates: [[a,b], [b,a]] },
    { coordTimes: [[null, start], [], [end, ...invalid]] });
  assert.equal(geo.calculateDuration(multi), 2);
});

test("MultiLineString cleanup leaves timestamps empty for a segment without coordTimes", () => {
  const route = data(
    { type: "MultiLineString", coordinates: [[a, b], [b, a]] },
    { coordTimes: [[start, end]] },
  );
  const fixed = geo.validateAndFixGeoJson(route);
  assert.deepEqual(fixed.features[0].properties.coordTimes, [[start, end], []]);
  assert.equal(geo.calculateDuration(fixed), 2);
});

test("empty or invalid tracks have no usable geometry", () => {
  for (const route of [data(), data(null), data(line([])), data(line(badPoints)),
    data({ type: "GeometryCollection", geometries: [] })]) {
    assert.equal(geo.calculateDistance(route), 0);
    assert.deepEqual(geo.getStartEndPoint(route), { start_point: null, end_point: null });
    assert.deepEqual(geo.validateAndFixGeoJson(route).features, []);
  }
  const single = data(line([a]));
  assert.equal(geo.calculateDistance(single), 0);
  assert.deepEqual(geo.getStartEndPoint(single), { start_point: a, end_point: a });
  assert.equal(geo.validateAndFixGeoJson(single).features.length, 0);
});

test("collections skip empty segments, invalid edges and gaps", () => {
  const c = [180, 90], d = [-180, -90];
  const route = data({ type: "GeometryCollection", geometries: [
    { type: "MultiLineString", coordinates: [[], [...badPoints, a, b], [c, c], []] },
    line([d, d, ...badPoints]),
  ] });
  assert.equal(geo.calculateDistance(route), 111.2);
  assert.deepEqual(geo.getStartEndPoint(route), { start_point: a, end_point: d });
  const fixed = geo.validateAndFixGeoJson(route);
  assert.deepEqual(fixed.features.map(f => f.geometry), [
    { type: "MultiLineString", coordinates: [[a,b], [c,c]] }, line([d,d]),
  ]);
});

test("coordinate cleanup keeps timestamps aligned and converts over 50 valid points", () => {
  const route = data(line([a, [181, 0], b]), { coordTimes: [start, null, end] });
  assert.deepEqual(geo.validateAndFixGeoJson(route).features[0].properties.coordTimes, [start, end]);
  const points = data({ type: "Point", coordinates: a }, { time: start });
  points.features = Array(50).fill(points.features[0]);
  points.features.push(...data({ type: "Point", coordinates: [0,91] }).features);
  assert.equal(geo.validateAndFixGeoJson(points).features.length, 50);
  points.features.push(points.features[0]);
  const track = geo.validateAndFixGeoJson(points).features[0];
  assert.equal(track.geometry.type, "LineString");
  assert.equal(track.properties.coordTimes.length, 51);
});

test("coordinate cleanup keeps valid 3D points and drops invalid elevations", () => {
  for (const elevation of [null, NaN]) {
    const coordinates = [[0, 0, elevation], [1, 0, elevation]] as unknown as Position[];
    const fixed = geo.validateAndFixGeoJson(data(line(coordinates)));
    assert.deepEqual((fixed.features[0].geometry as { coordinates: Position[] }).coordinates, [a, b]);
    assert.equal(geo.calculateDistance(fixed), 111.2);
  }
});

test("estimates use route speeds, walking fallback and minimum duration", () => {
  for (const km of [0, -1, NaN, Infinity]) assert.equal(geo.estimateDurationFromDistance(km, null), null);
  assert.equal(geo.estimateDurationFromDistance(6, "hiking"), 2);
  assert.equal(geo.estimateDurationFromDistance(6, "walking"), 1.5);
  assert.equal(geo.estimateDurationFromDistance(6, null), 1.5);
  assert.equal(geo.estimateDurationFromDistance(6, "cycling"), 0.4);
  assert.equal(geo.estimateDurationFromDistance(0.01, null), 0.1);
});
