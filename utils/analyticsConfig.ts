const configuredMeasurementId = process.env.EXPO_PUBLIC_GA_MEASUREMENT_ID?.trim();

export const GA_MEASUREMENT_ID = configuredMeasurementId && /^G-[A-Z0-9]{6,}$/i.test(configuredMeasurementId)
  ? configuredMeasurementId
  : 'G-1HTJ05548S';
