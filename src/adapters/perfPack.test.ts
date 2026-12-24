import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearEtaCache } from './core/cache';
import { fetchLrtEta } from './lrt';
import { fetchMtrEta } from './mtr';

const NOW = Date.parse('2026-12-23T22:00:00+08:00');

afterEach(() => {
  vi.unstubAllGlobals();
  clearEtaCache();
});

const lrtRaw = {
  platform_list: [
    {
      platform_id: 1,
      route_list: [
        {
          route_no: '751',
          dest_ch: '天逸',
          dest_en: 'Tin Yat',
          time_ch: '3 分鐘',
          time_en: '3 min',
          arrival_departure: 'A',
          routeRemarkChi2: '',
          routeRemarkEng2: '',
        },
        {
          route_no: '610',
          dest_ch: '屯門碼頭',
          dest_en: 'Tuen Mun Ferry Pier',
          time_ch: '即將抵達',
          time_en: 'Arriving',
          arrival_departure: 'A',
          routeRemarkChi2: '',
          routeRemarkEng2: '',
        },
        {
          route_no: '751',
          dest_ch: '天逸',
          dest_en: 'Tin Yat',
          time_ch: '-',
          time_en: '-',
          arrival_departure: 'D',
          routeRemarkChi2: '',
          routeRemarkEng2: '',
        },
      ],
    },
    {
      platform_id: 2,
      route_list: [
        {
          route_no: '706',
          dest_ch: '天水圍',
          dest_en: 'Tin Shui Wai',
          time_ch: '正在離開',
          time_en: 'Departing',
          arrival_departure: 'D',
          routeRemarkChi2: '',
          routeRemarkEng2: '',
        },
      ],
    },
  ],
  status: 1,
  system_time: '2026-12-23 22:00:00',
};

describe('Perf-Pack 1 适配器缓存与取消', () => {
  it('MTR 同一 station URL 的多方向/支线查询仅请求一次，且解析结果严格隔离', async () => {
    clearEtaCache();
    const branchRaw = {
      sys_time: '2026-12-23 22:00:05',
      curr_time: '2026-12-23 22:00:00',
      isdelay: 'N',
      status: 1,
      message: 'successful',
      data: {
        'TKL-LHP': {
          DOWN: [
            { seq: '1', dest: 'TIK', plat: '1', time: '2026-12-23 22:03:00', ttnt: '3', valid: 'Y', source: '-' },
            { seq: '2', dest: 'NOP', plat: '1', time: '2026-12-23 22:06:00', ttnt: '6', valid: 'Y', source: '-' },
            { seq: '3', dest: 'TIK', plat: '1', time: '2026-12-23 22:09:00', ttnt: '9', valid: 'Y', source: '-' },
          ],
          UP: [
            { seq: '1', dest: 'POA', plat: '2', time: '2026-12-23 22:04:00', ttnt: '4', valid: 'N', source: '-' },
            { seq: '1', dest: 'TIK', plat: '2', time: '2026-12-23 22:05:00', ttnt: '5', valid: 'Y', source: '-' },
          ],
        },
      },
    };
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(branchRaw), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const downAll = await fetchMtrEta(
      { line: 'TKL', sta: 'LHP', direction: 'DOWN' },
      { nowMs: NOW },
    );
    const downNop = await fetchMtrEta(
      { line: 'TKL', sta: 'LHP', direction: 'DOWN', destCodes: ['NOP'] },
      { nowMs: NOW + 3_000 },
    );
    const up = await fetchMtrEta(
      { line: 'TKL', sta: 'LHP', direction: 'UP' },
      { nowMs: NOW + 4_000 },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(downAll.items.map((item) => item.direction)).toEqual(['TIK', 'NOP', 'TIK']);
    expect(downNop.items.map((item) => item.direction)).toEqual(['NOP']);
    expect(downNop.items.every((item) => item.direction !== 'TIK')).toBe(true);
    expect(up.items.map((item) => item.direction)).toEqual(['TIK']);
    expect(up.items[0]?.platform).toBe('2');
    expect(up.items[0]?.minutesLeft).toBe(4);
  });

  it('LRT 同一 station_id 的多路线/目的地过滤查询仅请求一次，且不串路线/方向', async () => {
    clearEtaCache();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(lrtRaw), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const route751 = await fetchLrtEta({ stationId: '100', routeNo: '751' }, { nowMs: NOW });
    const route610 = await fetchLrtEta({ stationId: '100', routeNo: '610' }, { nowMs: NOW + 2_000 });
    const route706 = await fetchLrtEta({ stationId: '100', routeNo: '706' }, { nowMs: NOW + 3_000 });
    const destTinYat = await fetchLrtEta(
      { stationId: '100', routeNo: '751', expectedDest: '天逸' },
      { nowMs: NOW + 4_000 },
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(route751.items.map((item) => item.routeNumber)).toEqual(['751', '751']);
    expect(route751.items.map((item) => item.minutesLeft)).toEqual([0, 3]);
    expect(route610.items.map((item) => item.routeNumber)).toEqual(['610']);
    expect(route610.items[0]?.minutesLeft).toBe(0);
    expect(route706.items.map((item) => item.routeNumber)).toEqual(['706']);
    expect(route706.items[0]?.minutesLeft).toBe(0);
    expect(destTinYat.items.map((item) => item.routeNumber)).toEqual(['751', '751']);
    expect(destTinYat.items.every((item) => item.destination?.zhHant === '天逸')).toBe(true);

    await fetchLrtEta({ stationId: '200' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('MTR / LRT 原始响应缓存支持 15s TTL 与 bypassCache 强制刷新', async () => {
    clearEtaCache();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(lrtRaw), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await fetchLrtEta({ stationId: '100', routeNo: '751' }, { nowMs: NOW });
    await fetchLrtEta({ stationId: '100', routeNo: '751' }, { nowMs: NOW + 14_999 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await fetchLrtEta(
      { stationId: '100', routeNo: '751' },
      { nowMs: NOW + 15_000 },
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await fetchLrtEta(
      { stationId: '100', routeNo: '751' },
      { nowMs: NOW + 15_001, bypassCache: true },
    );
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe('Perf-Pack 1 DomainQueue 取消', () => {
  it('AbortSignal 在出队前中止时跳过任务，不调用 task 也不占用并发额度', async () => {
    const { DomainQueue } = await import('./core/queue');
    const queue = new DomainQueue({ 'example.test': 1 }, 1);
    let releaseFirst: () => void = () => undefined;
    const first = queue.run(
      'https://example.test/hold',
      () =>
        new Promise<void>((resolve) => {
          releaseFirst = resolve;
        }),
    );
    const skippedTask = vi.fn(async () => 'should-not-run');
    const controller = new AbortController();
    const queued = queue.run('https://example.test/skip', skippedTask, {
      signal: controller.signal,
    });
    controller.abort();
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' });

    const alreadyAbortedTask = vi.fn(async () => 'never');
    const alreadyAborted = queue.run('https://example.test/aborted', alreadyAbortedTask, {
      signal: AbortSignal.abort(),
    });
    await expect(alreadyAborted).rejects.toMatchObject({ name: 'AbortError' });

    releaseFirst();
    await first;
    await new Promise((resolveWait) => setTimeout(resolveWait, 5));
    expect(skippedTask).not.toHaveBeenCalled();
    expect(alreadyAbortedTask).not.toHaveBeenCalled();
    expect(queue.getLimit('example.test')).toBe(1);
  });
});
