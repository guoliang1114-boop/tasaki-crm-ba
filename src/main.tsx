import { StrictMode, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Coordination, Materials, Notices } from './coordination';
import { CrmError, crm, useCrm } from './crm';
import type { Session, Staff } from './crm';
import { CustomerDetail, Customers, NewCustomer, ProfileEditor } from './customers';
import { CustomerContact } from './customer-contact';
import { readDemo, saveDemo } from './demo';
import type { DemoState } from './demo';
import { Feedback, Navigation } from './ui';
import { Performance, Workbench } from './workspace';
import './style.css';

const demoMode = import.meta.env.DEV && new URLSearchParams(location.search).get('mode') !== 'crm';

function Login({ user, onLogin, onSignOut }: {
  user: Staff | null; onLogin: (user: Staff) => void; onSignOut: () => Promise<void>;
}) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setPending(true);
    const form = new FormData(event.currentTarget);
    try {
      const result = await crm<Session>('auth/login/', undefined, { username: form.get('username'), password: form.get('password') });
      if (result.user) onLogin(result.user);
    } catch (failure) {
      setError(failure instanceof CrmError ? failure.message : '无法连接 CRM，请重试。');
    } finally {
      setPending(false);
    }
  }

  async function signOut() {
    setPending(true);
    try {
      await onSignOut();
    } catch {
      setError('退出失败，请重试。');
    } finally {
      setPending(false);
    }
  }

  return <section className="login panel">
    <span className="wordmark">TASAKI</span>
    <h1>BA 工作台</h1>
    {user ? <>
      <Feedback error>当前账号没有 BA 权限。</Feedback>
      <button className="button wide" disabled={pending} onClick={() => void signOut()}>退出并切换账号</button>
    </> : <form className="form" onSubmit={(event) => void submit(event)}>
      <label>BA 账号<input name="username" required autoComplete="username" autoCapitalize="none" maxLength={150} /></label>
      <label>密码<input name="password" type="password" required autoComplete="current-password" /></label>
      <button className="button primary wide" disabled={pending}>{pending ? '正在登录…' : '登录'}</button>
    </form>}
    {error && <Feedback error>{error}</Feedback>}
  </section>;
}

function Workspace({ demo, staff, update, onSignOut }: {
  demo?: DemoState; staff?: Staff; update: (state: DemoState) => void; onSignOut?: () => Promise<void>;
}) {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return <>
    <main className="workspace">
      <Routes>
        <Route path="/" element={<Workbench demo={demo} staff={staff} update={update} />} />
        <Route path="/customers" element={<Customers demo={demo} />} />
        <Route path="/customers/:id" element={<CustomerDetail key={pathname} demo={demo} />} />
        <Route path="/customers/:id/contact" element={demo ? <Navigate to="/customers" replace /> : <CustomerContact key={pathname} />} />
        <Route path="/event" element={<Coordination demo={demo} update={update} />} />
        <Route path="/performance" element={<Performance demo={demo} staff={staff} onSignOut={onSignOut} />} />
        <Route path="/customers/new" element={demo ? <NewCustomer data={demo} update={update} /> : <Navigate to="/customers" replace />} />
        <Route path="/customers/select" element={demo ? <Customers demo={demo} picking /> : <Navigate to="/customers" replace />} />
        <Route path="/customers/:id/tagging" element={demo ? <ProfileEditor key={pathname} data={demo} update={update} /> : <Navigate to="/customers" replace />} />
        <Route path="/customers/:id/follow-up" element={demo ? <ProfileEditor key={pathname} data={demo} update={update} followup /> : <Navigate to="/customers" replace />} />
        {demo && <>
          <Route path="/materials" element={<Materials />} />
          <Route path="/notices" element={<Notices demo={demo} update={update} />} />
        </>}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </main>
    <Navigation />
  </>;
}

function App() {
  const [demo, setDemo] = useState<DemoState | undefined>(() => demoMode ? readDemo() : undefined);
  const [override, setOverride] = useState<Session>();
  const session = useCrm<Session>(demoMode ? null : 'auth/session/');
  const navigate = useNavigate();
  const current = override ?? session.data;
  function updateDemo(next: DemoState) {
    saveDemo(next);
    setDemo(next);
  }
  async function signOut() {
    setOverride(await crm<Session>('auth/logout/', undefined, {}));
    navigate('/', { replace: true });
  }
  if (demo) return <Workspace demo={demo} update={updateDemo} />;
  if (!current) return <main className="login-screen">
    {session.error ? <Feedback error>{session.error} <button className="text-button" onClick={session.retry}>重试</button></Feedback> : <Feedback>正在连接 CRM…</Feedback>}
  </main>;
  if (current.user?.role !== 'advisor') return <main className="login-screen">
    <Login user={current.user} onLogin={(user) => setOverride({ user })} onSignOut={signOut} />
  </main>;
  return <Workspace staff={current.user} update={updateDemo} onSignOut={signOut} />;
}

createRoot(document.getElementById('root')!).render(<StrictMode><HashRouter future={{
  v7_startTransition: true, v7_relativeSplatPath: true,
}}><App /></HashRouter></StrictMode>);
