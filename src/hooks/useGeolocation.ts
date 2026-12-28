import { useCallback, useEffect, useRef, useState } from 'react';
import {
  GeolocationEngine,
  type GeoCoords,
  type GeolocationSnapshot,
  type GeolocationStatus,
} from '../utils/geolocation';

export type { GeoCoords, GeolocationStatus } from '../utils/geolocation';

export interface GeolocationState {
  status: GeolocationStatus;
  coords: GeoCoords | null;
  errorMessage: string | null;
  /** 后台精确定位进行中（已有缓存/粗坐标时仍保持可展示状态） */
  refreshing?: boolean;
  /** 手动触发/重试定位：始终发起全新两阶段请求，不读取旧 localStorage 缓存 */
  requestLocation: () => void;
  /** 取消在途请求并作废旧回调（切换 Tab / 卸载） */
  cancelLocation?: () => void;
}

function initialSnapshot(): GeolocationSnapshot {
  return new GeolocationEngine({ storage: undefined }).getSnapshot();
}

/**
 * 封装浏览器 Geolocation API 的状态机。
 * - 挂载时同步读取 ≤6 小时缓存的最近坐标，附近页可秒开，同时在后台发起新鲜定位
 * - 两阶段请求：先低精度快速首帧，再高精度精修；旧代际回调一律丢弃
 * - 权限拒绝 → denied；位置不可用 → unavailable；超时 → timeout
 */
export function useGeolocation(): GeolocationState {
  const [snapshot, setSnapshot] = useState<GeolocationSnapshot>(initialSnapshot);
  const mountedRef = useRef(true);
  const engineRef = useRef<GeolocationEngine | null>(null);

  if (engineRef.current === null) {
    engineRef.current = new GeolocationEngine({
      onUpdate: (next) => {
        if (mountedRef.current) setSnapshot(next);
      },
    });
  }

  useEffect(() => {
    mountedRef.current = true;
    const engine = engineRef.current;
    return () => {
      mountedRef.current = false;
      engine?.cancel();
    };
  }, []);

  const requestLocation = useCallback(() => {
    engineRef.current?.request();
  }, []);

  const cancelLocation = useCallback(() => {
    engineRef.current?.cancel();
  }, []);

  return {
    status: snapshot.status,
    coords: snapshot.coords,
    errorMessage: snapshot.errorMessage,
    refreshing: snapshot.refreshing,
    requestLocation,
    cancelLocation,
  };
}