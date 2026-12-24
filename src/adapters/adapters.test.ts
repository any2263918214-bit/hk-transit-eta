import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearEtaCache } from './core/cache';
import { fetchCtbEta, parseCtbEta } from './ctb';
import { fetchGmbEta, parseGmbEta } from './gmb';
import { fetchKmbEta, parseKmbEta } from './kmb';
import { fetchLrtEta, parseLrtEta } from './lrt';
import { fetchMtrEta, parseMtrEta } from './mtr';
import { fetchMtrBusEta, parseMtrBusEta } from './mtrBus';
import { fetchNlbEta, parseNlbEta } from './nlb';
import { buildEtaCacheKey, fetchEta } from './registry';

const NOW = Date.parse('2026-12-23T22:00:00+08:00');

afterEach(() => {
  vi.unstubAllGlobals();
  clearEtaCache();
});

/* -------------------------------------------------------------------------- */
/* KMB / LWB                                                                  */
/* -------------------------------------------------------------------------- */

const kmbRaw = {
  type: 'ETA',
  version: '1.0',
  data: [
    {
      co: 'KMB',
      route: '1',
      dir: 'O',
      seq: 1,
      dest_tc: '尖沙咀碼頭',
      dest_sc: '尖沙咀码头',
      dest_en: 'STAR FERRY',
      eta_seq: 2,
      eta: '2026-12-23T22:20:00+08:00',
      rmk_tc: '原定班次',
      rmk_sc: '原定班次',
      rmk_en: 'Scheduled Bus',
    },
    {
      co: 'KMB',
      route: '1',
      dir: 'O',
      seq: 2,
      dest_tc: '尖沙咀碼頭',
      dest_sc: '尖沙咀码头',
      dest_en: 'STAR FERRY',
      eta_seq: 1,
      eta: '2026-12-23T22:05:00+08:00',
      rmk_tc: '',
      rmk_sc: '',
      rmk_en: '',
    },
    {
      co: 'KMB',
      route: '1',
      dir: 'I',
      seq: 9,
      dest_tc: '竹園邨',
      dest_en: 'CHUK YUEN ESTATE',
      eta_seq: 1,
      eta: '2026-12-23T22:07:00+08:00',
      rmk_tc: '',
      rmk_en: '',
    },
    {
      co: 'KMB',
      route: '1',
      dir: 'O',
      seq: 3,
      dest_tc: '尖沙咀碼頭',
      eta_seq: 3,
      eta: null,
      rmk_tc: '',
      rmk_en: '',
    },
  ],
};

describe('KMB / LWB 适配器', () => {
  it('按方向过滤、按剩余分钟升序排序并映射备注/计划班次', () => {
    const result = parseKmbEta(kmbRaw, 'O', NOW);
    expect(result.status).toBe('ok');
    expect(result.source).toBe('data.etabus.gov.hk');
    expect(result.items).toHaveLength(2);
    const [first, second] = result.items;
    expect(first?.seq).toBe(1);
    expect(first?.minutesLeft).toBe(5);
    expect(first?.etaTimestamp).toBe('2026-12-23T22:05:00+08:00');
    expect(first?.isScheduled).toBe(false);
    expect(first?.routeNumber).toBe('1');
    expect(first?.direction).toBe('尖沙咀碼頭');
    expect(first?.destination?.en).toBe('STAR FERRY');
    expect(first?.remark).toBeUndefined();
    expect(second?.seq).toBe(2);
    expect(second?.minutesLeft).toBe(20);
    expect(second?.isScheduled).toBe(true);
    expect(second?.remark?.zhHant).toBe('原定班次');
    expect(second?.dataClass).toBe('A_REALTIME');
  });

  it('data 为空数组返回 empty', () => {
    const result = parseKmbEta({ data: [] }, 'O', NOW);
    expect(result.status).toBe('empty');
    expect(result.items).toEqual([]);
  });

  it('全部 eta 为 null 且备注含收车文案时返回 ended', () => {
    const result = parseKmbEta(
      {
        data: [
          {
            route: '1',
            dir: 'O',
            eta_seq: 1,
            eta: null,
            rmk_tc: '尾班車已過',
            rmk_sc: '尾班车已过',
            rmk_en: 'Last bus departed',
          },
        ],
      },
      'O',
      NOW,
    );
    expect(result.status).toBe('ended');
  });

  it('异常结构返回 error 而不抛出', () => {
    expect(parseKmbEta(null, 'O', NOW).status).toBe('error');
    expect(parseKmbEta({ data: 'oops' }, 'O', NOW).status).toBe('error');
  });

  it('HTTP 500 映射为 error 且带状态码说明', async () => {
    vi.stubGlobal('fetch', async () => new Response('boom', { status: 500 }));
    const result = await fetchKmbEta(
      { stopId: '18492910339410B1', route: '1', serviceType: '1', direction: 'O' },
      { nowMs: NOW },
    );
    expect(result.status).toBe('error');
    expect(result.items).toEqual([]);
    expect(result.errorMessage).toContain('500');
  });
});

