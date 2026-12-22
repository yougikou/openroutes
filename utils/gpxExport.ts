import type { FeatureCollection, Position } from 'geojson';

type CoordinateTimes = unknown;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const validCoordinate = (coordinate: unknown): coordinate is Position =>
  Array.isArray(coordinate) &&
  isFiniteNumber(coordinate[0]) &&
  isFiniteNumber(coordinate[1]);

const xmlText = (value: unknown): string => String(value)
  // XML 1.0 does not permit most control characters.
  .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&apos;');

const coordinateTimesForSegment = (raw: unknown, lineIndex: number, isMulti: boolean, coordinateCount: number): unknown[] | null => {
  if (!Array.isArray(raw)) return null;
  const candidate = isMulti
    ? raw[lineIndex]
    : (Array.isArray(raw[0]) ? raw[0] : raw);
  return Array.isArray(candidate) && candidate.length === coordinateCount ? candidate : null;
};

const gpxTime = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value.trim()) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
};

const pointAttributes = (coordinate: Position): string =>
  `lat="${coordinate[1]}" lon="${coordinate[0]}"`;

const pointElevation = (coordinate: Position): string =>
  isFiniteNumber(coordinate[2]) ? `<ele>${coordinate[2]}</ele>` : '';

/** Build a standard GPX 1.1 document from route line and point features. */
export function buildStandardGpx(
  geojson: FeatureCollection,
  options: { title: string; description?: string; includeWaypoints?: boolean },
): string {
  const title = xmlText(options.title);
  const description = options.description === undefined ? null : xmlText(options.description);
  const metadata = `<metadata><name>${title}</name>${description === null ? '' : `<desc>${description}</desc>`}</metadata>`;
  const waypoints: string[] = [];
  const tracks: string[] = [];
  let firstTrackPoint: Position | null = null;
  let lastTrackPoint: Position | null = null;
  let validTrackPointCount = 0;

  for (const feature of Array.isArray(geojson?.features) ? geojson.features : []) {
    const geometry = feature?.geometry;
    if (!geometry) continue;

    if (geometry.type === 'Point' && validCoordinate(geometry.coordinates)) {
      const name = typeof feature.properties?.name === 'string' ? feature.properties.name : '';
      waypoints.push(`<wpt ${pointAttributes(geometry.coordinates)}>${name ? `<name>${xmlText(name)}</name>` : ''}${pointElevation(geometry.coordinates)}</wpt>`);
      continue;
    }

    if (geometry.type !== 'LineString' && geometry.type !== 'MultiLineString') continue;
    const isMulti = geometry.type === 'MultiLineString';
    const segments: Position[][] = isMulti ? geometry.coordinates : [geometry.coordinates];
    const timeProperty: CoordinateTimes = feature.properties?.coordTimes;

    for (let lineIndex = 0; lineIndex < segments.length; lineIndex += 1) {
      const rawCoordinates = segments[lineIndex];
      if (!Array.isArray(rawCoordinates)) continue;
      const times = coordinateTimesForSegment(timeProperty, lineIndex, isMulti, rawCoordinates.length);
      const trackPoints: string[] = [];
      rawCoordinates.forEach((coordinate, coordinateIndex) => {
        if (!validCoordinate(coordinate)) return;
        firstTrackPoint ??= coordinate;
        lastTrackPoint = coordinate;
        validTrackPointCount += 1;
        const time = times ? gpxTime(times[coordinateIndex]) : null;
        trackPoints.push(`<trkpt ${pointAttributes(coordinate)}>${pointElevation(coordinate)}${time ? `<time>${xmlText(time)}</time>` : ''}</trkpt>`);
      });
      if (trackPoints.length) tracks.push(`<trkseg>${trackPoints.join('')}</trkseg>`);
    }
  }

  if (validTrackPointCount === 0) throw new Error('Cannot export GPX: GeoJSON contains zero valid track points.');

  if (options.includeWaypoints !== false && waypoints.length === 0 && firstTrackPoint && lastTrackPoint) {
    waypoints.push(`<wpt ${pointAttributes(firstTrackPoint)}>${'<name>Start</name>'}${pointElevation(firstTrackPoint)}</wpt>`);
    waypoints.push(`<wpt ${pointAttributes(lastTrackPoint)}>${'<name>Finish</name>'}${pointElevation(lastTrackPoint)}</wpt>`);
  }

  const waypointXml = waypoints.join('');
  const trackName = `<name>${title}</name>`;
  return `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" creator="OpenRoutes" xmlns="http://www.topografix.com/GPX/1/1">${metadata}${waypointXml}<trk>${trackName}${tracks.join('')}</trk></gpx>`;
}
