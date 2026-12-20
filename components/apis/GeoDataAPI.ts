import * as turf from '@turf/turf';
import type { Feature, FeatureCollection, Geometry, LineString, Point, Position } from 'geojson';

export type RouteType = 'hiking' | 'walking' | 'cycling' | null;

// Simple average travel speeds used only for a clearly labeled, editable estimate.
const AVERAGE_SPEED_KMH: Record<Exclude<RouteType, null>, number> = {
  hiking: 3,
  walking: 4,
  cycling: 15,
};

export const estimateDurationFromDistance = (distanceKm: number, routeType: RouteType): number | null => {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return null;

  const averageSpeed = routeType ? AVERAGE_SPEED_KMH[routeType] : AVERAGE_SPEED_KMH.walking;
  const roundedHours = Math.round((distanceKm / averageSpeed) * 10) / 10;
  return Math.max(0.1, roundedHours);
};

function validDay(day: string): boolean {
  const date = new Date(day);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day);
}

function parseTime(value: unknown): Date | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}(?:[Tt ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[Zz]|[+-]\d{2}:?\d{2})?)?$/.test(text)
    || !validDay(text.slice(0, 10))) return null;
  const date = new Date(text);
  return Number.isFinite(date.getTime()) ? date : null;
}

function* timesOf(value: unknown): Generator<unknown> {
  if (!Array.isArray(value)) return;
  for (const item of value) {
    if (Array.isArray(item)) yield* item;
    else yield item;
  }
}

export const extractRecordDate = (geojson: FeatureCollection): Date | null => {
  if (!Array.isArray(geojson?.features)) return null;

  for (const feature of geojson.features) {
    const properties = feature?.properties;
    for (const time of timesOf(properties?.coordTimes)) {
      if (typeof time === 'string' && parseTime(time)) return new Date(time.trim().slice(0, 10));
    }
  }
  for (const feature of geojson.features) {
    const properties = feature?.properties;
    const time = properties?.time;
    if (parseTime(time)) return new Date(time.trim().slice(0, 10));
  }
  for (const feature of geojson.features) {
    const properties = feature?.properties;
    for (const [key, value] of Object.entries(properties ?? {})) {
      if (key === 'time' || typeof value !== 'string') continue;
      for (const [day] of value.matchAll(/(?<!\d)\d{4}-\d{2}-\d{2}(?!\d)/g)) {
        if (validDay(day)) return new Date(day);
      }
    }
  }
  return null;
};

export const extractGpxMetadataDate = (xmlDoc: Document): Date | null => {
  const localName = (element: Element) =>
    (element.localName || element.nodeName.split(':').pop() || '').toLowerCase();

  const elements = Array.from(xmlDoc.getElementsByTagName('*'));
  for (const metadata of elements.filter((element) => localName(element) === 'metadata')) {
    const times = Array.from(metadata.getElementsByTagName('*'))
      .filter((element) => localName(element) === 'time');

    for (const time of times) {
      const value = time.textContent?.trim();
      if (!value) continue;

      const date = parseTime(value);
      if (date) return date;
    }
  }

  return null;
};

function validPosition(p: Position): boolean {
  return Array.isArray(p) && p.length >= 2
    && Number.isFinite(p[0]) && Number.isFinite(p[1])
    && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
}

function cleanPosition(p: Position): Position {
  return p.length > 2 && !Number.isFinite(p[2]) ? [p[0], p[1]] : p;
}

function* parts(geometry: Geometry): Generator<Exclude<Geometry, { type: 'GeometryCollection' }>> {
  if (!geometry) return;
  if (geometry.type === 'GeometryCollection') {
    if (!Array.isArray(geometry.geometries)) return;
    for (const child of geometry.geometries) yield* parts(child);
  } else yield geometry;
}

function* segments(data: FeatureCollection): Generator<Position[]> {
  if (!Array.isArray(data?.features)) return;
  for (const feature of data.features) {
    if (!feature?.geometry) continue;
    for (const geometry of parts(feature.geometry)) {
      if (geometry.type === 'LineString') yield geometry.coordinates;
      if (geometry.type === 'MultiLineString') yield* geometry.coordinates;
    }
  }
}

