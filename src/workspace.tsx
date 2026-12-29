import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useCrm } from './crm';
import type { Dashboard, Staff } from './crm';
import { inviteLabels, notices, tasks } from './demo';
import type { DemoState, InviteStatus } from './demo';
import { Avatar, Feedback, Icon, Section, Selectors, money, shortDate } from './ui';
import type { IconName } from './ui';

const quickActions: { path: string; icon: IconName; label: string }[] = [
  { path: '/customers/new', icon: 'add', label: '新客建档' },
  { path: '/event?scan=1', icon: 'scan', label: '扫码签到' },
  { path: '/customers/select', icon: 'tag', label: '画像补录' },
  { path: '/materials', icon: 'image', label: '素材库' },
];

const taskFilters = [['all', '全部'], ['date', '生日纪念日'], ['event', '活动跟进'], ['sleep', '沉睡唤醒']] as const;
const previewStaff: Staff = { username: '', display_name: '王瑶', role: 'advisor', store: '上海恒隆广场精品店' };

export function AccountStats({ data }: { data?: Dashboard }) {
  return <div className="stat-grid"><div><strong>{data?.customers ?? '—'}</strong><small>名下客户</small></div>
    <div><strong>{data?.members ?? '—'}</strong><small>会员</small></div>
    <div><strong>{data?.prospects ?? '—'}</strong><small>潜客</small></div></div>;
}

export function EventProgress({ invites, counts }: { invites: InviteStatus[]; counts?: Record<InviteStatus, number> }) {
  const statuses = ['confirmed', 'tentative', 'declined', 'invited', 'waitlist', 'attended', 'no_show'] as const;
  const summary = statuses.map((status) => ({ status, count: counts?.[status] ?? invites.filter((state) => state === status).length }));
  const total = summary.reduce((sum, row) => sum + row.count, 0);
  const width = (count: number) => `${count / (total || 1) * 100}%`;
  return <>
    <div className="progress" aria-hidden="true">{summary.filter(({ status }) => status !== 'invited').map(({ status, count }) =>
      <span key={status} className={status} style={{ width: width(count) }} />)}</div>
    <div className="progress-labels">{summary.filter(({ count, status }) => count || status === 'invited').map(({ status, count }) =>
      <span key={status}>{inviteLabels[status]} {count}</span>)}</div>
  </>;
}

export function Workbench({ demo, staff = previewStaff, update }: {
  demo?: DemoState; staff?: Staff; update: (data: DemoState) => void;
}) {
  const [tab, setTab] = useState('all');
  const [feedback, setFeedback] = useState('');
  const dashboard = useCrm<Dashboard>(demo ? null : 'dashboard/');
  const unread = demo ? notices.length - demo.read.length : 0;
  const pending = demo ? tasks.filter((task) => !demo.completed.includes(task.id)) : [];
  const visible = tasks.filter((task) => tab === 'all' || task.group === tab);
  const followups = demo?.customers.filter((customer) => customer.demo?.followUps[0]?.next).slice(0, 5) ?? [];
  const date = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'short' }).format(new Date());
  const activeEvents = demo?.activities.filter(({ status }) => status === 'open') ?? [];
  const latestEvent = activeEvents[0];
  const invites = activeEvents.flatMap(({ invitations }) => Object.values(invitations));
  const monthFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', timeZone: 'Asia/Shanghai' });
  const currentMonth = monthFormat.format(new Date());
  const openedThisMonth = demo?.customers.filter(({ created_at }) =>
    created_at && monthFormat.format(new Date(created_at)) === currentMonth).length;
  const complete = (id: number) => {
    if (!demo) return;
    update({ ...demo, completed: [...demo.completed, id] });
    setFeedback('已标记完成。');
  };

  return <>
    <header className="overview-header workbench-header">
      <div className="brand-line"><span className="wordmark" aria-label="TASAKI">TASAKI</span>
        {demo && <Link to="/notices" aria-label={unread ? `通知，${unread} 条未读` : '通知'} className="icon-button bell">
          <Icon name="bell" size={22} />{unread > 0 && <span className="counter">{unread}</span>}
        </Link>}
      </div>
      <h1>您好，{staff.display_name}</h1>
      <p className="muted">{[staff.store, date].filter(Boolean).join(' · ')}</p>
    </header>
    <section className="panel stats-panel" aria-label={demo ? '本月业绩' : '名下客户统计'}>
      {demo ? <div className="stat-grid">
        <div><strong>{openedThisMonth}</strong><small>本月建档</small></div>
        <div><strong>{Math.round(demo.customers.filter((customer) => customer.demo?.preferences.length).length / demo.customers.length * 100)}%</strong><small>已补录偏好</small></div>
        <div><strong>{invites.filter((status) => status !== 'invited').length}/{invites.length}</strong><small>邀约已回执</small></div>
      </div> : <AccountStats data={dashboard.data} />}
    </section>
    {dashboard.error && <Feedback error>{dashboard.error} <button className="text-button" onClick={dashboard.retry}>重试</button></Feedback>}
    <nav className="panel quick-grid" aria-label="快捷操作">
      {(demo ? quickActions : [{ path: '/customers', icon: 'users' as const, label: '我的客户' }, quickActions[1]]).map(({ path, icon, label }) =>
        <Link key={path} to={path}><Icon name={icon} size={25} /><span>{label}</span></Link>)}
    </nav>
    <Section title="今日待办" action={demo && <span className="muted">待完成 {pending.length} 项</span>}>
      {demo ? <>
        <Selectors values={taskFilters} active={tab} onSelect={setTab} label="待办类别" />
        {visible.map((task) => {
          const customer = demo.customers.find(({ id }) => id === task.id);
          if (!customer) return null;
          const completed = demo.completed.includes(task.id);
          const actionPath = task.action === '写跟进' ? `/customers/${task.id}/follow-up`
            : task.group === 'event' ? '/event' : '/materials?category=script';
          return <div className="list-row task-row" key={task.id}>
            <Link to={`/customers/${task.id}`} className="row-link"><Avatar name={customer.name} />
              <span className="row-content"><span>{customer.name} <span className="badge">{task.tag}</span></span><small>{task.detail}</small></span></Link>
            <div className="task-actions">
              {completed ? <span className="button compact task-action task-completed">已完成</span> : <>
                <Link className="button compact task-action" to={actionPath}>{task.action}</Link>
                <button className="text-button task-mark" type="button" aria-label={`标记完成：${customer.name}`} onClick={() => complete(task.id)}>标记完成</button>
              </>}
            </div>
          </div>;
        })}
        {!visible.length && <p className="muted empty-inline">此类别暂无任务。</p>}
        {feedback && <p className="muted" role="status">{feedback}</p>}
      </> : <p className="muted empty-inline">待办提醒等待 CRM 接入。</p>}
    </Section>
    {followups.length > 0 && <Section title="已安排的跟进">
      {followups.map((customer) => <Link className="list-row" key={customer.id} to={`/customers/${customer.id}/follow-up`}>
        <Avatar name={customer.name} /><span className="row-content">{customer.name}</span>
        <small>{customer.demo?.followUps[0].next}</small><Icon name="next" size={16} />
      </Link>)}
    </Section>}
    {latestEvent && <Section title={latestEvent.name} action={<span className="muted">{latestEvent.date}</span>}>
      <EventProgress invites={Object.values(latestEvent.invitations)} />
      <Link to={`/event?activity=${latestEvent.id}`} className="button primary wide">查看邀约与回执</Link>
    </Section>}
  </>;
}

