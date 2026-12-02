import { Crown, Users } from 'lucide-react';
import { useSession } from '../App';
import { ago, useData } from '../data';
import { Card, Empty, ErrorBox, PageHead, SkelRows } from '../ui';

interface LinuxUser { user: string; uid: number; name: string; role: string; owner: boolean; locked: boolean; apps: string[] }
interface WebSession { login: string; created: number; last_seen: number; ip: string; ua: string }

const ROLE: Record<string, [string, string]> = {
  admin: ['Super admin', 'chip-info'], developer: ['Dasturchi', 'chip-ok'], viewer: ['Kuzatuvchi', 'chip-mute'], none: ["Rolsiz", 'chip-mute'],
};

export default function Team({ sessions: showSessions = true }: { sessions?: boolean }) {
  const me = useSession().user;
  const users = useData<{ users: LinuxUser[] }>('/api/v1/users', undefined, 60000);
  const sessions = useData<{ sessions: WebSession[] }>(showSessions ? '/api/sessions' : null, undefined, 30000);

  return (
    <>
      {showSessions && <PageHead icon={Users} title="Sessiyalar" sub="Kim hozir panelga kirgan va server foydalanuvchilari" />}
      <div className="grid g3">
        {[['Super admin', 'chip-info', "Hamma narsa: loyihalar, server, dasturchilar, adminlar. Faqat super adminlarni server egasi boshqaradi."],
          ['Admin', 'chip-warn', "Faqat super admin bergan huquqlar: masalan loyihalar va monitoring."],
          ['Dasturchi', 'chip-ok', "Faqat o'z muhiti: o'z loyihalari, o'z CPU/RAM ulushi, hamkor qilingan loyihalar."]].map(([n, c, d]) => (
          <div key={n} className="card card-pad"><span className={`chip ${c}`}>{n}</span><p className="muted" style={{ margin: '10px 0 0', fontSize: 13.5 }}>{d}</p></div>
        ))}
      </div>

      {showSessions && <Card title="Panel sessiyalari (GitHub)" action={<span className="dim" style={{ fontSize: 12.5 }}>Siz: @{me.login}</span>}>
        {!sessions.data ? <SkelRows n={2} /> : sessions.data.sessions.length === 0 ? <Empty title="Faol sessiya yo'q" /> : (
          <div className="scroll-x"><table className="tbl" style={{ minWidth: 640 }}>
            <thead><tr><th>GitHub</th><th>Manzil</th><th>Brauzer</th><th>Kirgan</th><th>Oxirgi faollik</th></tr></thead>
            <tbody>{sessions.data.sessions.map((s, i) => (
              <tr key={i}><td><b>@{s.login}</b></td><td className="mono">{s.ip}</td><td className="muted truncate" style={{ maxWidth: 260 }}>{s.ua}</td><td className="muted">{ago(s.created)}</td><td className="muted">{ago(s.last_seen)}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>}

      <Card title="Server foydalanuvchilari (Linux)">
        {users.error && <div style={{ padding: '0 20px 16px' }}><ErrorBox error={users.error} /></div>}
        {!users.data ? <SkelRows n={2} /> : (
          users.data.users.map((u) => {
            const [label, cls] = ROLE[u.role] || [u.role, 'chip-mute'];
            return (
              <div key={u.user} className="row-line" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, padding: '14px 20px' }}>
                <span className="avatar" style={{ width: 40, height: 40 }}>{u.user[0].toUpperCase()}</span>
                <span className="grow"><b style={{ display: 'block' }}>{u.name || u.user}</b><span className="dim" style={{ fontSize: 12.5 }}>{u.user} · uid {u.uid}{u.apps?.length ? ` · ${u.apps.length} loyiha` : ''}</span></span>
                {u.owner && <span className="chip chip-warn"><Crown size={13} />Server egasi</span>}
                <span className={`chip ${cls}`}>{label}</span>
                {u.locked && <span className="chip chip-bad">Bloklangan</span>}
              </div>
            );
          })
        )}
      </Card>
    </>
  );
}