/* -------------------------------------------------------------------------- */
/* CTB                                                                        */
/* -------------------------------------------------------------------------- */

const ctbRaw = {
  type: 'ETA',
  version: '2.0',
  data: [
    {
      co: 'CTB',
      route: '1',
      dir: 'O',
      seq: 1,
      dest_tc: '跑馬地 (上)',
      dest_sc: '跑马地 (上)',
      dest_en: 'Happy Valley (Upper)',
      eta_seq: 2,
      eta: '2026-12-23T22:15:00+08:00',
      rmk_tc: '',
      rmk_sc: '',
      rmk_en: '',
    },
    {
      co: 'CTB',
      route: '1',
      dir: 'O',
      seq: 1,
      dest_tc: '跑馬地 (上)',
      dest_sc: '跑马地 (上)',
      dest_en: 'Happy Valley (Upper)',
      eta_seq: 1,
      eta: '2026-12-23T22:04:00+08:00',
      rmk_tc: '原定班次',
      rmk_sc: '原定班次',
      rmk_en: 'Scheduled Bus',
    },
    {
      co: 'CTB',
      route: '1',
      dir: 'I',
      seq: 18,
      dest_tc: '中環 (港澳碼頭)',
      dest_en: 'Central (Macao Ferry)',
      eta_seq: 1,
      eta: '2026-12-23T22:06:00+08:00',
      rmk_tc: '',
      rmk_en: '',
    },
  ],
};

describe('CTB 适配器', () => {
  it('按 dir 过滤并升序排序，保留三语目的地与备注', () => {
    const result = parseCtbEta(ctbRaw, 'O', NOW);
    expect(result.status).toBe('ok');
    expect(result.items).toHaveLength(2);
    expect(result.items[0]?.minutesLeft).toBe(4);
    expect(result.items[0]?.isScheduled).toBe(true);
    expect(result.items[0]?.remark?.zhHans).toBe('原定班次');
    expect(result.items[0]?.destination?.en).toBe('Happy Valley (Upper)');
    expect(result.items[1]?.minutesLeft).toBe(15);
    expect(result.items[1]?.isScheduled).toBe(false);
  });

  it('备注含暂停服务且无有效班次时返回 ended', () => {
    const result = parseCtbEta(
      { data: [{ dir: 'O', eta_seq: 1, eta: null, rmk_tc: '暫停服務', rmk_en: 'Service suspended' }] },
      'O',
      NOW,
    );
    expect(result.status).toBe('ended');
  });

  it('异常结构返回 error', () => {
    expect(parseCtbEta({}, 'O', NOW).status).toBe('error');
    expect(parseCtbEta(undefined, 'O', NOW).status).toBe('error');
  });
});

/* -------------------------------------------------------------------------- */
/* NLB                                                                        */
/* -------------------------------------------------------------------------- */

