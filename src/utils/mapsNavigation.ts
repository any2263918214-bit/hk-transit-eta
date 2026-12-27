/**
 * 生成 Google Maps 官方跨平台步行导航 Universal URL。
 * 仅使用精确坐标，不把站名写入 destination，避免香港同名站跳错位置。
 */
export function buildGoogleMapsWalkingUrl(lat: number, lng: number): string | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}&travelmode=walking`;
}