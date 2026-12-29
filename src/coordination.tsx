import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { inviteLabels, notices } from './demo';
import type { DemoActivity, DemoState, InviteStatus } from './demo';
import { Avatar, Feedback, Icon, PageHeader, Search, Section, Selectors } from './ui';
import { EventProgress } from './workspace';
import { crm, CrmError, useCrm } from './crm';
import { QrScanner } from './qr-scanner';

type Guest = { id: number; name: string; status: InviteStatus };
type Activity = { id: number; name: string; location: string; status: 'open' | 'closed'; guests?: Guest[]; guest_count?: number; counts?: Record<InviteStatus, number> };
type RosterPage = { results: Guest[]; count: number; has_next: boolean };
type ActivityCard = Activity & { date: string; time: string; local?: DemoActivity };
type CrmActivity = Activity & { starts_at: string };
const activityLabels = { open: '进行中', closed: '已结束' } as const;
const dates = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', month: 'long', day: 'numeric' });
const times = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit' });
const eventTabs = [
  ['all', '全部'], ['confirmed', '已确认'], ['tentative', '待定'], ['invited', '未回执'],
  ['attended', '已签到'], ['declined', '已婉拒'], ['waitlist', '候补'], ['no_show', '未到场'],
] as const;

export function Coordination({ demo, update }: { demo?: DemoState; update: (data: DemoState) => void }) {
  const [params, setParams] = useSearchParams();
  const remote = useCrm<CrmActivity[]>(demo ? null : 'campaigns/advisor-events/?roster=summary');
  const localActivities: ActivityCard[] | undefined = demo?.activities.map((activity) => ({
    ...activity,
    local: activity,
    guests: demo.customers.flatMap(({ id, name }) => activity.invitations[id]
      ? [{ id, name, status: activity.invitations[id] }] : []),
  }));
  const activities = localActivities ?? remote.data?.map((activity) => ({
    ...activity,
    date: dates.format(new Date(activity.starts_at)),
    time: times.format(new Date(activity.starts_at)),
  }));
  const selected = activities?.find(({ id }) => String(id) === params.get('activity')) ?? activities?.[0];
  const scanning = selected?.status === 'open' && params.get('scan') === '1';

  function selectActivity(id: number, scan = false, replace = false) {
    setParams({ activity: String(id), ...(scan ? { scan: '1' } : {}) }, { replace });
  }

  function saveActivity(activity: DemoActivity) {
    if (demo) update({ ...demo, activities: demo.activities.map((row) => row.id === activity.id ? activity : row) });
  }

  return <>
    <header className="overview-header event-header"><h1>活动协同</h1></header>
    {activities?.length ? <div className="panel activity-picker">
      <label htmlFor="activity-select">选择活动</label>
      <span className="muted">{activities.length} 场</span>
      <select id="activity-select" value={selected?.id ?? ''} onChange={(e) => selectActivity(Number(e.currentTarget.value))}>
        {Object.entries(activityLabels).map(([status, label]) => {
          const list = activities.filter((activity) => activity.status === status);
          return list.length > 0 && <optgroup key={status} label={label}>
            {list.map((row) => <option value={row.id} key={row.id}>{row.name} · {row.date}</option>)}
          </optgroup>;
        })}
      </select>
    </div> : remote.error ? <Feedback error>{remote.error} <button className="text-button" onClick={remote.retry}>重试</button></Feedback>
      : <Feedback>{activities ? '暂无分配到您的活动。' : '正在加载活动…'}</Feedback>}
    {selected && <ActivityDetails
      key={selected.id}
      activity={selected}
      scanning={scanning}
      setScanning={(value) => selectActivity(selected.id, value, true)}
      saveActivity={saveActivity}
      refresh={remote.refresh}
    />}
  </>;
}