const nlbRaw = {
  estimatedArrivals: [
    {
      estimatedArrivalTime: '2026-12-23 22:10:00',
      routeVariantName: '',
      departed: 0,
      noGPS: 0,
      wheelChair: 0,
      generateTime: '2026-12-23 22:00:00',
    },
    {
      estimatedArrivalTime: '2026-12-23 22:25:00',
      routeVariantName: '',
      departed: 0,
      noGPS: 0,
      wheelChair: 0,
      generateTime: '2026-12-23 22:00:00',
    },
    {
      estimatedArrivalTime: '2026-12-23 22:05:00',
      routeVariantName: '經東涌',
      departed: 1,
      noGPS: '1',
      wheelChair: 0,
      generateTime: '2026-12-23 22:00:00',
    },
    {
      estimatedArrivalTime: 'invalid-time',
      routeVariantName: '',
      departed: 0,
      noGPS: 0,
      wheelChair: 0,
      generateTime: '2026-12-23 22:00:00',
    },
  ],
  message: '預計抵站時間會受實際交通狀況影響',
};

describe('NLB 适配器', () => {
  it('解析 YYYY-MM-DD HH:mm:ss（+08:00），跳过 departed=1 已发车班次，noGPS→isScheduled，并升序排序', () => {
    const result = parseNlbEta(nlbRaw, NOW);
    expect(result.status).toBe('ok');
    expect(result.items).toHaveLength(2);
    const [first, second] = result.items;
    expect(first?.etaTimestamp).toBe('2026-12-23T22:10:00+08:00');
    expect(first?.minutesLeft).toBe(10);
    expect(first?.isScheduled).toBe(false);
    expect(first?.isDeparted).toBe(false);
    expect(first?.direction).toBeUndefined();
    expect(first?.seq).toBe(1);
    expect(second?.minutesLeft).toBe(25);
    expect(second?.seq).toBe(2);
    expect(result.items.some((item) => item.isDeparted === true)).toBe(false);
  });

  it('全部班次已发车（departed=1）返回 empty，不把已离开班次顶到首位', () => {
    const result = parseNlbEta({ estimatedArrivals: [nlbRaw.estimatedArrivals[2]] }, NOW);
    expect(result.status).toBe('empty');
    expect(result.items).toHaveLength(0);
  });

  it('空列表返回 empty', () => {
    expect(parseNlbEta({ estimatedArrivals: [] }, NOW).status).toBe('empty');
  });

  it('异常结构返回 error', () => {
    expect(parseNlbEta(null, NOW).status).toBe('error');
    expect(parseNlbEta({ estimatedArrivals: {} }, NOW).status).toBe('error');
  });

  it('网络 TypeError 映射为 error 且不抛异常', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    const result = await fetchNlbEta({ routeId: '2', stopId: '221' }, { nowMs: NOW });
    expect(result.status).toBe('error');
    expect(result.errorMessage).toContain('网络请求失败');
  });
});

/* -------------------------------------------------------------------------- */
/* MTR                                                                        */
/* -------------------------------------------------------------------------- */

const mtrRaw = {
  sys_time: '2026-12-23 22:00:05',
  curr_time: '2026-12-23 22:00:00',
  isdelay: 'Y',
  status: 1,
  message: 'Service is delayed',
  data: {
    'TWL-TSW': {
      curr_time: '2026-12-23 22:00:00',
      sys_time: '2026-12-23 22:00:05',
      DOWN: [
        {
          seq: '2',
          dest: 'CEN',
          plat: '2',
          time: '2026-12-23 22:10:00',
          ttnt: '10',
          valid: 'Y',
          source: '-',
        },
        {
          seq: '1',
          dest: 'CEN',
          plat: '2',
          time: '2026-12-23 22:05:00',
          ttnt: '5',
          valid: 'Y',
          source: 'L',
        },
        {
          seq: '3',
          dest: 'CEN',
          plat: '2',
          time: '2026-12-23 22:15:00',
          ttnt: '15',
          valid: 'N',
          source: '-',
        },
      ],
      UP: [
        {
          seq: '1',
          dest: 'TSU',
          plat: '1',
          time: '2026-12-23 22:06:00',
          ttnt: '6',
          valid: 'Y',
          source: '-',
        },
      ],
    },
  },
};

