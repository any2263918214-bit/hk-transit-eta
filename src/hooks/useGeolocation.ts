import { useCallback, useEffect, useRef, useState } from 'react';

export type GeolocationStatus = 'idle' | 'locating' | 'granted' | 'denied' | 'unavailable' | 'timeout';

export interface GeoCoords {
  lat: number;
  lng: number;
  accuracy: number;
}

export interface GeolocationState {
  status: GeolocationStatus;
  coords: GeoCoords | null;
  errorMessage: string | null;
  /** 手动触发/重试定位 */
  requestLocation: () => void;
}

/**
 * 封装浏览器 Geolocation API 的状态机。
 * - 权限拒绝 → denied；位置不可用 → unavailable；超时 → timeout
 * - 不自动请求权限，由调用方在用户交互或挂载时调用 requestLocation()
 */
export function useGeolocation(): GeolocationState {
  const [status, setStatus] = useState<GeolocationStatus>('idle');
  const [coords, setCoords] = useState<GeoCoords | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const requestLocation = useCallback(() => {
    const seq = ++requestSeqRef.current;
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setStatus('unavailable');
      setErrorMessage('Geolocation is not supported on this device');
      return;
    }

    setStatus('locating');
    setErrorMessage(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (!requestSeqRef.current !== seq) return;
        if (!mountedRef.current || requestSeqRef.current !== seq) return;
        setCoords({
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          accuracy: position.coords.accuracy,
        });
        setStatus('granted');
      },
      (error) => {
        if (!mountedRef.current || requestSeqRef.current !== seq) return;
        if (error.code === error.PERMISSION_DENIED) {
          setStatus('denied');
        } else if (error.code === error.TIMEOUT) {
          setStatus('timeout');
        } else {
          setStatus('unavailable');
        }
        setErrorMessage(error.message || null);
      },
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  }, []);

  return { status, coords, errorMessage, requestLocation };
}