const periods = [['month', '本月'], ['quarter', '本季'], ['year', '本年']] as const;
const demoPeriods = {
  month: { series: [4, 6, 5, 3], unit: '周' },
  quarter: { series: [11, 13, 18], unit: '月' },
  year: { series: [25, 27, 32, 42], unit: '季' },
};

export function Performance({ demo, staff = previewStaff, onSignOut }: { demo?: DemoState; staff?: Staff; onSignOut?: () => Promise<void> }) {
  const [period, setPeriod] = useState('month');
  const [error, setError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const live = useCrm<Dashboard>(demo ? null : 'dashboard/');
  const { series, unit } = demoPeriods[period as keyof typeof demoPeriods];
  const added = Math.max(0, (demo?.customers.length ?? 7) - 7);
  const counts = series.map((value, index) => index === series.length - 1 ? value + added : value);
  const total = counts.reduce((sum, count) => sum + count, 0);
  const rows = demo?.customers.slice().sort((a, b) => (b.demo?.spend ?? 0) - (a.demo?.spend ?? 0)).slice(0, 4);
  async function signOut() {
    setSigningOut(true);
    setError('');
    try {
      await onSignOut?.();
    } catch {
      setError('退出失败，请重试。');
      setSigningOut(false);
    }
  }
  return <>
    <header className="overview-header"><h1>我的成绩</h1><p className="muted">{[staff.display_name, staff.store].filter(Boolean).join(' · ')}</p></header>
    {demo ? <>
      <div className="surface-padded"><Selectors label="业绩周期" values={periods} active={period} onSelect={setPeriod} /></div>
      <section className="performance-summary" aria-labelledby="performance-heading">
        <h2 id="performance-heading">{periods.find(([key]) => key === period)?.[1]}业绩</h2>
        <div className="kpi-grid">
          <div><small>新客建档</small><strong>{total}</strong></div>
          <div><small>当前档案</small><strong>{demo.customers.length}</strong></div>
          <div><small>活动到场人次</small><strong>{demo.activities.reduce((total, { invitations }) =>
            total + Object.values(invitations).filter((status) => status === 'attended').length, 0)}</strong></div>
          <div><small>已补录偏好</small><strong>{demo.customers.filter((customer) => customer.demo?.preferences.length).length} 位</strong></div>
        </div>
      </section>
      <Section title={`按${unit}建档`}>
        <div className="trend" aria-label={`按${unit}建档数`}>
          {counts.map((count, index) => <div className="trend-column" key={index}>
            <span>{count}</span><i aria-hidden="true" style={{ height: `${count / Math.max(...counts) * 76}px` }} />
            <small>第 {index + 1} {unit}</small>
          </div>)}
        </div>
      </Section>
      <Section title="名下客户消费贡献">
        {rows?.map((customer) => <Link key={customer.id} className="list-row" to={`/customers/${customer.id}`}>
          <Avatar name={customer.name} /><span className="row-content">{customer.name}<small>{shortDate(customer.updated_at)}</small></span>
          <span>{money(customer.demo?.spend ?? 0)}</span>
        </Link>)}
      </Section>
    </> : <>
      <Section title="名下客户统计"><AccountStats data={live.data} /></Section>
      {live.error && <Feedback error>{live.error} <button className="text-button" onClick={live.retry}>重试</button></Feedback>}
      <div className="panel">{error && <Feedback error>{error}</Feedback>}
        <button type="button" disabled={signingOut} className="button wide" onClick={() => void signOut()}>{signingOut ? '正在退出…' : '退出登录'}</button>
      </div>
    </>}
  </>;
}
