import { useEffect, useState } from 'react';
import type { Customer } from './demo';

export type Staff = { username: string; display_name: string; role: string; store: string | null };
export type Session = { user: Staff | null };
export type Page = { count: number; next: string | null; previous: string | null; results: Customer[] };
export type Dashboard = { customers: number; members: number; prospects: number };
export type Profile = {
  summary: { total_spend: string; orders: number; last_purchase_at: string | null };
  tags: { id: number; name: string }[];
  purchases: { id: number; item_name: string; purchased_at: string; amount: string }[];
  services: { id: number; service: string; service_date: string; status: string }[];
  timeline: { kind: string; at: string; title: string; meta?: {
    channel?: string; handled_by?: string | null; status?: string; starts_at?: string; store?: string;
  } }[];
};

export class CrmError extends Error {
  constructor(public status: number, public code?: string) {
    super({
      400: code === 'invalid_credentials' ? '账号或密码有误。' : '请检查提交的内容。',
      401: '会话已过期，请重新登录。',
      403: '无法完成操作，请检查账号权限或重新登录。',
      404: '记录不存在或不在您的名下。',
      409: code === 'follow_up_conflict' ? '这次跟进已经保存，请刷新档案后查看。' : undefined,
      429: '操作过于频繁，请稍后再试。',
    }[status] || 'CRM 暂时无法访问，请稍后重试。');
  }
}

export async function crm<T>(path: string, signal?: AbortSignal, data?: unknown): Promise<T> {
  const token = document.cookie.split('; ').find((name) => name.startsWith('csrftoken='))?.slice('csrftoken='.length);
  const response = await fetch(`/api/${path}`, {
    signal, credentials: 'same-origin', cache: 'no-store',
    ...(data === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token && { 'X-CSRFToken': token }) },
      body: JSON.stringify(data),
    }),
  });
  const json = await response.json().catch(() => null);
  if (!response.ok || json === null) throw new CrmError(response.status, json?.code);
  return json as T;
}

type Resource<T> = { key: string | null; data?: T; error?: string };

export function useCrm<T>(key: string | null) {
  const [result, setResult] = useState<Resource<T>>({ key: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    crm<T>(key, controller.signal).then(
      (data) => { if (!controller.signal.aborted) setResult({ key, data }); },
      (error: unknown) => {
        if (!controller.signal.aborted) setResult({ key, error: error instanceof CrmError ? error.message : 'CRM 连接失败，请重试。' });
      },
    );
    return () => controller.abort();
  }, [key, attempt]);
  const retry = () => { setResult({ key: null }); setAttempt((value) => value + 1); };
  const refresh = () => setAttempt((value) => value + 1);
  return { ...(result.key === key ? result : { key }), retry, refresh };
}
