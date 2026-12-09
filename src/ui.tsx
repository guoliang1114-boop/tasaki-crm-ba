import type { ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';

const iconPaths = {
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  users: 'M15 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.9M17 3.2a4 4 0 0 1 0 7.6M12.5 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  calendar: 'M4 6h16v15H4zM4 10h16M8 3v5M16 3v5',
  user: 'M4 21c0-4.5 3.5-7 8-7s8 2.5 8 7M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  add: 'M3 21c0-4 3-6.5 7-6.5M18 13v8M14 17h8M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M4 12h16',
  tag: 'M3 12V4h8l10 10-8 8L3 12zM8 8h.01',
  image: 'M3 5h18v14H3zM3 17l5-5 4 4 4-5 5 5M8 9h.01',
  bell: 'M6 10a6 6 0 0 1 12 0v5l2 3H4l2-3zM10 21h4',
  back: 'M15 5l-7 7 7 7',
  next: 'M9 5l7 7-7 7',
  search: 'M15.5 15.5 21 21M17.5 10.5a7 7 0 1 1-14 0 7 7 0 0 1 14 0Z',
  copy: 'M8 8h12v12H8zM16 4H4v12',
} as const;

export type IconName = keyof typeof iconPaths;
export function Icon({ name, size = 24 }: { name: IconName; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.45"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={iconPaths[name]} /></svg>;
}

const navigation = [
  ['/', 'grid', '工作台'], ['/customers', 'users', '客户'], ['/event', 'calendar', '活动'], ['/performance', 'user', '我的'],
] as const;

export function Navigation() {
  const { pathname } = useLocation();
  if (!navigation.some(([path]) => path === pathname)) return null;
  return <nav className="bottom-nav" aria-label="主导航">
    {navigation.map(([to, icon, label]) => <NavLink key={to} to={to} end className="nav-link">
      <Icon name={icon} /><span>{label}</span>
    </NavLink>)}
  </nav>;
}

export function PageHeader({ title, back, action }: { title: string; back: string; action?: ReactNode }) {
  return <header className="page-header">
    <Link className="icon-button" to={back} aria-label="返回"><Icon name="back" size={20} /></Link>
    <h1>{title}</h1>
    <div className="page-action">{action}</div>
  </header>;
}

export function Section({ title, action, children, className = '' }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`panel ${className}`}>
    <div className="section-head"><h2>{title}</h2>{action}</div>
    {children}
  </section>;
}

export function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  return <span className={large ? 'avatar avatar-large' : 'avatar'} aria-hidden="true">{[...name][0]}</span>;
}

export function Selectors({ values, active, onSelect, label, chips = false }: {
  values: readonly (readonly [string, string])[]; active: string; onSelect: (key: string) => void; label: string; chips?: boolean;
}) {
  return <div className={chips ? 'selectors chips' : 'selectors tabs'} role="group" aria-label={label}>
    {values.map(([key, text]) => <button key={key} aria-pressed={key === active} onClick={() => onSelect(key)}>{text}</button>)}
  </div>;
}

export function Feedback({ children, error = false }: { children: ReactNode; error?: boolean }) {
  return <p className={error ? 'feedback error' : 'feedback'} role={error ? 'alert' : 'status'}>{children}</p>;
}

export const money = (value: number | string) => new Intl.NumberFormat('zh-CN', {
  style: 'currency', currency: 'CNY', maximumFractionDigits: 2, minimumFractionDigits: 0,
}).format(Number(value));

export const shortDate = (date?: string | null) => date?.slice(0, 10) || '—';

export function Search({ label, value, set, placeholder }: { label: string; value: string; set: (value: string) => void; placeholder: string }) {
  return <label className="search">
    <Icon name="search" size={18} />
    <input aria-label={label} type="search" enterKeyHint="search" value={value} onChange={(event) => set(event.target.value)} placeholder={placeholder} />
  </label>;
}
