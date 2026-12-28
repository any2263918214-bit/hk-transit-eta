import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReminderButton, ReminderControl } from '../components/ReminderButton';
import { FavoriteActionsSheet } from '../pages/FavoritesPage';
import type {
  FavoriteRouteStop,
  LocalizedText,
  NormalizedRoute,
  OperatorCode,
  RouteBound,
  TransportMode,
} from '../types/transit';
import {
  OWNER_TOKEN_STORAGE_KEY,
  PushReminderError,
  base64UrlToUint8Array,
  buildReminderFields,
  buildReminderPayload,
  cancelReminder,
  createReminder,
  detectPushSupport,
  ensurePushSubscription,
  getReminderApiBase,
  getOrCreateOwnerToken,
  listActiveReminders,
  normalizeReminderApiBase,
  reminderMatchesFields,
  uint8ArrayToBase64Url,
  type ReminderCreatePayload,
  type ReminderPushSubscription,
} from './pushReminders';

const text = (zhHant: string, zhHans: string = zhHant, en: string = zhHant): LocalizedText => ({
  zhHant,
  zhHans,
  en,
});

const MODE_BY_OPERATOR: Record<OperatorCode, TransportMode> = {
  KMB: 'bus',
  LWB: 'bus',
  CTB: 'bus',
  NLB: 'bus',
  MTR_BUS: 'bus',
  GMB: 'minibus',
  MTR: 'mtr',
  LRT: 'lrt',
};

interface FavoriteOptions {
  routeId?: string;
  routeNumber: string;
  stopId: string;
  serviceType?: string;
  bound?: RouteBound;
  dest?: LocalizedText;
  stopName?: LocalizedText;
}

function makeFavorite(operator: OperatorCode, options: FavoriteOptions): FavoriteRouteStop {
  const routeId = options.routeId ?? `${operator}:${options.routeNumber}`;
  return {
    id: `route_stop:${routeId}@${options.stopId}`,
    kind: 'route_stop',
    createdAt: 1,
    operator,
    mode: MODE_BY_OPERATOR[operator],
    routeId,
    routeNumber: options.routeNumber,
    stopId: options.stopId,
    ...(options.serviceType !== undefined ? { serviceType: options.serviceType } : {}),
    bound: options.bound ?? 'O',
    dest: options.dest ?? text('測試終點', '测试终点', 'Test Destination'),
    stopName: options.stopName ?? text('測試站', '测试站', 'Test Stop'),
  };
}

const subscription: ReminderPushSubscription = {
  endpoint: 'https://push.example.test/subscription/1',
  p256dh: uint8ArrayToBase64Url(new Uint8Array(65).fill(0x04)),
  auth: uint8ArrayToBase64Url(new Uint8Array(16).fill(0x11)),
};

const kmbFavorite = makeFavorite('KMB', {
  routeNumber: '33A',
  stopId: 'KMB:D580682442940BB2',
  serviceType: '1',
  bound: 'O',
  dest: text('如心廣場', '如心广场', 'Nina Tower'),
  stopName: text('如心廣場巴士總站', '如心广场巴士总站', 'Nina Tower Bus Terminus'),
});

const gmbRoutes: NormalizedRoute[] = [
  {
    id: 'GMB:2000410:O',
    operator: 'GMB',
    mode: 'minibus',
    routeNumber: '69',
    bound: 'O',
    serviceType: '2000410',
    origin: text('數碼港', '数码港', 'Cyberport'),
    dest: text('鰂魚涌', '鲗鱼涌', 'Quarry Bay'),
    stopIds: ['GMB:20003337', 'GMB:20007719', 'GMB:20002491'],
    dataClass: 'B_STATIC',
  },
  {
    id: 'GMB:2000410:I',
    operator: 'GMB',
    mode: 'minibus',
    routeNumber: '69',
    bound: 'I',
    serviceType: '2000410',
    origin: text('鰂魚涌', '鲗鱼涌', 'Quarry Bay'),
    dest: text('數碼港', '数码港', 'Cyberport'),
    stopIds: ['GMB:20002491', 'GMB:20003337'],
    dataClass: 'B_STATIC',
  },
];