function ActivityDetails({ activity, scanning, setScanning, saveActivity, refresh }: {
  activity: ActivityCard; scanning: boolean; setScanning: (scanning: boolean) => void;
  saveActivity: (activity: DemoActivity) => void; refresh: () => void;
}) {
  const [tab, setTab] = useState('all');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const data = activity.local;
  const [page, setPage] = useState(1);
  const filter = tab === 'all' ? '' : '&status=' + encodeURIComponent(tab);
  const roster = useCrm<RosterPage>(activity.guests ? null :
    `campaigns/advisor-events/?event_id=${activity.id}&page=${page}&page_size=50${filter}`);
  const guests = activity.guests ?? [];
  const waiting = guests.filter(({ id, status }) => status === 'invited' && !data?.reminded.includes(id));
  const visible = roster.data?.results ?? guests.filter(({ status }) => tab === 'all' || tab === status);
  const active = activity.status === 'open';

  function remind(ids: number[]) {
    if (!data) return;
    saveActivity({ ...data, reminded: [...new Set([...data.reminded, ...ids])] });
    setNotice(`已为当前活动记录 ${ids.length} 位客户的提醒。`);
  }

  async function checkIn(token: string) {
    setScanning(false);
    setError('');
    setNotice('');
    if (!token || token.length > 512) {
      setError('无法识别此签到码，请扫描客户出示的活动签到二维码。');
      return;
    }
    if (data) {
      const match = /^(?:SA|BA)-DEMO-(?:(\d+)-)?(\d+)$/i.exec(token);
      if (match && Number(match[1] ?? 1) !== activity.id) return setError('此签到码不属于当前活动，请切换至对应场次。');
      const id = Number(match?.[2]);
      if (data.invitations[id] === 'attended') return setError('该签到码已核销。');
      if (data.invitations[id] !== 'confirmed') return setError('此签到码没有对应的已确认邀约。');
      saveActivity({ ...data, invitations: { ...data.invitations, [id]: 'attended' } });
      setTab('attended');
      setNotice('签到已记录在当前标签页。');
      return;
    }
    setChecking(true);
    try {
      const result = await crm<{ status: string; event: number }>('customer/check-in/redeem/', undefined, { token, event_id: activity.id });
      if (result.status !== 'attended' || result.event !== activity.id) throw new Error('Invalid check-in response');
      refresh();
      if (tab === 'attended' && page === 1) roster.refresh();
      setPage(1);
      setTab('attended');
      setNotice('签到成功。');
    } catch (failure) {
      if (failure instanceof CrmError) {
        const errors: Record<string, string> = {
          check_in_expired: '签到码已过期，请客户刷新后重扫。',
          invalid_check_in_code: '签到码无效，请扫描客户出示的活动签到二维码。',
          already_checked_in: '该客户已签到。',
          check_in_event_mismatch: '此签到码不属于当前活动，请切换至对应场次。',
          check_in_unavailable: '当前无法签到，请核对活动时间和客户的回执状态。',
        };
        setError(errors[failure.code ?? ''] ?? (failure.status === 404 && !failure.code ? 'CRM 签到接口暂不可用，请确认部署配置。' : failure.message));
      } else {
        setError('未收到当前活动的有效签到结果，请核对后重试。');
      }
    } finally {
      setChecking(false);
    }
  }

  return <>
    <Section title={activity.name} action={<span className={active ? 'badge tint' : 'badge'}>{activityLabels[activity.status]}</span>}>
      <p className="muted">{activity.date} {activity.time} · {activity.location}</p>
      <EventProgress counts={activity.counts} invites={guests.map(({ status }) => status)} />
      {active && <div className="button-row">
        {data && <button className="button" disabled={!waiting.length} onClick={() => remind(waiting.map(({ id }) => id))}>
          {waiting.length ? `记录提醒 ${waiting.length} 位` : '暂无待提醒客户'}
        </button>}
        <button className="button primary" disabled={scanning || checking}
          onClick={() => { setError(''); setNotice(''); setScanning(true); }}>
          <Icon name="scan" size={19} />扫码签到
        </button>
      </div>}
    </Section>
    {scanning && <QrScanner onRead={(token) => void checkIn(token)} onClose={() => setScanning(false)} />}
    {checking && <Feedback>正在核销签到码…</Feedback>}
    {error && <Feedback error>{error}</Feedback>}
    {notice && <Feedback>{notice}</Feedback>}
    <Section title="我的邀约名单" action={<span className="muted">{activity.guest_count ?? guests.length} 位</span>}>
      <Selectors values={eventTabs.filter(([key]) => (key !== 'waitlist' && key !== 'no_show') ||
        activity.counts?.[key] || guests.some(({ status }) => status === key))} active={tab}
        onSelect={key => { setTab(key); setPage(1); }} label="邀约状态" />
      {visible.map((customer) => {
        const wasReminded = data?.reminded.includes(customer.id);
        return <div className="list-row" key={customer.id}>
          <Link className="row-link" to={`/customers/${customer.id}`}>
            <Avatar name={customer.name} /><span className="row-content">{customer.name}<small>{inviteLabels[customer.status]}</small></span>
          </Link>
          {data && active && customer.status === 'invited' && <button className="button compact" disabled={wasReminded}
            onClick={() => remind([customer.id])}>{wasReminded ? '已记录' : '记录提醒'}</button>}
          {!data && active && customer.status === 'invited' && <Link className="button compact"
            aria-label={`联系${customer.name}`} to={`/customers/${customer.id}/contact?activity=${activity.id}`}>联系客户</Link>}
        </div>;
      })}
      {roster.error ? <Feedback error>{roster.error} <button className="text-button" onClick={roster.retry}>重试</button></Feedback>
        : !activity.guests && !roster.data ? <Feedback>正在加载名单…</Feedback>
        : !visible.length && <p className="muted empty-inline">当前状态暂无客户。</p>}
      {roster.data && (page > 1 || roster.data.has_next) && <div className="button-row">
        <button className="button compact" disabled={page === 1} onClick={() => setPage(page - 1)}>上一页</button>
        <span className="muted">第 {page} 页 · 共 {roster.data.count} 位</span>
        <button className="button compact" disabled={!roster.data.has_next} onClick={() => setPage(page + 1)}>下一页</button>
      </div>}
    </Section>
  </>;
}