describe('MTR 适配器', () => {
  it('按方向读取、按 seq 排序，保留延误提示与计划班次标记', () => {
    const result = parseMtrEta(mtrRaw, {
      line: 'TWL',
      sta: 'TSW',
      direction: 'DOWN',
      nowMs: NOW,
    });
    expect(result.status).toBe('ok');
    expect(result.items).toHaveLength(2);
    const [first, second] = result.items;
    expect(first?.seq).toBe(1);
    expect(first?.minutesLeft).toBe(5);
    expect(first?.etaTimestamp).toBe('2026-12-23T22:05:00+08:00');
    expect(first?.isScheduled).toBe(true);
    expect(first?.platform).toBe('2');
    expect(first?.direction).toBe('CEN');
    expect(first?.remark?.en).toBe('Service is delayed');
    expect(first?.remark?.zhHans).toBe('Service is delayed');
    expect(second?.seq).toBe(2);
    expect(second?.minutesLeft).toBe(10);
    expect(second?.isScheduled).toBe(false);
  });

  it('延误 message 为繁体中文时，同时生成繁体原文与标准简体 remark', () => {
    const result = parseMtrEta(
      { ...mtrRaw, message: '服務延誤' },
      { line: 'TWL', sta: 'TSW', direction: 'DOWN', nowMs: NOW },
    );
    expect(result.status).toBe('ok');
    expect(result.items[0]?.remark?.zhHant).toBe('服務延誤');
    expect(result.items[0]?.remark?.zhHans).toBe('服务延误');
    expect(result.items[0]?.remark?.en).toBe('服務延誤');
  });

  it('UP 方向只返回 UP 班次', () => {
    const result = parseMtrEta(mtrRaw, { line: 'TWL', sta: 'TSW', direction: 'UP', nowMs: NOW });
    expect(result.status).toBe('ok');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.direction).toBe('TSU');
    expect(result.items[0]?.isScheduled).toBe(false);
  });

  it('支线 destCodes：往北角只保留 NOP，康城短途（TIK）且放行越界 NOP 班次', () => {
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
            { seq: '4', dest: 'NOP', plat: '1', time: '2026-12-23 22:12:00', ttnt: '12', valid: 'Y', source: '-' },
          ],
        },
      },
    };
    const nopOnly = parseMtrEta(branchRaw, {
      line: 'TKL',
      sta: 'LHP',
      direction: 'DOWN',
      destCodes: ['NOP'],
      nowMs: NOW,
    });
    expect(nopOnly.status).toBe('ok');
    expect(nopOnly.items.map((item) => item.direction)).toEqual(['NOP', 'NOP']);
    expect(nopOnly.items.map((item) => item.minutesLeft)).toEqual([6, 12]);

    const tksFamily = parseMtrEta(branchRaw, {
      line: 'TKL',
      sta: 'LHP',
      direction: 'DOWN',
      destCodes: ['TIK', 'NOP'],
      nowMs: NOW,
    });
    expect(tksFamily.status).toBe('ok');
    expect(tksFamily.items).toHaveLength(4);

    const noMatch = parseMtrEta(branchRaw, {
      line: 'TKL',
      sta: 'LHP',
      direction: 'DOWN',
      destCodes: ['POA'],
      nowMs: NOW,
    });
    expect(noMatch.status).toBe('empty');
  });

  it('status === 0 返回 error 并保留官方 message', () => {
    const result = parseMtrEta(
      { status: 0, message: 'Station not found', data: {} },
      { line: 'TWL', sta: 'XXX', direction: 'DOWN', nowMs: NOW },
    );
    expect(result.status).toBe('error');
    expect(result.errorMessage).toBe('Station not found');
  });

  it('无班次/未知站键返回 empty，异常结构返回 error', () => {
    const empty = parseMtrEta(
      { status: 1, message: 'successful', data: { 'TWL-TSW': { DOWN: [] } } },
      { line: 'TWL', sta: 'TSW', direction: 'DOWN', nowMs: NOW },
    );
    expect(empty.status).toBe('empty');
    const missingKey = parseMtrEta(
      { status: 1, message: 'successful', data: {} },
      { line: 'TWL', sta: 'TSW', direction: 'DOWN', nowMs: NOW },
    );
    expect(missingKey.status).toBe('empty');
    expect(
      parseMtrEta('bad', { line: 'TWL', sta: 'TSW', direction: 'DOWN', nowMs: NOW }).status,
    ).toBe('error');
  });
});