const mtrRoutes: NormalizedRoute[] = [
  {
    id: 'MTR:TWL:DOWN:DT',
    operator: 'MTR',
    mode: 'mtr',
    routeNumber: 'TWL',
    bound: 'DOWN',
    serviceType: 'DT',
    origin: text('中環', '中环', 'Central'),
    dest: text('荃灣', '荃湾', 'Tsuen Wan'),
    stopIds: ['MTR:TSW', 'MTR:CEN'],
    dataClass: 'B_STATIC',
  },
  {
    id: 'MTR:TWL:DOWN:CHH',
    operator: 'MTR',
    mode: 'mtr',
    routeNumber: 'TWL',
    bound: 'DOWN',
    serviceType: 'CHH',
    origin: text('中環', '中环', 'Central'),
    dest: text('柴灣', '柴湾', 'Chai Wan'),
    stopIds: ['MTR:TSW', 'MTR:CEN', 'MTR:CHH'],
    dataClass: 'B_STATIC',
  },
];

function memoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index: number) => Array.from(store.keys())[index] ?? null,
    get length() {
      return store.size;
    },
  };
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('buildReminderPayload：8 家运营商精确字段映射', () => {
  it('KMB：route_id=路线号、stop_id=站码、service_type、bound O/I，并按语言输出站名', () => {
    const payload = buildReminderPayload(kmbFavorite, { lang: 'zh-CN', subscription });
    expect(payload).not.toBeNull();
    expect(payload).toMatchObject({
      operator: 'KMB',
      route_id: '33A',
      route_number: '33A',
      dest_label: '如心广场',
      stop_id: 'D580682442940BB2',
      stop_name: '如心广场巴士总站',
      service_type: '1',
      bound: 'O',
      threshold_min: 3,
      include_scheduled: 1,
      lang: 'zh-CN',
      push_endpoint: subscription.endpoint,
      push_p256dh: subscription.p256dh,
      push_auth: subscription.auth,
    });

    const english = buildReminderPayload(kmbFavorite, { lang: 'en', subscription });
    expect(english?.stop_name).toBe('Nina Tower Bus Terminus');
    expect(english?.dest_label).toBe('Nina Tower');
  });

  it('LWB：与 KMB 同构，保留 serviceType 与 I 方向', () => {
    const favorite = makeFavorite('LWB', {
      routeNumber: 'A37',
      stopId: 'LWB:A37-STOP-1',
      serviceType: '2',
      bound: 'I',
      dest: text('機場', '机场', 'Airport'),
      stopName: text('天水圍站', '天水围站', 'Tin Shui Wai Station'),
    });
    const payload = buildReminderPayload(favorite, { lang: 'zh-CN', subscription });
    expect(payload).toMatchObject({
      operator: 'LWB',
      route_id: 'A37',
      route_number: 'A37',
      stop_id: 'A37-STOP-1',
      service_type: '2',
      bound: 'I',
    });
  });

  it('CTB：route_id=路线号、stop_id=站码、bound O/I，不传 service_type', () => {
    const favorite = makeFavorite('CTB', {
      routeNumber: '1',
      stopId: 'CTB:002403',
      bound: 'I',
    });
    const payload = buildReminderPayload(favorite, { lang: 'zh-HK', subscription });
    expect(payload).toMatchObject({
      operator: 'CTB',
      route_id: '1',
      route_number: '1',
      stop_id: '002403',
      service_type: null,
      bound: 'I',
    });
  });

  it('NLB：route_id=官方 routeId（serviceType）、stop_id=站码，bound 为空', () => {
    const favorite = makeFavorite('NLB', {
      routeNumber: '1',
      stopId: 'NLB:12',
      serviceType: '1',
      bound: 'UNKNOWN',
    });
    const payload = buildReminderPayload(favorite, { lang: 'zh-HK', subscription });
    expect(payload).toMatchObject({
      operator: 'NLB',
      route_id: '1',
      route_number: '1',
      stop_id: '12',
      service_type: null,
      bound: null,
    });
  });

  it('MTR_BUS：route_id=routeName、stop_id=站码，bound 为空', () => {
    const favorite = makeFavorite('MTR_BUS', {
      routeNumber: '506',
      stopId: 'MTR_BUS:506-U045',
      serviceType: '506-1',
      bound: 'O',
    });
    const payload = buildReminderPayload(favorite, { lang: 'zh-HK', subscription });
    expect(payload).toMatchObject({
      operator: 'MTR_BUS',
      route_id: '506',
      route_number: '506',
      stop_id: '506-U045',
      service_type: null,
      bound: null,
    });
  });

  it('GMB：route_id=官方 routeId、stop_id=stopSeq（非官方 stop id）、service_type=routeSeq 1/2', () => {
    const outbound = makeFavorite('GMB', {
      routeId: 'GMB:2000410:O',
      routeNumber: '69',
      stopId: 'GMB:20002491',
      serviceType: '2000410',
      bound: 'O',
      stopName: text('數碼港三座', '数码港三座', 'Cyberport 3'),
    });
    const outboundPayload = buildReminderPayload(outbound, {
      lang: 'zh-CN',
      subscription,
      routes: gmbRoutes,
    });
    expect(outboundPayload).toMatchObject({
      operator: 'GMB',
      route_id: '2000410',
      route_number: '69',
      stop_id: '3',
      stop_name: '数码港三座',
      service_type: '1',
      bound: 'O',
    });
    expect(outboundPayload?.stop_id).not.toBe('20002491');

    const inbound = makeFavorite('GMB', {
      routeId: 'GMB:2000410:I',
      routeNumber: '69',
      stopId: 'GMB:20002491',
      serviceType: '2000410',
      bound: 'I',
      stopName: text('數碼港三座', '数码港三座', 'Cyberport 3'),
    });
    const inboundPayload = buildReminderPayload(inbound, {
      lang: 'zh-CN',
      subscription,
      routes: gmbRoutes,
    });
    expect(inboundPayload).toMatchObject({
      operator: 'GMB',
      route_id: '2000410',
      stop_id: '1',
      service_type: '2',
      bound: 'I',
    });

    expect(buildReminderPayload(outbound, { lang: 'zh-CN', subscription })).toBeNull();
  });

  it('MTR：route_id=line、stop_id=sta、bound=UP/DOWN、service_type=逗号分隔 destCodes', () => {
    const favorite = makeFavorite('MTR', {
      routeId: 'MTR:TWL:DOWN:DT',
      routeNumber: 'TWL',
      stopId: 'MTR:TSW',
      serviceType: 'DT',
      bound: 'DOWN',
      dest: text('中環', '中环', 'Central'),
      stopName: text('荃灣站', '荃湾站', 'Tsuen Wan Station'),
    });
    const payload = buildReminderPayload(favorite, {
      lang: 'zh-HK',
      subscription,
      routes: mtrRoutes,
    });
    expect(payload).toMatchObject({
      operator: 'MTR',
      route_id: 'TWL',
      route_number: 'TWL',
      stop_id: 'TSW',
      service_type: 'CEN,CHH',
      bound: 'DOWN',
    });
    expect(payload?.service_type).toBe('CEN,CHH');

    const withoutRoutes = buildReminderPayload(favorite, { lang: 'zh-HK', subscription });
    expect(withoutRoutes).toMatchObject({
      operator: 'MTR',
      route_id: 'TWL',
      stop_id: 'TSW',
      service_type: null,
      bound: 'DOWN',
    });
  });

  it('LRT：route_id=routeNo、stop_id=stationId、service_type=expectedDest，bound 为空', () => {
    const favorite = makeFavorite('LRT', {
      routeNumber: '505',
      stopId: 'LRT:920',
      serviceType: '1',
      bound: 'UNKNOWN',
      dest: text('兆康', '兆康', 'Siu Hong'),
      stopName: text('三聖站', '三圣站', 'Sam Shing Stop'),
    });
    const payload = buildReminderPayload(favorite, { lang: 'zh-HK', subscription });
    expect(payload).toMatchObject({
      operator: 'LRT',
      route_id: '505',
      route_number: '505',
      stop_id: '920',
      service_type: '兆康',
      bound: null,
    });
  });
});

