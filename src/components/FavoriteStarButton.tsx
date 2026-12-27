import { useEffect, useRef, useState } from 'react';
import { StarIcon } from './icons';

export interface FavoriteStarButtonProps {
  active: boolean;
  onToggle: () => void;
  /** 无障碍标签（根据当前状态由调用方提供） */
  label: string;
  /** md = 44×44 触控区（默认）；sm = 36×36 视觉，伪元素扩热区至 44×44 */
  size?: 'md' | 'sm';
  className?: string;
}

/** 轻量空心星标按钮（默认 44×44 触控热区，选中态填充；状态变化触发一次克制微缩放） */
export function FavoriteStarButton({
  active,
  onToggle,
  label,
  size = 'md',
  className = '',
}: FavoriteStarButtonProps) {
  const sizeClass = size === 'sm' ? 'h-9 w-9' : 'h-11 w-11';
  const [pulse, setPulse] = useState(false);
  const didMountRef = useRef(false);

  useEffect(() => {
    if (!didMountRef.current) {
      didMountRef.current = true;
      return;
    }
    setPulse(true);
    const timer = window.setTimeout(() => setPulse(false), 280);
    return () => window.clearTimeout(timer);
  }, [active]);

  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      title={label}
      onClick={onToggle}
      className={`tap-44 pressable inline-flex ${sizeClass} shrink-0 items-center justify-center rounded-full bg-transparent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-tint)] ${
        active ? 'text-[var(--color-warning)]' : 'text-[var(--color-text-muted)]'
      } ${pulse ? 'star-pop' : ''} ${className}`}
    >
      <StarIcon filled={active} className={size === 'sm' ? 'h-[18px] w-[18px]' : 'h-[20px] w-[20px]'} />
    </button>
  );
}
