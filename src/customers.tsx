import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { crm, CrmError, useCrm } from './crm';
import type { Page, Profile } from './crm';
import { createCustomer, matchCustomer, preferenceGroups } from './demo';
import type { Customer, DemoState } from './demo';
import { Avatar, Feedback, Icon, PageHeader, Search, Section, Selectors, money, shortDate } from './ui';
import { QrScanner } from './qr-scanner';

const filters = [['all', '全部'], ['vic', 'VIC'], ['member', '会员'], ['prospect', '潜客'], ['dormant', '沉睡']] as const;
const liveFilters = [['all', '全部'], ['member', '会员'], ['prospect', '潜客'], ['fan', '关注']] as const;
const status = { member: '会员', prospect: '潜客', fan: '关注' };
const timelineKinds: Record<string, string> = {
  purchase: '消费', service: '服务', event: '活动', appointment: '到店预约', follow_up: '跟进', consent: '授权', merge: '档案合并', created: '建档',
};
const followUpChannels: Record<string, string> = { wecom: '企微消息', phone: '电话', in_store: '到店', other: '其他' };
const appointmentStatuses: Record<string, string> = { confirmed: '已确认', cancelled: '已取消', completed: '已完成' };

export function CustomerBadge({ customer }: { customer: Customer }) {
  const label = customer.level === 'vic' ? 'VIC' : customer.demo?.dormant ? '沉睡' : status[customer.status];
  const style = customer.level === 'vic' ? 'badge gold' : customer.demo?.dormant ? 'badge muted-red' : 'badge';
  return <span className={style}>{label}</span>;
}

export function Customers({ demo, picking = false }: { demo?: DemoState; picking?: boolean }) {
  const [term, setTerm] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [scanning, setScanning] = useState(false);
  const [checking, setChecking] = useState(false);
  const [scanError, setScanError] = useState('');
  const navigate = useNavigate();

  async function readMemberCode(token: string) {
    setScanning(false);
    setChecking(true);
    try {
      const { id } = await crm<{ id: number }>('customers/member-code/resolve/', undefined, { token });
      navigate(`/customers/${id}`);
    } catch (error) {
      const messages: Record<string, string> = {
        member_code_expired: '会员码已过期，请客户刷新后重试。',
        invalid_member_code: '无法识别此会员码，请客户重新打开会员码。',
      };
      setScanError(error instanceof CrmError
        ? messages[error.code ?? ''] || error.message : '会员码暂时无法读取，请重试。');
    } finally {
      setChecking(false);
    }
  }
  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(term.trim()); setPage(1); }, 250);
    return () => window.clearTimeout(timer);
  }, [term]);
  const params = new URLSearchParams({ page: String(page) });
  if (query) params.set('q', query);
  if (filter !== 'all') params.set('status', filter);
  const live = useCrm<Page>(demo ? null : `customers/?${params}`);
  const visible = demo ? matchCustomer(demo.customers, term).filter((row) => (
    filter === 'all' || (filter === 'vic' && row.level === 'vic') ||
    (filter === 'dormant' && row.demo?.dormant) || row.status === filter
  )) : live.data?.results;
  const count = demo ? visible?.length : live.data?.count;
  return <>
    {picking && <PageHeader title="选择补录客户" back="/" />}
    <section className="overview-header customer-header">
      <div className="section-head"><h1>{picking ? '选择名下客户' : '我的客户'}</h1>
        {demo && <span className="muted">名下 {demo.customers.length} 位</span>}
        {!demo && !picking && <button type="button" className="text-button" disabled={scanning || checking}
          onClick={() => { setScanError(''); setScanning(true); }}>扫会员码</button>}
      </div>
      <Search label="搜索客户" value={term} set={setTerm} placeholder="姓名 / 手机号后四位" />
      <div className="customer-filters">
        <Selectors label="客户筛选" values={demo ? filters : liveFilters} active={filter} onSelect={(value) => { setFilter(value); setPage(1); }} chips />
        {!picking && demo && <Link className="icon-button" to="/customers/new" aria-label="新客建档">
          <Icon name="add" />
        </Link>}
      </div>
    </section>
    {scanning && <QrScanner title="对准客户会员码" onRead={(token) => void readMemberCode(token)} onClose={() => setScanning(false)} />}
    {checking && <Feedback>正在查找会员档案…</Feedback>}
    {scanError && <Feedback error>{scanError}</Feedback>}
    <div className="count-bar"><span>{count === undefined ? '客户列表' : `共 ${count} 位`}</span><span>按最近更新排序</span></div>
    {live.error && <Feedback error>{live.error} <button className="text-button" onClick={live.retry}>重试</button></Feedback>}
    {!visible && !live.error && <Feedback>正在加载客户…</Feedback>}
    {visible?.length === 0 && <Feedback>没有符合条件的客户。</Feedback>}
    <div className="list-surface">
      {visible?.map((customer) => <Link key={customer.id} className="list-row client-row"
        to={`/customers/${customer.id}${picking ? '/tagging' : ''}`}>
        <Avatar name={customer.name} />
        <span className="row-content"><span>{customer.name} <CustomerBadge customer={customer} /></span>
          <small>{customer.demo?.note || [customer.store, customer.phone].filter(Boolean).join(' · ')}</small></span>
        <span className="row-value">{customer.demo ? money(customer.demo.spend) : <Icon name="next" size={16} />}
          <small>{shortDate(customer.updated_at).slice(5)}</small></span>
      </Link>)}
    </div>
    {live.data && (live.data.next || live.data.previous) && <div className="pagination">
      <button className="button" disabled={!live.data.previous} onClick={() => setPage(page - 1)}>上一页</button>
      <span>第 {page} 页</span>
      <button className="button" disabled={!live.data.next} onClick={() => setPage(page + 1)}>下一页</button>
    </div>}
  </>;
}