describe('环境开关与收藏详情抽屉入口', () => {
  const renderSheet = () =>
    renderToStaticMarkup(
      <FavoriteActionsSheet
        item={kmbFavorite}
        etaResult={null}
        locale="zh-CN"
        refreshing={false}
        refreshed={false}
        onClose={() => undefined}
        onRefresh={() => undefined}
        onOpenTarget={() => undefined}
      />,
    );

  it('VITE_REMINDER_API_BASE 为空时不渲染提醒按钮、不发任何提醒请求', () => {
    vi.stubEnv('VITE_REMINDER_API_BASE', '');
    expect(getReminderApiBase()).toBe('');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const html = renderSheet();
    expect(html).not.toContain('提前 3 分钟提醒');
    expect(html).not.toContain('aria-pressed');
    expect(fetchSpy).not.toHaveBeenCalled();

    const direct = renderToStaticMarkup(
      <ReminderButton favorite={kmbFavorite} apiBase="" locale="zh-CN" />,
    );
    expect(direct).toBe('');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('配置后去末尾斜杠并渲染极简全宽次级按钮（min-h-11 + pressable + aria-live）', () => {
    vi.stubEnv('VITE_REMINDER_API_BASE', '  https://hk-transit-eta-reminders.example.workers.dev///  ');
    expect(getReminderApiBase()).toBe('https://hk-transit-eta-reminders.example.workers.dev');
    expect(normalizeReminderApiBase(undefined)).toBe('');
    expect(normalizeReminderApiBase('https://a.example/')).toBe('https://a.example');

    const html = renderSheet();
    expect(html).toContain('提前 3 分钟提醒');
    expect(html).toContain('min-h-11');
    expect(html).toContain('pressable');
    expect(html).toContain('aria-pressed="false"');
    expect(html).toContain('aria-live="polite"');
  });

  it('开启中、iOS 提示、权限拒绝与 3 条上限均内联展示简洁文案且支持 aria-live', () => {
    const active = renderToStaticMarkup(
      <ReminderControl
        active
        busy={false}
        checking={false}
        noticeKey="reminders.enabledNotice"
        locale="zh-CN"
        onToggle={() => undefined}
      />,
    );
    expect(active).toContain('已开启 · 提前 3 分钟提醒');
    expect(active).toContain('aria-pressed="true"');

    const ios = renderToStaticMarkup(
      <ReminderControl
        active={false}
        busy={false}
        checking={false}
        noticeKey="reminders.iosHint"
        locale="zh-CN"
        onToggle={() => undefined}
      />,
    );
    expect(ios).toContain('请先在 Safari 点分享 → 添加到主屏幕，再开启后台提醒');
    expect(ios).toContain('aria-live="polite"');
    expect(ios).not.toContain('alert(');

    const limit = renderToStaticMarkup(
      <ReminderControl
        active={false}
        busy={false}
        checking={false}
        noticeKey="reminders.errorLimit"
        locale="zh-CN"
        onToggle={() => undefined}
      />,
    );
    expect(limit).toContain('最多同时开启 3 条提醒，请先取消一条');
    expect(limit).toContain('aria-live="polite"');
    expect(limit).toContain('text-[var(--color-danger)]');

    const permission = renderToStaticMarkup(
      <ReminderControl
        active={false}
        busy={false}
        checking={false}
        noticeKey="reminders.errorPermission"
        locale="zh-CN"
        onToggle={() => undefined}
      />,
    );
    expect(permission).toContain('通知权限已被拒绝，请在系统设置中允许通知后重试');
  });
});

describe('detectPushSupport 四种状态', () => {
  it('iOS 非 standalone 返回 ios_needs_home_screen；standalone 且能力齐全返回 supported', () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      platform: 'iPhone',
      maxTouchPoints: 5,
      serviceWorker: {},
    });
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
      PushManager: function PushManager() {},
    });
    vi.stubGlobal('Notification', { permission: 'default' });
    expect(detectPushSupport()).toBe('ios_needs_home_screen');

    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: true }),
      PushManager: function PushManager() {},
    });
    expect(detectPushSupport()).toBe('supported');
  });

  it('不支持 PushManager / serviceWorker / Notification 返回 unsupported', () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
      platform: 'Linux x86_64',
      maxTouchPoints: 0,
    });
    vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
    vi.stubGlobal('Notification', { permission: 'default' });
    expect(detectPushSupport()).toBe('unsupported');
  });

  it('权限被拒绝返回 permission_denied', () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
      platform: 'Linux x86_64',
      maxTouchPoints: 0,
      serviceWorker: {},
    });
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
      PushManager: function PushManager() {},
    });
    vi.stubGlobal('Notification', { permission: 'denied' });
    expect(detectPushSupport()).toBe('permission_denied');
  });

  it('桌面支持环境返回 supported', () => {
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/126 Safari/537.36',
      platform: 'Linux x86_64',
      maxTouchPoints: 0,
      serviceWorker: {},
    });
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
      PushManager: function PushManager() {},
    });
    vi.stubGlobal('Notification', { permission: 'granted' });
    expect(detectPushSupport()).toBe('supported');
  });
});

