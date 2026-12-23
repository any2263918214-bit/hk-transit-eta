import { StarIcon } from './icons';

export interface FavoriteStarButtonProps {
  active: boolean;
  onToggle: () => void;
  /** 无障碍标签（根据当前状态由调用方提供） */
  label: string;
  className?: string;
}

/** 收藏星标按钮（触控区 44×44，选中态填充） */
export function FavoriteStarButton({ active, onToggle, label, className = '' }: FavoriteStarButtonProps) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      title={label}
      onClick={onToggle}
      className={`inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors ${
        active ? 'text-warning' : 'text-muted hover:text-ink'
      } ${className}`}
    >
      <StarIcon filled={active} className="h-5 w-5" />
    </button>
  );
}
