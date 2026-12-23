import { useEffect, useState } from 'react';

function readVisible(): boolean {
  if (typeof document === 'undefined') return true;
  return document.visibilityState !== 'hidden';
}

/** 监听页面可见性；切到后台返回 false（供轮询暂停/恢复） */
export function usePageVisible(): boolean {
  const [visible, setVisible] = useState<boolean>(readVisible);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const update = (): void => setVisible(readVisible());
    document.addEventListener('visibilitychange', update);
    update();
    return () => document.removeEventListener('visibilitychange', update);
  }, []);

  return visible;
}