describe('owner token 与 Web Push 订阅', () => {
  it('匿名 token 写入 localStorage 并复用；base64url 编解码可逆', () => {
    vi.stubGlobal('localStorage', memoryStorage());
    const first = getOrCreateOwnerToken();
    expect(first.length).toBeGreaterThanOrEqual(8);
    expect(localStorage.getItem(OWNER_TOKEN_STORAGE_KEY)).toBe(first);
    expect(getOrCreateOwnerToken()).toBe(first);

    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    expect(Array.from(base64UrlToUint8Array(uint8ArrayToBase64Url(bytes)))).toEqual(
      Array.from(bytes),
    );
  });

  it('ensurePushSubscription 复用已有 subscription，否则使用 VAPID 公钥 subscribe', async () => {
    const publicKeyBytes = new Uint8Array(65).fill(0x04);
    const publicKey = uint8ArrayToBase64Url(publicKeyBytes);
    const p256dhBytes = new Uint8Array(65).fill(0x02);
    const authBytes = new Uint8Array(16).fill(0x03);
    const existing = {
      endpoint: 'https://push.example.test/existing',
      getKey: (name: string) =>
        name === 'p256dh' ? p256dhBytes.buffer.slice(0) : authBytes.buffer.slice(0),
    };
    const subscribe = vi.fn();
    const getSubscription = vi.fn(async (): Promise<typeof existing | null> => existing);
    const registration = {
      pushManager: { getSubscription, subscribe },
    };
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/126 Safari/537.36',
      platform: 'Linux x86_64',
      maxTouchPoints: 0,
      serviceWorker: { ready: Promise.resolve(registration) },
    });
    vi.stubGlobal('window', {
      matchMedia: () => ({ matches: false }),
      PushManager: function PushManager() {},
    });
    vi.stubGlobal('Notification', { permission: 'granted', requestPermission: vi.fn() });
    const fetchSpy = vi.fn(async () => jsonResponse(200, { publicKey }));
    vi.stubGlobal('fetch', fetchSpy);

    const reused = await ensurePushSubscription('https://reminder.example.test/');
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://reminder.example.test/api/vapid-public-key',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(subscribe).not.toHaveBeenCalled();
    expect(reused.endpoint).toBe('https://push.example.test/existing');
    expect(reused.p256dh).toBe(uint8ArrayToBase64Url(p256dhBytes));
    expect(reused.auth).toBe(uint8ArrayToBase64Url(authBytes));

    const createdSubscription = {
      endpoint: 'https://push.example.test/new',
      getKey: (name: string) =>
        name === 'p256dh' ? p256dhBytes.buffer.slice(0) : authBytes.buffer.slice(0),
    };
    getSubscription.mockResolvedValueOnce(null);
    subscribe.mockResolvedValueOnce(createdSubscription);
    const created = await ensurePushSubscription('https://reminder.example.test');
    expect(subscribe).toHaveBeenCalledWith({
      userVisibleOnly: true,
      applicationServerKey: expect.any(Uint8Array),
    });
    expect(created.endpoint).toBe('https://push.example.test/new');
  });
});

