export const spacing = { xs: 4, sm: 8, md: 16, lg: 24, xl: 32, xxl: 48 } as const;
export const radii = { sm: 10, md: 16, lg: 24, pill: 999 } as const;
export const layout = {
  tablet: 768,
  desktop: 1024,
  content: 1200,
  reading: 800,
  pageGutter: 20,
} as const;

export const getResponsiveContentWidth = (width: number, max = layout.content) => Math.min(width, max);