export function CustomerDetail({ demo }: { demo?: DemoState }) {
  const id = Number(useParams().id);
  const demoCustomer = demo?.customers.find((customer) => customer.id === id);
  const validId = Number.isSafeInteger(id) && id > 0;
  const live = useCrm<Customer>(demo || !validId ? null : `customers/${id}/`);
  const profile = useCrm<Profile>(!demo && live.data ? `customers/${id}/profile/` : null);
  const [tab, setTab] = useState('overview');
  const customer = demoCustomer ?? live.data;
  const detail = profile.data;
  if (!customer) return <><PageHeader title="客户 360°" back="/customers" />
    <Feedback error={Boolean(live.error || demo || !validId)}>{live.error || (demo || !validId ? '客户不存在。' : '正在加载客户…')}
      {live.error && <button className="text-button" onClick={live.retry}>重试</button>}
    </Feedback></>;
  const preferences = customer.demo?.preferences || detail?.tags.map((tag) => tag.name) || [];
  const purchases = detail?.purchases || [];
  const services = detail?.services || [];
  const tabs = [['overview', '概览'], ['purchase', '消费'], ['service', '服务'], ['history', '时间线']] as const;
  return <>
    <PageHeader title="客户 360°" back="/customers" />
    <section className="overview-header profile-header">
      <div className="profile-identity"><Avatar name={customer.name} large /><div><h2>{customer.name} <CustomerBadge customer={customer} /></h2>
        <p className="muted">{status[customer.status]} · 尾号 {customer.phone.replace(/\D/g, '').slice(-4) || '—'}</p>
      </div></div>
      <div className="stat-grid profile-stats">
        <div><strong>{detail ? money(detail.summary.total_spend) : customer.demo ? money(customer.demo.spend) : '—'}</strong><small>累计消费</small></div>
        <div><strong>{detail?.summary.orders ?? customer.demo?.purchases ?? '—'}</strong><small>{demo ? '已购作品' : '消费笔数'}</small></div>
        <div><strong>{shortDate(detail?.summary.last_purchase_at || (demo ? customer.updated_at : undefined)).slice(-5)}</strong><small>最近消费</small></div>
      </div>
    </section>
    {!demo && <div className="action-bar"><Link className="button primary" to={`/customers/${id}/contact`}>联系客户</Link></div>}
    {profile.error && <Feedback error>{profile.error} <button className="text-button" onClick={profile.retry}>重试</button></Feedback>}
    {!demo && !detail && !profile.error && <Feedback>正在加载消费与互动记录…</Feedback>}
    <div className="surface-padded"><Selectors values={tabs} active={tab} onSelect={setTab} label="档案视图" /></div>
    {tab === 'overview' && <>
      <Section title={demo ? '偏好画像' : '客户标签'}
        action={demo && <Link className="text-button" to={`/customers/${id}/tagging`}>补录 ›</Link>}>
        {preferences.length ? <div className="badge-group">{preferences.map((name) => <span className="badge tint" key={name}>{name}</span>)}</div>
          : <p className="muted">{demo || detail ? '暂无记录' : '—'}</p>}
      </Section>
      <Section title="纪念日">
        {customer.birthday && <RecordLine main="生日" aside={shortDate(customer.birthday)} />}
        {customer.demo?.dates.map(({ name, date }) => <RecordLine key={name + date} main={name} aside={shortDate(date)} />)}
        {!customer.birthday && !customer.demo?.dates.length && <p className="muted">暂无记录</p>}
      </Section>
      {customer.notes && <Section title="客户备注"><p className="long-copy">{customer.notes}</p></Section>}
    </>}
    {(tab === 'overview' || tab === 'history') && <Section title="互动时间线">
      {customer.demo?.followUps.map((row, index) => <RecordLine key={index} main={row.note} aside={shortDate(row.at)} detail={row.channel} />)}
      {detail?.timeline.slice(0, tab === 'overview' ? 4 : undefined).map((row, index) => <RecordLine key={index}
        main={row.title} aside={shortDate(row.at)} detail={row.kind === 'follow_up'
          ? ['跟进', followUpChannels[row.meta?.channel ?? ''], row.meta?.handled_by].filter(Boolean).join(' · ')
          : row.kind === 'appointment'
            ? ['到店预约', row.meta?.starts_at && row.meta.starts_at.slice(0, 16).replace('T', ' '),
              row.meta?.store, appointmentStatuses[row.meta?.status ?? '']].filter(Boolean).join(' · ')
            : timelineKinds[row.kind] ?? row.kind} />)}
      {!customer.demo?.followUps.length && !detail?.timeline.length && <p className="muted">暂无互动记录</p>}
    </Section>}
    {tab === 'purchase' && <Section title="消费记录">
      {purchases.map((row) => <RecordLine key={row.id} main={row.item_name} aside={money(row.amount)} detail={shortDate(row.purchased_at)} />)}
      {!purchases.length && <p className="muted">{customer.demo?.purchases ? `已购 ${customer.demo.purchases} 件作品。` : '暂无消费记录'}</p>}
    </Section>}
    {tab === 'service' && <Section title="服务记录">
      {services.map((row) => <RecordLine key={row.id} main={row.service} aside={shortDate(row.service_date)} />)}
      {!services.length && <p className="muted">暂无服务记录</p>}
    </Section>}
    {demo && <div className="action-bar">
      <Link className="button" to={`/customers/${id}/follow-up`}>写跟进</Link>
      <Link className="button" to="/materials">发素材</Link>
      <Link className="button primary" to="/materials?category=script">纪念日祝福</Link>
    </div>}
  </>;
}

