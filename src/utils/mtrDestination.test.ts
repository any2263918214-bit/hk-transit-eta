import { describe, expect, it } from 'vitest';
import type { EtaFetchResult, EtaPrediction, LocalizedText, NormalizedStop } from '../types/transit';
import { buildMtrStopLookup, localizeMtrEtaResult } from './mtrDestination';

function text(zhHant: string, zhHans: string, en: string): LocalizedText {
  return { zhHant, zhHans, en };
}

function mtrStop(code: string, name: LocalizedText): NormalizedStop {
  return {
    id: `MTR:${code}`,
    operator: 'MTR',
    mode: 'mtr',
    rawStopId: code,
    name,
    lat: 22.3,
    lng: 114.1,
    stationCode: code,
  };
}

const LOOKUP = buildMtrStopLookup([
  mtrStop('CEN', text('中環', '中环', 'Central')),
  mtrStop('TSW', text('荃灣', '荃湾', 'Tsuen Wan')),
  {
    id: 'KMB:S1',
    operator: 'KMB',
    mode: 'bus',
    rawStopId: 'CEN',
    name: text('不應命中', '不应命中', 'Should not match'),
    lat: 22.3,
    lng: 114.1,
  },
]);

function prediction(overrides: Partial<EtaPrediction> = {}): EtaPrediction {
  return {
    seq: 1,
    etaTimestamp: '2026-12-23T23:20:00+08:00',
    minutesLeft: 4,
    isScheduled: false,
    dataClass: 'A_REALTIME',
    ...overrides,
  };
}

function result(items: EtaPrediction[]): EtaFetchResult {
  return { status: 'ok', items, fetchedAt: 1_000, source: 'test' };
}

describe('MTR 目的地站码本地化', () => {
  it('按语言把站码映射为站名，未匹配站码保留原样', () => {
    const raw = result([
      prediction({ seq: 1, direction: 'CEN' }),
      prediction({ seq: 2, direction: 'TSW' }),
      prediction({ seq: 3, direction: 'XYZ' }),
    ]);

    const zhHk = localizeMtrEtaResult(raw, 'MTR', LOOKUP, 'zh-HK');
    expect(zhHk.items.map((item) => item.direction)).toEqual(['中環', '荃灣', 'XYZ']);
    const zhCn = localizeMtrEtaResult(raw, 'MTR', LOOKUP, 'zh-CN');
    expect(zhCn.items.map((item) => item.direction)).toEqual(['中环', '荃湾', 'XYZ']);
    const en = localizeMtrEtaResult(raw, 'MTR', LOOKUP, 'en');
    expect(en.items.map((item) => item.direction)).toEqual(['Central', 'Tsuen Wan', 'XYZ']);
    // 不修改原始结果
    expect(raw.items.map((item) => item.direction)).toEqual(['CEN', 'TSW', 'XYZ']);
  });

  it('destination 为站码时同样映射，且保持幂等', () => {
    const raw = result([
      prediction({ direction: undefined, destination: text('CEN', 'CEN', 'CEN') }),
    ]);
    const once = localizeMtrEtaResult(raw, 'MTR', LOOKUP, 'zh-HK');
    expect(once.items[0]?.direction).toBe('中環');
    const twice = localizeMtrEtaResult(once, 'MTR', LOOKUP, 'zh-HK');
    expect(twice.items[0]?.direction).toBe('中環');
    expect(twice).toBe(once);
  });

  it('非 MTR 运营商或未加载查找表时原样返回', () => {
    const raw = result([prediction({ direction: 'CEN' })]);
    expect(localizeMtrEtaResult(raw, 'KMB', LOOKUP, 'zh-HK')).toBe(raw);
    expect(localizeMtrEtaResult(raw, 'MTR', null, 'zh-HK')).toBe(raw);
  });
});