/* -------------------------------------------------------------------------- */
/* LRT                                                                        */
/* -------------------------------------------------------------------------- */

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

describe('LRT 适配器', () => {
  it('拍平 platform_list，映射路线/目的地/月台/时间文案并升序排序', () => {
    const result = parseLrtEta(lrtRaw, { nowMs: NOW });
    expect(result.status).toBe('ok');
    expect(result.items).toHaveLength(4);
    expect(result.items.map((item) => item.minutesLeft)).toEqual([0, 0, 0, 3]);
    const first = result.items[0];
    expect(first?.seq).toBe(1);
    expect(first?.routeNumber).toBe('610');
    expect(first?.platform).toBe('1');
    expect(first?.destination?.en).toBe('Tuen Mun Ferry Pier');
    expect(first?.destination?.zhHant).toBe('屯門碼頭');
    expect(first?.destination?.zhHans).toBe('屯门码头');
    expect(first?.etaTimestamp).toBeNull();
    const last = result.items[3];
    expect(last?.routeNumber).toBe('751');
    expect(last?.minutesLeft).toBe(3);
    expect(last?.destination?.zhHant).toBe('天逸');
    expect(last?.destination?.zhHans).toBe('天逸');
  });

  it('按 routeNo 过滤（751 两条：3 分钟与 departing 0 分钟）', () => {
    const result = parseLrtEta(lrtRaw, { routeNo: '751', nowMs: NOW });
    expect(result.status).toBe('ok');
    expect(result.items).toHaveLength(2);
    expect(result.items.every((item) => item.routeNumber === '751')).toBe(true);
    expect(result.items[0]?.minutesLeft).toBe(0);
    expect(result.items[1]?.minutesLeft).toBe(3);
  });

  it('time 为 "-" 且 arrival_departure 为 A 时按 0 分钟处理（官方字典：即将到站）', () => {
    const result = parseLrtEta(
      {
        status: 1,
        platform_list: [
          {
            platform_id: 2,
            route_list: [
              {
                route_no: '615',
                dest_ch: '元朗',
                dest_en: 'Yuen Long',
                time_ch: '-',
                time_en: '-',
                arrival_departure: 'A',
              },
            ],
          },
        ],
      },
      { nowMs: NOW },
    );
    expect(result.status).toBe('ok');
    expect(result.items).toHaveLength(1);
    expect(result.items[0]?.minutesLeft).toBe(0);
    expect(result.items[0]?.routeNumber).toBe('615');
  });

  it('实测 station 265 / route 505：expectedDest=兆康 只保留兆康，绝不含三聖', () => {
    const lrt265Raw = {
      status: 1,
      system_time: '2026-12-23 22:00:00',
      platform_list: [
        {
          platform_id: 1,
          route_list: [
            { route_no: '505', dest_ch: '兆康', dest_en: 'Siu Hong', time_ch: '即將抵達', time_en: 'Arriving', arrival_departure: 'A' },
            { route_no: '507', dest_ch: '田景', dest_en: 'Tin King', time_ch: '2 分鐘', time_en: '2 min', arrival_departure: 'A' },
          ],
        },
        {
          platform_id: 2,
          route_list: [
            { route_no: '505', dest_ch: '三聖', dest_en: 'Sam Shing', time_ch: '即將抵達', time_en: 'Arriving', arrival_departure: 'A' },
            { route_no: '505', dest_ch: '三聖', dest_en: 'Sam Shing', time_ch: '10 分鐘', time_en: '10 min', arrival_departure: 'A' },
          ],
        },
      ],
    };
    const filtered = parseLrtEta(lrt265Raw, {
      routeNo: '505',
      expectedDest: '兆康',
      nowMs: NOW,
    });
    expect(filtered.status).toBe('ok');
    expect(filtered.items.length).toBeGreaterThan(0);
    expect(filtered.items.every((item) => item.direction === '兆康')).toBe(true);
    expect(filtered.items.some((item) => item.direction === '三聖')).toBe(false);

    // 英文目的地（归一化）同样匹配 Siu Hong，绝不混入 Sam Shing
    const filteredEn = parseLrtEta(lrt265Raw, {
      routeNo: '505',
      expectedDest: 'siuhong',
      nowMs: NOW,
    });
    expect(filteredEn.items.every((item) => item.destination?.zhHant === '兆康')).toBe(true);

    // 未传 expectedDest 时保留旧行为（双向月台均出现），证明过滤确实生效
    const unfiltered = parseLrtEta(lrt265Raw, { routeNo: '505', nowMs: NOW });
    expect(unfiltered.items).toHaveLength(3);

    // 过滤前有数据但全部不匹配 → empty，绝不回落展示反方向列车
    const noMatch = parseLrtEta(lrt265Raw, {
      routeNo: '505',
      expectedDest: '屯門碼頭',
      nowMs: NOW,
    });
    expect(noMatch.status).toBe('empty');
    expect(noMatch.items).toHaveLength(0);
  });

  it('空站点返回 empty，异常结构返回 error', () => {
    expect(parseLrtEta({ platform_list: [], status: 1 }, { nowMs: NOW }).status).toBe('empty');
    expect(parseLrtEta({ platform_list: null }, { nowMs: NOW }).status).toBe('error');
    expect(parseLrtEta(null, { nowMs: NOW }).status).toBe('error');
  });
});