function RecordLine({ main, aside, detail }: { main: string; aside: string; detail?: string }) {
  return <div className="record-line"><span>{main}{detail && <small>{detail}</small>}</span><small>{aside}</small></div>;
}

function PickTags({ values, chosen, set, label }: {
  values: readonly string[]; chosen: string[]; set: (values: string[]) => void; label: string;
}) {
  return <div className="badge-group choice-group" role="group" aria-label={label}>{values.map((value) => (
    <button type="button" className="choice" key={value} aria-pressed={chosen.includes(value)}
      onClick={() => set(chosen.includes(value) ? chosen.filter((p) => p !== value) : [...chosen, value])}>{value}</button>
  ))}</div>;
}

export function NewCustomer({ data, update }: { data: DemoState; update: (data: DemoState) => void }) {
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [phone, setPhone] = useState('');
  const [preferences, setPreferences] = useState<string[]>([]);
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const next = createCustomer(data, {
        name: String(form.get('name')), phone, source: String(form.get('source')), preferences, notes: String(form.get('notes')),
      });
      update(next);
      navigate(`/customers/${next.customers[0].id}`, { replace: true });
    } catch (failure) {
      setError((failure as Error).message);
    }
  }
  return <><PageHeader title="新客建档" back="/customers" />
    <form autoComplete="off" className="panel form" onSubmit={save}>
      <label>手机号 <span className="required">*</span><input type="tel" value={phone} onChange={(e) => { setPhone(e.target.value); setError(''); }} required maxLength={22} placeholder="输入 11 位手机号" /></label>
      <label>客户姓名 <span className="required">*</span><input name="name" required maxLength={60} placeholder="输入姓名或称呼" /></label>
      <label>来源<select name="source"><option>到店</option><option>活动</option><option>转介绍</option><option>其他</option></select></label>
      <fieldset><legend>意向标签</legend><PickTags label="意向标签" values={['婚嫁', '送家人', '自用', '纪念日礼物']} chosen={preferences} set={setPreferences} /></fieldset>
      <label>备注<textarea name="notes" rows={3} maxLength={500} placeholder="记录客户的意向与需求" /></label>
      {error && <Feedback error>{error}</Feedback>}
      <button className="button primary wide" type="submit">保存档案</button>
    </form>
  </>;
}

