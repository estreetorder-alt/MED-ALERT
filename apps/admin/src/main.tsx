import '@fontsource-variable/public-sans';
import { CATEGORY_LABELS, COMPAT_LABELS, type DeviceModel } from '@medalert/shared';
import { StrictMode, useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { api, token } from './api';
import { CheckinChart } from './chart';
import './styles.css';

const when = (ms: number | null) => (ms ? new Date(ms).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Never');
const words = (s: string | null) => (s ? s[0].toUpperCase() + s.slice(1).replaceAll('_', ' ') : '');
const TONE: Record<string, string> = {
  active: 'good', confirmed: 'good', resolved: 'good', sent: 'good', delivered: 'good', confirmed_late: 'warn', pending: 'warn', queued: 'warn', simulated: 'warn', in_progress: 'warn', cancelled: 'muted',
  suspended: 'bad', missed: 'bad', help_requested: 'bad', failed: 'bad', not_configured: 'bad', open: 'bad',
};
const State = ({ s }: { s: string }) => <span className={`state ${TONE[s] ?? ''}`}>{words(s)}</span>;

function useData<T = any>(path: string, everyMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const reload = useCallback(() => api<T>('GET', path).then((d) => { setData(d); setError(''); }, (e) => setError(e.message)), [path]);
  useEffect(() => {
    setData(null);
    reload();
    const t = everyMs ? setInterval(reload, everyMs) : undefined;
    return () => clearInterval(t);
  }, [reload, everyMs]);
  return { data, error, reload };
}

type Column<T> = [string, (row: T) => ReactNode];
function Table<T extends { id?: string }>({ rows, columns, empty, onOpen }: { rows: T[] | null; columns: Column<T>[]; empty: string; onOpen?: (r: T) => void }) {
  if (!rows) return <p className="muted">Loading</p>;
  if (!rows.length) return <p className="muted">{empty}</p>;
  return (
    <div className="scroll"><table><thead><tr>{columns.map(([h]) => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r, i) => (
        <tr key={r.id ?? i} className={onOpen && 'link'} tabIndex={onOpen && 0} onClick={() => onOpen?.(r)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpen?.(r)}>
          {columns.map(([h, f]) => <td key={h}>{f(r)}</td>)}
        </tr>))}</tbody></table></div>
  );
}
const Page = ({ title, tools, error, children }: { title: string; tools?: ReactNode; error?: string; children: ReactNode }) => (
  <><div className="bar"><h1>{title}</h1>{tools}</div>{error && <div className="error" role="alert">{error}</div>}{children}</>
);

function Overview() {
  const { data: d, error } = useData('/admin/overview', 30_000);
  if (!d) return <Page title="Overview" error={error}><p className="muted">{error ? '' : 'Loading'}</p></Page>;
  const count = (list: any[], ...s: string[]) => list.filter((x) => s.includes(x.status)).reduce((t, x) => t + x.n, 0);
  return (
    <Page title="Overview" error={error}>
      {d.environment !== 'production' && <div className="note">Test mode. Messages are simulated and nobody receives them.</div>}
      {!d.messaging.email && !d.messaging.sms && <div className="error">No email or text provider is set up. Emergency contacts cannot be reached.</div>}
      <div className="tiles">
        {([['Open SOS', d.openSos], ['Open missed check-ins, 24 h', d.openMissed], ['Failed messages, 24 h', d.failed24], ['Open support requests', d.support], ['Active users, 7 days', d.activeWeek], ['All users', d.users]] as [string, number][])
          .map(([l, n]) => <div className="tile" key={l}><b>{n.toLocaleString()}</b><span>{l}</span></div>)}
      </div>
      <section className="panel"><h2>Check-ins, last 14 days</h2><CheckinChart rows={d.checkins} /></section>
      <div className="two">
        <section className="panel"><h2>Messages, last 14 days</h2>
          <Table rows={['push', 'email', 'sms'].map((c) => { const m = d.channels.filter((x: any) => x.channel === c); return { id: c, sent: count(m, 'sent', 'delivered'), test: count(m, 'simulated'), bad: count(m, 'failed', 'not_configured') }; })}
            columns={[['Channel', (r) => ({ push: 'Phone', email: 'Email', sms: 'Text' } as any)[r.id]], ['Sent', (r) => r.sent], ['Simulated', (r) => r.test], ['Not sent', (r) => r.bad]]} empty="" /></section>
        <section className="panel"><h2>Medication doses, last 14 days</h2>
          <Table rows={d.doses.map((x: any) => ({ id: x.status, n: x.n }))} columns={[['Result', (r: any) => ({ taken: 'Taken', skipped: 'Skipped', missed: 'Not confirmed', pending: 'Waiting' } as any)[r.id]], ['Doses', (r: any) => r.n]]} empty="No doses yet." /></section>
        <section className="panel"><h2>SOS events, last 14 days</h2>
          <Table rows={d.sos.map((x: any) => ({ ...x, id: x.trigger_type + x.outcome }))} columns={[['Started by', (r: any) => words(r.trigger_type)], ['Result', (r: any) => <State s={r.outcome} />], ['Events', (r: any) => r.n]]} empty="No SOS events." /></section>
        <section className="panel"><h2>Connected device health</h2>
          <Table rows={d.integrations} columns={[['Model', (r: any) => `${r.manufacturer}: ${r.model}`], ['Devices', (r: any) => r.devices], ['With errors', (r: any) => r.with_errors]]} empty="No devices connected yet." /></section>
      </div>
    </Page>
  );
}

function Users({ admin }: { admin: boolean }) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [id, setId] = useState<string | null>(null);
  const { data, error } = useData<any[]>(`/admin/users?q=${encodeURIComponent(q)}`);
  if (id) return <UserDetail id={id} admin={admin} back={() => setId(null)} />;
  return (
    <Page title="Users" error={error} tools={<form className="bar" onSubmit={(e) => { e.preventDefault(); setQ(text); }}><input aria-label="Search users" placeholder="Name, email or phone" value={text} onChange={(e) => setText(e.target.value)} /><button className="main">Search</button></form>}>
      <section className="panel"><Table rows={data} onOpen={(r) => setId(r.id)} empty="No users match."
        columns={[['Name', (u) => u.name || 'Not set'], ['Email or phone', (u) => u.email ?? u.phone], ['Role', (u) => words(u.role)], ['Status', (u) => <State s={u.status} />], ['Last seen', (u) => when(u.last_seen_at)], ['Joined', (u) => when(u.created_at)]]} /></section>
    </Page>
  );
}
function UserDetail({ id, admin, back }: { id: string; admin: boolean; back: () => void }) {
  const { data: d, error, reload } = useData(`/admin/users/${id}`);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState('');
  if (!d) return <Page title="User" error={error} tools={<button onClick={back}>Back to users</button>}><p /></Page>;
  const next = d.user.status === 'active' ? 'suspended' : 'active';
  const act = (path: string, body: object) => api('POST', `/admin/users/${id}/${path}`, body).then(() => { setReason(''); setProblem(''); reload(); }, (e) => setProblem(e.message));
  return (
    <Page title={d.user.name || 'Unnamed user'} error={error || problem} tools={<button onClick={back}>Back to users</button>}>
      <div className="two">
        <section className="panel"><h2>Account</h2>
          <div>{d.user.email ?? d.user.phone}<br />Time zone: {d.user.time_zone}<br />Emergency contacts: {d.contacts}<br />Status: <State s={d.user.status} /></div>
          <p className="muted">Medical information is not available to staff. Viewing this page is recorded.</p></section>
        {admin && <section className="panel"><h2>Actions</h2>
          <label>Role <select value={d.user.role} onChange={(e) => act('role', { role: e.target.value })}><option value="user">User</option><option value="support">Support</option><option value="admin">Admin</option></select></label>
          {next === 'suspended' && <div className="note">Suspending signs them out and stops their check-ins and reminders. Contact them first.</div>}
          <input aria-label="Reason" placeholder="Reason (required)" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button className={next === 'suspended' ? 'danger' : 'main'} disabled={reason.trim().length < 5} onClick={() => act('status', { status: next, reason })}>{next === 'suspended' ? 'Suspend account' : 'Reactivate account'}</button></section>}
      </div>
      <section className="panel"><h2>Phones and browsers</h2><Table rows={d.devices} empty="Not signed in anywhere." columns={[['Name', (x: any) => x.name], ['Type', (x: any) => x.platform], ['Notifications', (x: any) => (x.notifications_allowed === null ? 'Unknown' : x.notifications_allowed ? 'Allowed' : 'Off')], ['Last seen', (x: any) => when(x.last_seen_at)]]} /></section>
      <section className="panel"><h2>Recent check-ins</h2><Table rows={d.checkins} empty="None yet." columns={[['Due', (x: any) => when(x.scheduled_for)], ['Result', (x: any) => <State s={x.status} />], ['Possible reason', (x: any) => words(x.miss_reason)]]} /></section>
    </Page>
  );
}