describe('提醒 API 客户端：创建 / 恢复 active / 取消 / 错误映射', () => {
  it('createReminder 固定 threshold_min=3、默认 include_scheduled=1，并带 X-Owner-Token', async () => {
    vi.stubGlobal('localStorage', memoryStorage());
    const token = getOrCreateOwnerToken();
    const fetchSpy = vi.fn(async () =>
      jsonResponse(201, {
        id: 'rem-1',
        status: 'active',
        expiresAt: '2026-12-28T12:45:00.000Z',
      }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const basePayload = buildReminderPayload(kmbFavorite, { lang: 'zh-CN', subscription });
    expect(basePayload).not.toBeNull();
    const payload: ReminderCreatePayload = { ...(basePayload as ReminderCreatePayload) };
    payload.threshold_min = 10;
    delete payload.include_scheduled;

    const created = await createReminder('https://reminder.example.test/', payload);
    expect(created).toEqual({
      id: 'rem-1',
      status: 'active',
      expiresAt: '2026-12-28T12:45:00.000Z',
    });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://reminder.example.test/api/reminders');
    expect(init.method).toBe('POST');
    const headers = new Headers(init.headers);
    expect(headers.get('X-Owner-Token')).toBe(token);
    expect(headers.get('Content-Type')).toBe('application/json');
    const sent = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(sent.threshold_min).toBe(3);
    expect(sent.include_scheduled).toBe(1);
    expect(sent.operator).toBe('KMB');
    expect(sent.route_id).toBe('33A');
  });

  it('listActiveReminders 恢复 active 状态并精确匹配收藏字段', async () => {
    vi.stubGlobal('localStorage', memoryStorage());
    const token = getOrCreateOwnerToken();
    const activeReminder = {
      id: 'rem-active',
      operator: 'KMB',
      routeId: '33A',
      routeNumber: '33A',
      destLabel: '如心广场',
      stopId: 'D580682442940BB2',
      stopName: '如心广场巴士总站',
      serviceType: '1',
      bound: 'O',
      thresholdMin: 3,
      includeScheduled: true,
      lang: 'zh-CN',
      status: 'active',
      createdAt: '2026-12-28T12:00:00.000Z',
      expiresAt: '2026-12-28T12:45:00.000Z',
      firedAt: null,
      lastEtaMin: null,
    };
    const fetchSpy = vi.fn(async () => jsonResponse(200, { reminders: [activeReminder] }));
    vi.stubGlobal('fetch', fetchSpy);

    const reminders = await listActiveReminders('https://reminder.example.test');
    expect(reminders).toHaveLength(1);
    expect(reminders[0]).toMatchObject({ id: 'rem-active', status: 'active', thresholdMin: 3 });
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://reminder.example.test/api/reminders');
    expect(init.method).toBe('GET');
    expect(new Headers(init.headers).get('X-Owner-Token')).toBe(token);

    const fields = buildReminderFields(kmbFavorite, { lang: 'zh-CN' });
    expect(fields).not.toBeNull();
    expect(reminderMatchesFields(reminders[0]!, fields!)).toBe(true);

    const otherFavorite = makeFavorite('CTB', {
      routeNumber: '1',
      stopId: 'CTB:002403',
      bound: 'I',
    });
    const otherFields = buildReminderFields(otherFavorite, { lang: 'zh-HK' });
    expect(otherFields).not.toBeNull();
    expect(reminderMatchesFields(reminders[0]!, otherFields!)).toBe(false);
  });

  it('cancelReminder 调用 DELETE /api/reminders/:id 并返回 cancelled', async () => {
    vi.stubGlobal('localStorage', memoryStorage());
    const token = getOrCreateOwnerToken();
    const fetchSpy = vi.fn(async () =>
      jsonResponse(200, { id: 'rem-active', status: 'cancelled' }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const result = await cancelReminder('https://reminder.example.test', 'rem-active');
    expect(result).toEqual({ id: 'rem-active', status: 'cancelled' });
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://reminder.example.test/api/reminders/rem-active');
    expect(init.method).toBe('DELETE');
    expect(new Headers(init.headers).get('X-Owner-Token')).toBe(token);
  });

  it('409 active_limit_reached 与网络错误映射为可提示错误；空 apiBase 不发请求', async () => {
    vi.stubGlobal('localStorage', memoryStorage());
    const payload = buildReminderPayload(kmbFavorite, { lang: 'zh-CN', subscription });
    expect(payload).not.toBeNull();

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(409, { error: 'active_limit_reached', message: '每个设备最多 3 条 active 提醒' }),
      ),
    );
    await expect(
      createReminder('https://reminder.example.test', payload as ReminderCreatePayload),
    ).rejects.toMatchObject({ code: 'active_limit_reached', status: 409 });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline');
      }),
    );
    await expect(
      createReminder('https://reminder.example.test', payload as ReminderCreatePayload),
    ).rejects.toMatchObject({ code: 'network' });

    const noFetch = vi.fn();
    vi.stubGlobal('fetch', noFetch);
    await expect(
      createReminder('', payload as ReminderCreatePayload),
    ).rejects.toBeInstanceOf(PushReminderError);
    await expect(listActiveReminders('')).rejects.toMatchObject({ code: 'api_not_configured' });
    await expect(cancelReminder('', 'rem-1')).rejects.toMatchObject({ code: 'api_not_configured' });
    expect(noFetch).not.toHaveBeenCalled();
  });
});