export function ProfileEditor({ data, update, followup = false }: {
  data: DemoState; update: (data: DemoState) => void; followup?: boolean;
}) {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const customer = data.customers.find((item) => item.id === id);
  const [chosen, setChosen] = useState(customer?.demo?.preferences ?? []);
  const [dates, setDates] = useState(customer?.demo?.dates ?? []);
  const [channel, setChannel] = useState('企微消息');
  const back = `/customers/${id}`;
  const details = customer?.demo;
  if (!customer || !details) return <><PageHeader title="客户档案" back="/customers" /><Feedback error>客户不存在。</Feedback></>;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!details) return;
    const form = new FormData(event.currentTarget);
    const at = new Date().toISOString();
    const note = String(form.get('note') || '').trim();
    if (followup && !note) {
      const field = event.currentTarget.elements.namedItem('note') as HTMLTextAreaElement;
      field.setCustomValidity('请输入跟进内容。');
      field.reportValidity();
      return;
    }
    const nextDetails = followup ? {
      ...details, followUps: [{ channel, note, next: String(form.get('next') || ''), at }, ...details.followUps],
    } : { ...details, preferences: chosen, dates };
    update({ ...data, customers: data.customers.map((row) => row.id === id ? { ...row, demo: nextDetails, updated_at: at } : row) });
    navigate(back, { replace: true });
  }

  return <><PageHeader title={followup ? '写跟进' : '画像补录'} back={back} />
    <div className="panel mini-profile"><Avatar name={customer.name} /> <div>{customer.name} <CustomerBadge customer={customer} /></div></div>
    <form className="panel form" onSubmit={save}>
      {followup ? <>
        <fieldset><legend>跟进方式</legend><PickTags values={['企微消息', '电话', '到店', '其他']} chosen={[channel]} set={(values) => setChannel(values.at(-1) ?? channel)} label="跟进方式" /></fieldset>
        <label>跟进内容 <span className="required">*</span><textarea name="note" maxLength={500} rows={5} required onChange={(e) => e.target.setCustomValidity('')} placeholder="记录本次沟通结果与客户需求" /></label>
        <label>下次跟进日期<input name="next" type="date" /></label>
      </> : <>
        {preferenceGroups.map(([label, values]) => <fieldset key={label}><legend>{label}</legend><PickTags label={label} values={values} chosen={chosen} set={setChosen} /></fieldset>)}
        <fieldset><legend>纪念日</legend>
          {dates.map((item, index) => <div className="date-row" key={index}>
            <input aria-label="纪念日名称" value={item.name} maxLength={24} required placeholder="纪念日名称"
              onChange={(e) => setDates(dates.map((row, itemIndex) => itemIndex === index ? { ...row, name: e.target.value } : row))} />
            <input aria-label="纪念日日期" type="date" value={item.date} required
              onChange={(e) => setDates(dates.map((row, itemIndex) => itemIndex === index ? { ...row, date: e.target.value } : row))} />
            <button className="text-button" type="button" onClick={() => setDates(dates.filter((_, i) => index !== i))}>移除</button>
          </div>)}
          <button type="button" className="button" onClick={() => setDates([...dates, { name: '', date: '' }])}>添加纪念日</button>
        </fieldset>
      </>}
      <button className="button primary wide" type="submit">{followup ? '保存跟进' : '完成补录'}</button>
    </form>
    {followup && <Section title="历史跟进">
      {details.followUps.map((row, index) => <RecordLine key={index} main={row.note} aside={shortDate(row.at)}
        detail={[row.channel, row.next && `下次跟进 ${row.next}`].filter(Boolean).join(' · ')} />)}
      {!details.followUps.length && <p className="muted">暂无跟进记录</p>}
    </Section>}
  </>;
}