const Filter = ({ on, set, label }: { on: boolean; set: (v: boolean) => void; label: string }) => <label><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /> {label}</label>;

function Checkins() {
  const [missed, setMissed] = useState(false);
  const { data, error } = useData<any[]>(`/admin/checkins${missed ? '?missed=1' : ''}`, 30_000);
  return <Page title="Check-ins" error={error} tools={<Filter on={missed} set={setMissed} label="Missed only" />}><section className="panel"><Table rows={data} empty="No check-ins."
    columns={[['Person', (r) => r.name], ['Check-in', (r) => r.label], ['Due', (r) => when(r.scheduled_for)], ['Result', (r) => <State s={r.status} />], ['Reminders', (r) => r.reminders_sent], ['Snoozes', (r) => r.snooze_count], ['Possible reason', (r) => words(r.miss_reason)]]} /></section></Page>;
}
function Sos() {
  const { data, error } = useData<any[]>('/admin/sos', 10_000);
  return <Page title="SOS events" error={error}><section className="panel"><Table rows={data} empty="No SOS events."
    columns={[['Person', (r) => r.name], ['Started', (r) => when(r.activated_at)], ['Started by', (r) => words(r.trigger_type)], ['Status', (r) => <State s={r.outcome ?? 'open'} />],
      ['Contacts', (r) => `${r.contacts} alerted, ${r.acknowledged ?? 0} answered, ${r.responding ?? 0} responding`], ['Location shared', (r) => (r.has_location ? 'Yes' : 'No')], ['Closed', (r) => (r.ended_at ? `${when(r.ended_at)} by ${r.ended_by}` : 'Still open')]]} /></section></Page>;
}
function Messages() {
  const [failed, setFailed] = useState(false);
  const { data, error } = useData<any[]>(`/admin/notifications${failed ? '?failed=1' : ''}`, 30_000);
  return <Page title="Messages" error={error} tools={<Filter on={failed} set={setFailed} label="Not sent only" />}><section className="panel"><Table rows={data} empty="No messages."
    columns={[['Person', (r) => r.name], ['Type', (r) => words(r.kind)], ['Channel', (r) => r.channel], ['Priority', (r) => (r.critical ? 'Urgent' : 'Normal')], ['Status', (r) => <State s={r.status} />], ['Tries', (r) => r.attempts], ['Created', (r) => when(r.created_at)], ['Problem', (r) => r.error ?? '']]} /></section></Page>;
}
function Models({ admin }: { admin: boolean }) {
  const { data, error, reload } = useData<DeviceModel[]>('/admin/models');
  const [problem, setProblem] = useState('');
  const save = (id: string, patch: object) => api('PATCH', `/admin/models/${id}`, patch).then(reload, (e) => setProblem(e.message));
  return <Page title="Supported devices" error={error || problem}><div className="note">Only choose Fully Supported after a test on the real device. This list is shown to the public.</div><section className="panel"><Table rows={data} empty=""
    columns={[['Device', (m) => <><b>{m.manufacturer}</b><br />{m.model}</>], ['Category', (m) => CATEGORY_LABELS[m.category]], ['Connects by', (m) => m.method],
      ['Support', (m) => admin ? <select aria-label={`Support for ${m.model}`} value={m.compatibility} onChange={(e) => save(m.id, { compatibility: e.target.value })}>{Object.entries(COMPAT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select> : COMPAT_LABELS[m.compatibility]],
      ['Testing', (m) => admin ? <input aria-label={`Testing status of ${m.model}`} defaultValue={m.testing} onBlur={(e) => e.target.value !== m.testing && save(m.id, { testing: e.target.value })} /> : m.testing]]} /></section></Page>;
}
function Support() {
  const { data, error, reload } = useData<any[]>('/admin/support');
  return <Page title="Support requests" error={error}><section className="panel"><Table rows={data} empty="No requests."
    columns={[['From', (r) => <>{r.name}<br /><a href={`mailto:${r.email}`}>{r.email}</a></>], ['Message', (r) => <span style={{ whiteSpace: 'pre-wrap' }}>{r.message}</span>], ['Received', (r) => when(r.created_at)],
      ['Status', (r) => <select aria-label="Status" value={r.status} onChange={(e) => api('PATCH', `/admin/support/${r.id}`, { status: e.target.value }).then(reload)}><option value="open">Open</option><option value="in_progress">In progress</option><option value="resolved">Resolved</option></select>]]} /></section></Page>;
}
function Audit() {
  const { data, error } = useData<any[]>('/admin/audit');
  return <Page title="Staff activity" error={error}><section className="panel"><Table rows={data} empty="No activity." columns={[['When', (r) => when(r.at)], ['Staff member', (r) => r.actor || r.email], ['Action', (r) => words(r.action)], ['Target', (r) => r.target], ['Detail', (r) => r.detail]]} /></section></Page>;
}

function Login({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [sent, setSent] = useState<{ devCode?: string; useTestCode?: boolean } | null>(null);
  const [error, setError] = useState('');
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      if (!sent) { setSent(await api('POST', '/auth/code', { destination: email })); return; }
      const installId = localStorage.getItem('install') ?? crypto.randomUUID();
      localStorage.setItem('install', installId);
      const r = await api('POST', '/auth/verify', { destination: email, code, installId, deviceName: 'Staff dashboard', platform: 'web' });
      if (!r.token) throw new Error('This account is signed in on 5 devices. Remove one in the app first.');
      token.set(r.token);
      onDone();
    } catch (x) { setError((x as Error).message); }
  };
  return (
    <form className="panel login" onSubmit={submit}><h1>MED ALERT Staff</h1>
      <label>Work email<input type="email" required value={email} disabled={!!sent} onChange={(e) => setEmail(e.target.value)} /></label>
      {sent && <label>{sent.useTestCode ? 'Test code' : '6-digit code'}<input inputMode="numeric" autoFocus required value={code} onChange={(e) => setCode(e.target.value)} /></label>}
      {sent?.devCode && <div className="note">Test mode. Your code is {sent.devCode}.</div>}
      {error && <div className="error" role="alert">{error}</div>}
      <button className="main">{sent ? 'Sign in' : 'Continue'}</button></form>
  );
}

function App() {
  const [me, setMe] = useState<{ role: string } | null | undefined>(undefined);
  const [page, setPage] = useState('Overview');
  const load = useCallback(() => { if (!token.get()) return setMe(null); api('GET', '/me').then(setMe, () => setMe(null)); }, []);
  useEffect(load, [load]);
  if (me === undefined) return null;
  if (!me) return <Login onDone={load} />;
  const signOut = () => api('POST', '/auth/sign-out').finally(() => { token.set(null); setMe(null); });
  if (me.role === 'user') return <div className="panel login"><h1>No access</h1><p>This account is not a staff account.</p><button onClick={signOut}>Sign out</button></div>;
  const admin = me.role === 'admin';
  const pages: Record<string, ReactNode> = {
    Overview: <Overview />, 'SOS events': <Sos />, 'Check-ins': <Checkins />, Messages: <Messages />, Users: <Users admin={admin} />, Devices: <Models admin={admin} />, Support: <Support />, ...(admin ? { 'Staff activity': <Audit /> } : {}),
  };
  return <div className="shell"><nav aria-label="Sections"><strong>MED ALERT Staff</strong>{Object.keys(pages).map((p) => <button key={p} aria-current={p === page ? 'page' : undefined} onClick={() => setPage(p)}>{p}</button>)}<button onClick={signOut}>Sign out</button></nav><main>{pages[page]}</main></div>;
}
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