export const calculateDistance = (geojson: FeatureCollection): number => {
  let total = 0;
  for (const segment of segments(geojson)) {
    let previous: Position | null = null;
    for (const point of segment) {
      if (!validPosition(point)) {
        previous = null;
        continue;
      }
      if (previous) {
        const km = turf.distance(previous, point);
        if (Number.isFinite(km)) total += km;
      }
      previous = point;
    }
  }
  return Number(total.toFixed(1));
};

export const calculateDuration = (geojson: FeatureCollection): number | null => {
  if (!Array.isArray(geojson?.features)) return null;
  let totalDurationMs = 0;

  geojson.features.forEach((feature) => {
    let startTime = Number.POSITIVE_INFINITY;
    let endTime = Number.NEGATIVE_INFINITY;
    let validTimestampCount = 0;
    for (const time of timesOf(feature.properties?.coordTimes)) {
      const date = parseTime(time);
      if (!date) continue;
      const timestamp = date.getTime();
      startTime = Math.min(startTime, timestamp);
      endTime = Math.max(endTime, timestamp);
      validTimestampCount += 1;
    }
    if (validTimestampCount < 2) return;

    const durationMs = endTime - startTime;
    if (durationMs > 0) totalDurationMs += durationMs;
  });

  if (totalDurationMs <= 0) return null;

  const roundedHours = Math.round((totalDurationMs / 3600000) * 10) / 10;
  return Math.max(0.1, roundedHours);
};

export const getStartEndPoint = (geojson: FeatureCollection) => {
  let start: Position | null = null;
  let end: Position | null = null;
  for (const segment of segments(geojson)) {
    for (const point of segment) {
      if (!validPosition(point)) continue;
      start ??= point;
      end = point;
    }
  }
  return { start_point: start, end_point: end };
};

export const validateAndFixGeoJson = (geojson: FeatureCollection): FeatureCollection => {
  if (!Array.isArray(geojson?.features)) return { type: 'FeatureCollection', features: [] };
  const features: Feature[] = [];
  const points: Feature<Point>[] = [];
  let hasTrack = false;
  for (const feature of geojson.features) {
    for (const geometry of parts(feature.geometry)) {
      if (geometry.type === 'Point' && validPosition(geometry.coordinates)) {
        const point = { ...feature, geometry: { ...geometry, coordinates: cleanPosition(geometry.coordinates) } };
        points.push(point);
        features.push(point);
      }
      if (geometry.type !== 'LineString' && geometry.type !== 'MultiLineString') continue;
      const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.coordinates;
      const coordinates: Position[][] = [];
      const times: unknown[][] = [];
      const source = feature.properties?.coordTimes;
      lines.forEach((line, index) => {
        const stamps = geometry.type === 'LineString'
          ? (Array.isArray(source?.[0]) ? source[0] : source)
          : (Array.isArray(source?.[index]) ? source[index] : undefined);
        const clean: Position[] = [];
        const aligned: unknown[] = [];
        line.forEach((point, i) => {
          if (!validPosition(point)) return;
          clean.push(cleanPosition(point));
          if (Array.isArray(stamps)) aligned.push(stamps[i]);
        });
        if (clean.length < 2) return;
        coordinates.push(clean);
        times.push(aligned);
      });
      if (!coordinates.length) continue;
      hasTrack = true;
      const single = geometry.type === 'LineString';
      features.push({
        ...feature,
        properties: Array.isArray(source)
          ? { ...feature.properties, coordTimes: single ? times[0] : times }
          : feature.properties,
        geometry: single ? { type: 'LineString', coordinates: coordinates[0] }
          : { type: 'MultiLineString', coordinates },
      });
    }
  }

  if (!hasTrack && points.length > 50) {
    const times = points.map(point => point.properties?.time);
    const track: Feature<LineString> = {
      type: 'Feature',
      properties: { name: 'Converted Track' },
      geometry: { type: 'LineString', coordinates: points.map(point => point.geometry.coordinates) },
    };
    if (times.every(parseTime)) track.properties.coordTimes = times;
    return { ...geojson, features: [track] };
  }
  return { ...geojson, features };
};
