import type { ReactNode } from 'react';
import { ArrowLeft, type LucideIcon } from 'lucide-react';
import { Link } from '../ui';

export type SubItem = [key: string, label: string, icon: LucideIcon];

/**
 * Render-style inner layout: a narrow column with "← back", the object's name and
 * its own sections (grouped under small caps headings), and the page body beside it.
 * On phones the column becomes a scrolling row of tabs above the body.
 */
export function SubLayout({ back, backLabel, title, icon: Icon, groups, active, onPick, children }: {
  back: string; backLabel: string; title: string; icon: LucideIcon;
  groups: [heading: string, items: SubItem[]][]; active: string; onPick: (k: string) => void; children: ReactNode;
}) {
  return (
    <div className="sub-layout">
      <nav className="sub-nav" aria-label={`${title} bo'limlari`}>
        <Link to={back} className="sub-back"><ArrowLeft size={15} />{backLabel}</Link>
        <div className="sub-title"><Icon size={20} strokeWidth={1.9} /><b className="truncate">{title}</b></div>
        {groups.map(([heading, items]) => (
          <div key={heading || 'main'} className="sub-group">
            {heading && <div className="sub-head">{heading}</div>}
            {items.map(([k, label, I]) => (
              <button key={k} className="sub-item" aria-current={active === k ? 'page' : undefined} onClick={() => onPick(k)}>
                <I size={17} strokeWidth={1.9} /><span className="truncate">{label}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>
      <div className="sub-body">{children}</div>
    </div>
  );
}
