import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { crm, CrmError, useCrm } from './crm';
import type { Customer } from './demo';
import { Avatar, Feedback, PageHeader, Section } from './ui';
import { inWecom, openCustomerChat, wecomChatError } from './wecom';

type Activity = { id: number; name: string; results: { id: number }[] };

export function CustomerContact() {
  const id = Number(useParams().id);
  const [params] = useSearchParams();
  const activityId = Number(params.get('activity'));
  const valid = Number.isSafeInteger(id) && id > 0;
  const customer = useCrm<Customer>(valid ? `customers/${id}/` : null);
  const event = useCrm<Activity>(customer.data && Number.isSafeInteger(activityId) && activityId > 0
    ? `campaigns/advisor-events/?event_id=${activityId}&customer_id=${id}` : null);
  const activity = event.data?.id === activityId && event.data.results.some(guest => guest.id === id) ? event.data : undefined;
  const back = activityId > 0 && Number.isSafeInteger(activityId) ? `/event?activity=${activityId}` : `/customers/${id}`;

  return <>
    <PageHeader title="联系客户" back={valid ? back : '/customers'} />
    {customer.data ? <>
      <section className="overview-header mini-profile">
        <Avatar name={customer.data.name} large />
        <div><h2>{customer.data.name}</h2>{activity && <p className="muted">{activity.name}</p>}</div>
      </section>
      <ContactConversation customer={customer.data} activity={activity} />
      <RecordFollowUp customerId={id} />
    </> : <Feedback error={Boolean(customer.error) || !valid}>
      {customer.error ?? (valid ? '正在加载客户…' : '客户不存在。')}
      {customer.error && <button className="text-button" onClick={customer.retry}>重试</button>}
    </Feedback>}
  </>;
}

function ContactConversation({ customer, activity }: { customer: Customer; activity?: Activity }) {
  const operation = useRef<AbortController | null>(null);
  const [opening, setOpening] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<string>();
  const message = draft ?? (activity
    ? `您好，想和您确认一下「${activity.name}」的出席安排。您方便的时候请回复我，谢谢。`
    : '您好，我是您的 TASAKI 专属顾问。您近期有任何需要，欢迎随时联系我。');

  useEffect(() => () => operation.current?.abort(), []);

  async function copyMessage() {
    setNotice('');
    setError('');
    try {
      await navigator.clipboard.writeText(message);
      setNotice('话术已复制，可粘贴到客户会话。');
    } catch {
      setError('无法自动复制，请长按话术手动复制。');
    }
  }

  async function openChat() {
    const controller = new AbortController();
    operation.current = controller;
    setOpening(true);
    setNotice('');
    setError('');
    try {
      if (await openCustomerChat(controller.signal) && !controller.signal.aborted) {
        setNotice('沟通后可回到这里填写跟进结果。');
      }
    } catch (failure) {
      if (!controller.signal.aborted) setError(wecomChatError(failure));
    } finally {
      if (!controller.signal.aborted) setOpening(false);
    }
  }

  return <Section title="企微单聊">
    <div className="form contact-form">
      <label>{activity ? '活动邀约话术' : '沟通话术'}
        <textarea rows={3} value={message} onChange={(event) => setDraft(event.currentTarget.value)} maxLength={500} />
      </label>
      <p className="muted">请在企微选中 {customer.name} 的联系人，并在聊天中发送消息。</p>
      <div className="button-row">
        <button type="button" className="button" disabled={!message.trim()} onClick={() => void copyMessage()}>复制话术</button>
        <button type="button" className="button primary" disabled={!inWecom || opening} onClick={() => void openChat()}>
          {opening ? '正在打开…' : '选客户并打开会话'}
        </button>
      </div>
      {!inWecom && <p className="muted">请从企业微信工作台打开此页以使用单聊。</p>}
      {error && <Feedback error>{error}</Feedback>}
      {notice && <Feedback>{notice}</Feedback>}
    </div>
  </Section>;
}

const channels = [['wecom', '企微消息'], ['phone', '电话'], ['in_store', '到店'], ['other', '其他']] as const;

function RecordFollowUp({ customerId }: { customerId: number }) {
  const submission = useRef<{ channel: string; note: string; request_id: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const values = new FormData(form);
    const channel = String(values.get('channel'));
    const note = String(values.get('note')).trim();
    setSaved(false);
    if (!note) { setError('请填写沟通结果。'); return; }
    setError('');
    setPending(true);
    try {
      if (submission.current?.channel !== channel || submission.current.note !== note) {
        submission.current = { channel, note, request_id: crypto.randomUUID() };
      }
      await crm(`customers/${customerId}/follow-ups/`, undefined, submission.current);
      submission.current = null;
      form.reset();
      setSaved(true);
    } catch (failure) {
      setError(failure instanceof CrmError ? failure.message : '保存失败，请重试。');
    } finally {
      setPending(false);
    }
  }

  return <Section title="记录跟进">
    <form className="form contact-form" onSubmit={(event) => void save(event)}>
      <label>沟通方式<select name="channel" disabled={pending}>
        {channels.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select></label>
      <label>沟通结果<textarea name="note" rows={3} required maxLength={500} disabled={pending} /></label>
      <button className="button primary" disabled={pending}>{pending ? '正在保存…' : '保存跟进'}</button>
      {saved && <Feedback>已保存到 <Link className="text-button" to={`/customers/${customerId}`}>客户互动时间线</Link></Feedback>}
      {error && <Feedback error>{error}</Feedback>}
    </form>
  </Section>;
}
