import { describe, expect, it } from 'vitest';
import type { NormalizedRoute } from '../types/transit';
import { isCircularRoute, selectEtaWindowIndices } from './routeDetail';

const text = (value: string) => ({ zhHant: value, zhHans: value, en: value });

const makeRoute = (origin: string, dest: string, bound: NormalizedRoute['bound']): NormalizedRoute => ({
  id: 'KMB:31:O:1',
  operator: 'KMB',
  mode: 'bus',
  routeNumber: '31',
  bound,
  origin: text(origin),
  dest: text(dest),
  stopIds: [],
  dataClass: 'B_STATIC',
});

describe('selectEtaWindowIndices', () => {
  it('高亮站位于长线中部时仅取 ±4 共 9 站', () => {
    expect(selectEtaWindowIndices(50, 20)).toEqual([16, 17, 18, 19, 20, 21, 22, 23, 24]);
  });

  it('高亮站靠近起点或终点时窗口自动收缩且不越界', () => {
    expect(selectEtaWindowIndices(26, 0)).toEqual([0, 1, 2, 3, 4]);
    expect(selectEtaWindowIndices(26, 24)).toEqual([20, 21, 22, 23, 24, 25]);
  });

  it('无高亮站时取起点起最多 9 站，空站表返回空数组', () => {
    expect(selectEtaWindowIndices(30)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(selectEtaWindowIndices(3)).toEqual([0, 1, 2]);
    expect(selectEtaWindowIndices(0, 0)).toEqual([]);
  });
});

describe('isCircularRoute', () => {
  it('识别九巴 31 这类目的地含「循環線」的单向循环线', () => {
    expect(isCircularRoute(makeRoute('荃灣西站', '石籬(循環線)', 'O'), 'zh-HK')).toBe(true);
  });

  it('识别 bound=CIRCULAR 或起讫点相同的循环线，不误判双向线', () => {
    expect(isCircularRoute(makeRoute('A', 'B', 'CIRCULAR'), 'en')).toBe(true);
    expect(isCircularRoute(makeRoute('A', 'A', 'O'), 'zh-CN')).toBe(true);
    expect(isCircularRoute(makeRoute('青衣(長宏邨)', '石籬(大隴街)', 'O'), 'zh-HK')).toBe(false);
  });
});