/* -------------------------------------------------------------------------- */
/* MTR Bus                                                                    */
/* -------------------------------------------------------------------------- */

const mtrBusRaw = {
  appRefreshTimeInSecond: '60',
  busStop: [
    {
      busStopId: 'K51-D010',
      bus: [
        {
          departureTimeInSecond: '1475',
          departureTimeText: '24 分鐘',
          isScheduled: '0',
          busRemark: null,
        },
        {
          departureTimeInSecond: '575',
          departureTimeText: '9 分鐘',
          isScheduled: '1',
          busRemark: '特別班次',
        },
      ],
    },
    {
      busStopId: 'K51-D020',
      bus: [
        {
          departureTimeInSecond: '300',
          departureTimeText: '5 分鐘',
          isScheduled: '0',
          busRemark: null,
        },
      ],
    },
  ],
  status: 1,
};

describe('MTR Bus 适配器', () => {
  it('按 busStopId 过滤，秒数换算分钟并按时间升序，映射 isScheduled', () => {
    const result = parseMtrBusEta(mtrBusRaw, { stopId: 'K51-D010', routeName: 'K51', nowMs: NOW });
    expect(result.status).toBe('ok');
    expect(result.items).toHaveLength(2);
    const [first, second] = result.items;
    expect(first?.minutesLeft).toBe(9);
    expect(first?.isScheduled).toBe(true);
    expect(first?.remark?.zhHant).toBe('特別班次');
    expect(first?.remark?.zhHans).toBe('特别班次');
    expect(first?.routeNumber).toBe('K51');
    expect(second?.minutesLeft).toBe(24);
    expect(second?.isScheduled).toBe(false);
    expect(first?.seq).toBe(1);
    expect(second?.seq).toBe(2);
  });

  it('未知站点返回 empty，异常结构返回 error', () => {
    expect(
      parseMtrBusEta(mtrBusRaw, { stopId: 'UNKNOWN', nowMs: NOW }).status,
    ).toBe('empty');
    expect(parseMtrBusEta({ busStop: 'x' }, { stopId: 'K51-D010', nowMs: NOW }).status).toBe(
      'error',
    );
  });

  it('使用 POST + JSON body 请求官方接口', async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(JSON.stringify(mtrBusRaw), { status: 200 });
    });
    const result = await fetchMtrBusEta({ routeName: 'K51', stopId: 'K51-D010' }, { nowMs: NOW });
    expect(result.status).toBe('ok');
    expect(calls[0]?.url).toBe('https://rt.data.gov.hk/v1/transport/mtr/bus/getSchedule');
    expect(calls[0]?.init?.method).toBe('POST');
    expect((calls[0]?.init?.headers as Record<string, string>)['Content-Type']).toBe(
      'application/json',
    );
    expect(JSON.parse(String(calls[0]?.init?.body)) as { language: string; routeName: string }).toEqual({
      language: 'zh',
      routeName: 'K51',
    });
  });
});

