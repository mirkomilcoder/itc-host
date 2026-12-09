import { navigate } from '../../ui';
import { Ic } from '../kit';
import { useT } from '../i18n';
import { TEMPLATES, templateUrl } from '../templates';

const TICON: Record<string, string> = { web: 'globe', worker: 'cpu', static: 'layers', postgres: 'db', redis: 'db' };
export default function Templates() {
  const t = useT();
  return (
    <div className="dwrap"><h1>{t('Templates')}</h1>
      <p className="mut" style={{ margin: '8px 0 30px', fontSize: 15 }}>{t('Start a project from a known-good setup. Nothing runs until you deploy.')}</p>
      <div className="pgrid" style={{ gridTemplateColumns: 'repeat(auto-fill,minmax(300px,1fr))' }}>
        {TEMPLATES.map((x) => (
          <div key={x.id} className="pc2" style={{ padding: 22, display: 'grid', gap: 12, cursor: 'default' }}>
            <span className="sic" style={{ width: 44, height: 44, borderRadius: 11, display: 'grid', placeItems: 'center', background: 'var(--s2)' }}><Ic n={x.i} s={20} /></span>
            <h3 style={{ fontSize: 16 }}>{x.n}</h3><p className="mut">{x.d}</p>
            <div className="row" style={{ gap: 6 }}>{x.parts.map(([n, ty]) => <span key={n} className="tag"><Ic n={TICON[ty] || 'box'} s={11} /> {n}</span>)}</div>
            <div><button className="btn out" onClick={() => navigate(templateUrl(x))}>{t('Deploy template')}</button></div>
          </div>))}
      </div>
    </div>
  );
}
