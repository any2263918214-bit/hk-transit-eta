import type { ReactNode, SVGProps } from 'react';

export type IconProps = SVGProps<SVGSVGElement>;

function IconFrame({ children, ...props }: IconProps & { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={24}
      height={24}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

/** 附近 — 定位图钉（激活态实心） */
export function NearbyIcon({ filled = false, ...props }: IconProps & { filled?: boolean }) {
  if (filled) {
    return (
      <svg
        viewBox="0 0 24 24"
        width={24}
        height={24}
        fill="currentColor"
        aria-hidden="true"
        focusable="false"
        {...props}
      >
        <path d="M12 2.2c-3.7 0-6.7 3-6.7 6.7 0 4.9 5.6 10.4 6.1 10.9a.85.85 0 0 0 1.2 0c.5-.5 6.1-6 6.1-10.9 0-3.7-3-6.7-6.7-6.7Zm0 9.2a2.6 2.6 0 1 1 0-5.2 2.6 2.6 0 0 1 0 5.2Z" />
      </svg>
    );
  }
  return (
    <IconFrame {...props}>
      <path d="M12 21.2s6.6-5.6 6.6-11.6a6.6 6.6 0 1 0-13.2 0c0 6 6.6 11.6 6.6 11.6Z" />
      <circle cx="12" cy="9.6" r="2.4" />
    </IconFrame>
  );
}

/** 搜索 — 放大镜（激活态镜片实心 + 加粗手柄） */
export function SearchIcon({ filled = false, ...props }: IconProps & { filled?: boolean }) {
  if (filled) {
    return (
      <svg
        viewBox="0 0 24 24"
        width={24}
        height={24}
        fill="none"
        stroke="currentColor"
        strokeWidth={2.3}
        strokeLinecap="round"
        aria-hidden="true"
        focusable="false"
        {...props}
      >
        <circle cx="11" cy="11" r="7" fill="currentColor" stroke="none" />
        <path d="M20 20l-4.1-4.1" />
      </svg>
    );
  }
  return (
    <IconFrame {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-3.6-3.6" />
    </IconFrame>
  );
}

/** 收藏 — 星标（支持选中填充） */
export function StarIcon({ filled = false, ...props }: IconProps & { filled?: boolean }) {
  return (
    <IconFrame {...props}>
      <path
        d="M12 3.6l2.55 5.17 5.7.83-4.13 4.02.98 5.68L12 16.62 6.9 19.3l.98-5.68L3.75 9.6l5.7-.83L12 3.6z"
        fill={filled ? 'currentColor' : 'none'}
      />
    </IconFrame>
  );
}

/** 导航 — 斜右上纸飞机箭头 */
export function NavigationArrowIcon(props: IconProps) {
  return (
    <IconFrame {...props}>
      <path d="M21 3 3 10.5l7.5 3L14 21 21 3Z" />
    </IconFrame>
  );
}

/** 关闭 — X */
export function CloseIcon(props: IconProps) {
  return (
    <IconFrame {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </IconFrame>
  );
}

/** 刷新 — 圆弧箭头 */
export function RefreshIcon(props: IconProps) {
  return (
    <IconFrame {...props}>
      <path d="M20 12a8 8 0 1 1-2.34-5.66" />
      <path d="M20 4.5V10h-5.5" />
    </IconFrame>
  );
}

/** 展开/收起 — 向下箭头 */
export function ChevronDownIcon(props: IconProps) {
  return (
    <IconFrame {...props}>
      <path d="M6 9l6 6 6-6" />
    </IconFrame>
  );
}

/** 右侧指示 — 向右尖括号 */
export function ChevronRightIcon(props: IconProps) {
  return (
    <IconFrame {...props}>
      <path d="M9 6l6 6-6 6" />
    </IconFrame>
  );
}

/** 备份 — 收纳盒 */
export function ArchiveIcon(props: IconProps) {
  return (
    <IconFrame {...props}>
      <path d="M4 8.5h16v10.2a1.3 1.3 0 0 1-1.3 1.3H5.3A1.3 1.3 0 0 1 4 18.7V8.5Z" />
      <path d="M3.2 4.8h17.6v3.7H3.2z" />
      <path d="M9.5 12.8h5" />
    </IconFrame>
  );
}

/** 更多操作 — 三点 */
export function MoreIcon(props: IconProps) {
  return (
    <IconFrame {...props}>
      <circle cx="5.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
    </IconFrame>
  );
}

/** 定位 — 小准星（低调状态行用） */
export function LocateIcon(props: IconProps) {
  return (
    <IconFrame {...props}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
    </IconFrame>
  );
}

/** 路线 — 起讫点连线（详情副标题小图标） */
export function RoutePathIcon(props: IconProps) {
  return (
    <IconFrame {...props}>
      <circle cx="5.5" cy="18.5" r="2.5" />
      <circle cx="18.5" cy="5.5" r="2.5" />
      <path d="M8 18.5h4.5a4 4 0 0 0 4-4V8" />
    </IconFrame>
  );
}
