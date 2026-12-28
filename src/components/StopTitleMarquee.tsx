import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Locale } from '../types/transit';
import { buildStopTitleMarqueeKeyframes, planStopTitleMarquee } from '../utils/stopTitleMarquee';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function initialReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export interface StopTitleMarqueeProps {
  id: string;
  text: string;
  locale: Locale;
  className?: string;
}

/**
 * 站点详情抽屉标题：仅单一文本节点（完整站名只朗读一次），
 * 溢出时通过 ResizeObserver/字体加载/站名变化重新测量并启用纯 CSS 跑马灯。
 */
export function StopTitleMarquee({
  id,
  text,
  locale,
  className = '',
}: StopTitleMarqueeProps) {
  const reactId = useId();
  const animationName = `stop-title-marquee-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const containerRef = useRef<HTMLHeadingElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const [metrics, setMetrics] = useState({ scrollWidth: 0, clientWidth: 0 });
  const [reducedMotion, setReducedMotion] = useState(initialReducedMotion);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = (): void => setReducedMotion(media.matches);
    update();
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', update);
      return () => media.removeEventListener('change', update);
    }
    media.addListener?.(update);
    return () => media.removeListener?.(update);
  }, []);

  useIsomorphicLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = (): void => {
      const next = {
        // 静态 truncate 内层 span 的 scrollWidth 才能拿到完整文本宽度
        scrollWidth: Math.max(element.scrollWidth, textRef.current?.scrollWidth ?? 0),
        clientWidth: element.clientWidth,
      };
      setMetrics((previous) =>
        previous.scrollWidth === next.scrollWidth && previous.clientWidth === next.clientWidth
          ? previous
          : next,
      );
    };
    measure();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(element);
    } else if (typeof window !== 'undefined') {
      window.addEventListener('resize', measure);
    }
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (fonts?.ready) void fonts.ready.then(measure).catch(() => undefined);

    return () => {
      observer?.disconnect();
      if (typeof window !== 'undefined') window.removeEventListener('resize', measure);
    };
  }, [text, locale]);

  const plan = planStopTitleMarquee({ ...metrics, reducedMotion });
  const keyframes =
    plan.mode === 'marquee' ? buildStopTitleMarqueeKeyframes(animationName, plan) : '';

  return (
    <>
      {keyframes ? <style>{keyframes}</style> : null}
      <h2
        id={id}
        ref={containerRef}
        data-stop-title-marquee="true"
        data-marquee-mode={plan.mode}
        data-marquee-distance={plan.distance > 0 ? plan.distance.toFixed(2) : undefined}
        className={`block min-w-0 max-w-full overflow-hidden text-stop-title whitespace-nowrap text-[var(--color-text)] ${
          plan.mode === 'marquee' ? 'stop-title-marquee-fade' : ''
        } ${className}`}
      >
        {plan.mode === 'marquee' ? (
          <span
            ref={textRef}
            className="stop-title-marquee-track inline-block whitespace-nowrap"
            style={{
              animationName,
              animationDuration: `${plan.totalSeconds.toFixed(3)}s`,
            }}
          >
            {text}
          </span>
        ) : (
          <span ref={textRef} className="block truncate">{text}</span>
        )}
      </h2>
    </>
  );
}