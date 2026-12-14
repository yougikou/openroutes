type RouteExportFormat = 'gpx' | 'kml';

/** Build a readable, filesystem-safe filename for an exported route. */
export const createRouteFilename = (routeNumber: number, title: string, format: RouteExportFormat): string => {
  const safeTitle = Array.from(
    title
      .normalize('NFC')
      .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, ' ')
      .replace(/\s+/gu, '_')
      .replace(/_+/g, '_')
      .replace(/^[_ .]+|[_ .]+$/g, ''),
  )
    .slice(0, 80)
    .join('')
    .replace(/[_ .]+$/g, '');

  const routeLabel = safeTitle ? `OR-${routeNumber}_${safeTitle}` : `OR-${routeNumber}`;
  return `${routeLabel}.${format}`;
};