/* -------------------------------------------------------------------------- */
/* GMB                                                                        */
/* -------------------------------------------------------------------------- */

const gmbRaw = {
  type: 'ETA-Route-Stop',
  data: {
    stop_id: 20002597,
    enabled: true,
    eta: [
      {
        eta_seq: 2,
        diff: 15,
        timestamp: '2026-12-23T22:15:00.000+08:00',
        remarks_tc: '',
        remarks_sc: '',
        remarks_en: '',
      },
      {
        eta_seq: 1,
        diff: 4,
        timestamp: '2026-12-23T22:04:00.000+08:00',
        remarks_tc: '未開出',
        remarks_sc: '未开出',
        remarks_en: 'Scheduled',
      },
    ],
  },
};

describe('GMB 适配器', () => {
  it('按 eta_seq 升序，映射 remark 与 isScheduled', () => {
    const result = parseGmbEta(gmbRaw, NOW);
    expect(result.status).toBe('ok');
    expect(result.items).toHaveLength(2);
    expect(result.items[0]?.minutesLeft).toBe(4);
    expect(result.items[0]?.seq).toBe(1);
    expect(result.items[0]?.isScheduled).toBe(true);
    expect(result.items[0]?.remark?.zhHant).toBe('未開出');
    expect(result.items[1]?.minutesLeft).toBe(15);
    expect(result.items[1]?.isScheduled).toBe(false);
  });

  it('enabled=false 返回 ended，eta 为空返回 empty', () => {
    expect(
      parseGmbEta({ data: { enabled: false, eta: [] } }, NOW).status,
    ).toBe('ended');
    expect(parseGmbEta({ data: { enabled: true, eta: [] } }, NOW).status).toBe('empty');
  });

  it('异常结构返回 error', () => {
    expect(parseGmbEta(null, NOW).status).toBe('error');
    expect(parseGmbEta({ data: {} }, NOW).status).toBe('error');
  });

  it('非法 JSON 响应映射为 error', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html>oops</html>', { status: 200 }));
    const result = await fetchGmbEta({ routeId: '2003240', routeSeq: '1', stopSeq: '1' }, { nowMs: NOW });
    expect(result.status).toBe('error');
    expect(result.errorMessage).toContain('JSON');
  });
});

/* -------------------------------------------------------------------------- */
/* Registry                                                                   */
/* -------------------------------------------------------------------------- */

