/** A not-yet-redesigned admin tool rendered with its classic styles inside the new frame. */
import type { ReactNode } from 'react';
import { usePrefs } from '../store';
export default function Legacy({ children }: { children: ReactNode }) {
  const { theme } = usePrefs();
  return <div className="wrap" style={{ maxWidth: 1400 }}><div className="lg lgin" data-theme={theme}>{children}</div></div>;
}
