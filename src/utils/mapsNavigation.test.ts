import { describe, expect, it } from 'vitest';
import { buildGoogleMapsWalkingUrl } from './mapsNavigation';

describe('buildGoogleMapsWalkingUrl', () => {
  it('用精确香港坐标生成 Google Maps 步行导航 URL，不包含站名', () => {
    const url = buildGoogleMapsWalkingUrl(22.2819, 114.158);

    expect(url).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=22.2819,114.158&travelmode=walking',
    );
    expect(url).toContain('api=1');
    expect(url).toContain('travelmode=walking');
    expect(url).toContain('destination=22.2819,114.158');
    expect(url).not.toContain('中環');
    expect(url).not.toContain('Central');
  });

  it.each([
    ['NaN 纬度', Number.NaN, 114.158],
    ['NaN 经度', 22.2819, Number.NaN],
    ['0, 0 空坐标', 0, 0],
    ['纬度越界', 90.001, 114.158],
    ['经度越界', 22.2819, -180.001],
  ])('%s 返回 null', (_label, lat, lng) => {
    expect(buildGoogleMapsWalkingUrl(lat, lng)).toBeNull();
  });
});