describe('registry: fetchEta 统一调度与缓存', () => {
  it('相同查询命中 15s 缓存，bypassCache 强制重新请求', async () => {
    clearEtaCache();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(kmbRaw), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const query = {
      operator: 'KMB' as const,
      stopId: '18492910339410B1',
      route: '1',
      serviceType: '1',
      direction: 'O' as const,
    };
    const first = await fetchEta(query, { nowMs: NOW });
    const cached = await fetchEta(query, { nowMs: NOW + 5_000 });
    expect(first.status).toBe('ok');
    expect(cached.items).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cached.items).toBe(first.items);

    await fetchEta(query, { nowMs: NOW + 5_001, bypassCache: true });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('缓存键区分 LWB/KMB、方向与 LRT 可选路线', () => {
    expect(
      buildEtaCacheKey({ operator: 'KMB', stopId: 's', route: '1', serviceType: '1', direction: 'O' }),
    ).not.toBe(
      buildEtaCacheKey({ operator: 'LWB', stopId: 's', route: '1', serviceType: '1', direction: 'O' }),
    );
    expect(buildEtaCacheKey({ operator: 'LRT', stationId: '100' })).not.toBe(
      buildEtaCacheKey({ operator: 'LRT', stationId: '100', routeNo: '751' }),
    );
    expect(
      buildEtaCacheKey({ operator: 'MTR', line: 'TWL', sta: 'TSW', direction: 'DOWN' }),
    ).not.toBe(buildEtaCacheKey({ operator: 'MTR', line: 'TWL', sta: 'TSW', direction: 'UP' }));
    expect(
      buildEtaCacheKey({ operator: 'MTR', line: 'TKL', sta: 'TKO', direction: 'UP' }),
    ).not.toBe(
      buildEtaCacheKey({
        operator: 'MTR',
        line: 'TKL',
        sta: 'TKO',
        direction: 'UP',
        destCodes: ['POA'],
      }),
    );
    expect(
      buildEtaCacheKey({
        operator: 'MTR',
        line: 'TKL',
        sta: 'TKO',
        direction: 'UP',
        destCodes: ['POA'],
      }),
    ).not.toBe(
      buildEtaCacheKey({
        operator: 'MTR',
        line: 'TKL',
        sta: 'TKO',
        direction: 'UP',
        destCodes: ['LHP'],
      }),
    );
    expect(
      buildEtaCacheKey({ operator: 'LRT', stationId: '265', routeNo: '505' }),
    ).not.toBe(
      buildEtaCacheKey({
        operator: 'LRT',
        stationId: '265',
        routeNo: '505',
        expectedDest: '兆康',
      }),
    );
  });

  it('各运营商查询可正确分发到对应端点', async () => {
    clearEtaCache();
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      return new Response(JSON.stringify({ data: [], platform_list: [], estimatedArrivals: [], busStop: [], status: 1, message: 'successful' }), { status: 200 });
    });
    await fetchEta({ operator: 'CTB', stopId: '001027', route: '1', direction: 'O' });
    await fetchEta({ operator: 'NLB', routeId: '2', stopId: '221' });
    await fetchEta({ operator: 'MTR', line: 'TWL', sta: 'TSW', direction: 'DOWN' });
    await fetchEta({ operator: 'LRT', stationId: '100' });
    await fetchEta({ operator: 'MTR_BUS', routeName: 'K51', stopId: 'K51-D010' });
    await fetchEta({ operator: 'GMB', routeId: '2003240', routeSeq: '1', stopSeq: '1' });
    expect(urls).toHaveLength(6);
    expect(urls[0]).toContain('/v2/transport/citybus/eta/CTB/001027/1');
    expect(urls[1]).toContain('nlb/stop.php?action=estimatedArrivals&routeId=2&stopId=221&language=zh');
    expect(urls[2]).toContain('mtr/getSchedule.php?line=TWL&sta=TSW');
    expect(urls[3]).toContain('mtr/lrt/getSchedule?station_id=100');
    expect(urls[4]).toContain('mtr/bus/getSchedule');
    expect(urls[5]).toContain('data.etagmb.gov.hk/eta/route-stop/2003240/1/1');
  });

  it('NLB / CTB 结构异常在 registry 中仍返回 error 而不抛出', async () => {
    clearEtaCache();
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ unexpected: true }), { status: 200 }));
    const ctb = await fetchEta({ operator: 'CTB', stopId: '001027', route: '1', direction: 'O' });
    const nlb = await fetchEta({ operator: 'NLB', routeId: '2', stopId: '221' });
    expect(ctb.status).toBe('error');
    expect(nlb.status).toBe('error');
  });
});

/* -------------------------------------------------------------------------- */
/* 直接调用异步拉取函数：端点与错误降级                                         */
/* -------------------------------------------------------------------------- */

describe('适配器异步拉取端点', () => {
  it('KMB / CTB / MTR / LRT 拉取 URL 使用实测官方路径', async () => {
    const urls: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(JSON.stringify({ data: [], platform_list: [], status: 1 }), { status: 200 });
    });
    await fetchKmbEta({ stopId: 's1', route: '1', serviceType: '1', direction: 'O' });
    await fetchCtbEta({ stopId: 's1', route: '1', direction: 'I' });
    await fetchMtrEta({ line: 'TWL', sta: 'TSW', direction: 'DOWN' });
    await fetchLrtEta({ stationId: '100' });
    expect(urls[0]).toBe('https://data.etabus.gov.hk/v1/transport/kmb/eta/s1/1/1');
    expect(urls[1]).toBe('https://rt.data.gov.hk/v2/transport/citybus/eta/CTB/s1/1');
    expect(urls[2]).toBe('https://rt.data.gov.hk/v1/transport/mtr/getSchedule.php?line=TWL&sta=TSW');
    expect(urls[3]).toBe('https://rt.data.gov.hk/v1/transport/mtr/lrt/getSchedule?station_id=100');
  });
});