const categories = [['all', '全部'], ['product', '产品资料'], ['story', '系列故事'], ['script', '活动话术']] as const;
const materials = [
  { category: 'product', label: '产品资料', title: 'balance 平衡系列', body: '珍珠沿简洁的线条排列，可搭配同系列戒指、耳环与项链。' },
  { category: 'story', label: '系列故事', title: 'danger 系列', body: '珍珠的温润与尖锐的轮廓相遇，在日常造型中形成鲜明的对比。' },
  { category: 'script', label: '活动话术', title: '私享鉴赏邀约', body: '您好，门店将在 12 月 20 日举办私享鉴赏会。欢迎您到店试戴，有兴趣的话我可以为您预留时间。' },
  { category: 'script', label: '活动话术', title: '纪念日祝福', body: '祝您纪念日快乐！期待在门店与您见面，为这份美好的回忆挑选一件值得珍藏的作品。' },
  { category: 'product', label: '产品资料', title: 'Akoya 珍珠养护', body: '佩戴后用柔软干布轻擦珍珠，单独存放，尽量避免接触香水和清洁剂。' },
] as const;

export function Materials() {
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [manual, setManual] = useState('');
  const selected = categories.find(([id]) => params.get('category') === id)?.[0] ?? 'all';
  const list = materials.filter(({ category, title, body }) =>
    (selected === 'all' || category === selected) && (title + body).toLowerCase().includes(query.trim().toLowerCase()));
  async function copy(title: string, body: string) {
    try {
      await navigator.clipboard.writeText(body);
      setManual('');
      setMessage(`已复制「${title}」，可在聊天中粘贴。`);
    } catch {
      setMessage('当前环境需要手动复制。');
      setManual(body);
    }
  }
  return <>
    <PageHeader title="素材库" back="/" />
    <div className="surface-padded"><Search label="搜索素材" value={query} set={setQuery} placeholder="搜索系列、产品或话术" />
      <Selectors values={categories} active={selected} onSelect={(category) => setParams(category === 'all' ? {} : { category })} label="素材分类" />
    </div>
    {message && <Feedback>{message}</Feedback>}
    {manual && <div className="panel form"><label>素材文字<textarea readOnly value={manual} rows={4} onFocus={(e) => e.currentTarget.select()} /></label></div>}
    <div className={selected === 'script' ? 'materials-list scripts-list' : 'materials-list'}>
      {list.map((item) => <article className="material" key={item.title}>
        {item.category !== 'script' && <div className={`material-illustration ${item.category}`} aria-hidden="true">
          <span className="material-line" /><span className="material-pearls"><i /><i /><i /><i /><i /></span>
        </div>}
        <div className="material-text"><small>{item.label}</small><h2>{item.title}</h2><p>{item.body}</p>
          <button className="button compact" onClick={() => void copy(item.title, item.body)}>复制文字</button></div>
      </article>)}
      {!list.length && <Feedback>没有符合条件的素材。</Feedback>}
    </div>
  </>;
}

export function Notices({ demo, update }: { demo: DemoState; update: (data: DemoState) => void }) {
  const [tab, setTab] = useState('all');
  const filters = [['all', '全部'], ['跨店消费', '跨店消费'], ['归属变更', '归属变更']] as const;
  return <>
    <PageHeader back="/" title="通知" action={<button className="text-button" disabled={demo.read.length === notices.length}
      onClick={() => update({ ...demo, read: notices.map(({ id }) => id) })}>全部已读</button>} />
    <div className="surface-padded"><Selectors values={filters} active={tab} onSelect={setTab} label="通知分类" /></div>
    {notices.filter((row) => tab === 'all' || tab === row.type).map((row) => (
      <article className="panel notice" key={row.id}>
        <div className="section-head"><span className="badge tint">{row.type}</span><small>{row.date}</small></div>
        <h2>{!demo.read.includes(row.id) && <span className="unread-dot" aria-label="未读" />}{row.title}</h2><p>{row.body}</p>
        <Link className="button compact" to={`/customers/${row.customer}`} onClick={() =>
          update({ ...demo, read: [...new Set([...demo.read, row.id])] })}>查看客户</Link>
      </article>
    ))}
  </>;
}
