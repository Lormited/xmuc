export type Position = {
  latitude: number; longitude: number; accuracy: number | null; altitude: number | null;
  altitudeAccuracy: number | null; heading: number | null; speed: number | null;
};

export function wgs84ToGcj02(latitude: number, longitude: number): [number, number] {
  if (longitude < 72.004 || longitude > 137.8347 || latitude < 0.8293 || latitude > 55.8271) {
    return [latitude, longitude];
  }
  let latitudeOffset = -100 + 2 * (longitude - 105) + 3 * (latitude - 35)
    + 0.2 * (latitude - 35) ** 2 + 0.1 * (longitude - 105) * (latitude - 35)
    + 0.2 * Math.sqrt(Math.abs(longitude - 105));
  latitudeOffset += (20 * Math.sin(6 * (longitude - 105) * Math.PI) + 20 * Math.sin(2 * (longitude - 105) * Math.PI)) * 2 / 3;
  latitudeOffset += (20 * Math.sin((latitude - 35) * Math.PI) + 40 * Math.sin((latitude - 35) / 3 * Math.PI)) * 2 / 3;
  latitudeOffset += (160 * Math.sin((latitude - 35) / 12 * Math.PI) + 320 * Math.sin((latitude - 35) * Math.PI / 30)) * 2 / 3;

  let longitudeOffset = 300 + (longitude - 105) + 2 * (latitude - 35)
    + 0.1 * (longitude - 105) ** 2 + 0.1 * (longitude - 105) * (latitude - 35)
    + 0.1 * Math.sqrt(Math.abs(longitude - 105));
  longitudeOffset += (20 * Math.sin(6 * (longitude - 105) * Math.PI) + 20 * Math.sin(2 * (longitude - 105) * Math.PI)) * 2 / 3;
  longitudeOffset += (20 * Math.sin((longitude - 105) * Math.PI) + 40 * Math.sin((longitude - 105) / 3 * Math.PI)) * 2 / 3;
  longitudeOffset += (150 * Math.sin((longitude - 105) / 12 * Math.PI) + 300 * Math.sin((longitude - 105) / 30 * Math.PI)) * 2 / 3;

  const latitudeRadians = latitude / 180 * Math.PI;
  const magic = 1 - 0.00669342162296594323 * Math.sin(latitudeRadians) ** 2;
  const sqrtMagic = Math.sqrt(magic);
  latitudeOffset = latitudeOffset * 180 / ((6378245 * (1 - 0.00669342162296594323)) / (magic * sqrtMagic) * Math.PI);
  longitudeOffset = longitudeOffset * 180 / (6378245 / sqrtMagic * Math.cos(latitudeRadians) * Math.PI);
  return [latitude + latitudeOffset, longitude + longitudeOffset];
}

export function isPosition(value: unknown): value is Position {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const position = value as Position;
  return Number.isFinite(position.latitude) && Math.abs(position.latitude) <= 90
    && Number.isFinite(position.longitude) && Math.abs(position.longitude) <= 180
    && [position.accuracy, position.altitude, position.altitudeAccuracy, position.heading, position.speed]
      .every(field => field === null || Number.isFinite(field));
}
