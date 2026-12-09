export type RecordStatus = 'member' | 'prospect' | 'fan';
export type Customer = {
  id: number;
  name: string;
  phone: string;
  status: RecordStatus;
  level?: string | null;
  updated_at: string;
  store?: string;
  notes?: string;
  birthday?: string | null;
  created_at?: string;
  demo?: {
    note: string;
    spend: number;
    purchases: number;
    dormant?: boolean;
    preferences: string[];
    dates: { name: string; date: string }[];
    followUps: { channel: string; note: string; next: string; at: string }[];
  };
};
export type InviteStatus = 'confirmed' | 'tentative' | 'declined' | 'invited' | 'attended' | 'waitlist' | 'no_show';
export type DemoActivity = {
  id: number;
  name: string;
  date: string;
  time: string;
  location: string;
  status: 'open' | 'closed';
  invitations: Record<number, InviteStatus>;
  reminded: number[];
};

const entries = [
  ['陈女士', '0001', 'member', 'vic', '纪念日 · Akoya 珍珠', 286000, 6],
  ['孙女士', '0002', 'member', 'gold', '新客首单 · danger 耳环', 38500, 1],
  ['李先生', '0003', 'member', 'silver', '邀约尚未回执', 98000, 3],
  ['郑先生', '0004', 'prospect', '', '礼赠意向 · 预算 ¥30,000', 0, 0],
  ['周女士', '0005', 'member', 'gold', '生日礼遇待领取', 76800, 3],
  ['赵女士', '0006', 'member', 'silver', '186 天未到店 · balance 戒指', 64000, 2],
  ['何女士', '0007', 'prospect', '', '婚戒意向 · 明年 5 月婚期', 0, 0],
] as const;

function fixtureDate(index: number) {
  return `2026-12-0${8 - index}`;
}

export function freshDemo() {
  const customers: Customer[] = entries.map(([name, suffix, status, level, note, spend, purchases], index) => ({
    id: index + 1, name, phone: `1990000${suffix}`, status, level,
    store: '上海恒隆广场精品店', updated_at: fixtureDate(index), created_at: fixtureDate(index),
    birthday: index === 4 ? '1990-12-09' : null,
    demo: {
      note, spend, purchases, dormant: index === 5,
      preferences: index === 0 ? ['Akoya 珍珠', 'balance', '纪念日礼物'] : [],
      dates: index === 0 ? [{ name: '结婚纪念日', date: '2026-12-10' }] : [],
      followUps: index === 0 ? [{ channel: '到店', note: '到店试戴 balance 系列，偏好 Akoya 珍珠。', next: '', at: '2026-12-06' }] : [],
    },
  }));
  const activities: DemoActivity[] = [
    {
      id: 1, name: '珠韵华章 · 私享鉴赏会', date: '12 月 20 日', time: '14:00–16:00', location: '上海恒隆广场精品店', status: 'open',
      invitations: { 1: 'confirmed', 2: 'confirmed', 3: 'invited', 4: 'tentative', 5: 'invited', 6: 'declined' }, reminded: [],
    },
    {
      id: 2, name: '冬日珍珠 · 作品试戴会', date: '12 月 27 日', time: '15:00–17:00', location: '上海恒隆广场精品店', status: 'open',
      invitations: { 1: 'confirmed', 3: 'invited', 7: 'tentative' }, reminded: [],
    },
    {
      id: 3, name: '光影之间 · 臻品预览', date: '11 月 28 日', time: '14:00–16:00', location: '上海恒隆广场精品店', status: 'closed',
      invitations: { 1: 'attended', 4: 'no_show', 6: 'attended' }, reminded: [],
    },
  ];
  return { customers, activities, completed: [] as number[], read: [] as number[] };
}

export type DemoState = ReturnType<typeof freshDemo>;

function phoneDigits(phone: string) {
  return phone.replace(/[\s()-]/g, '').replace(/^\+86(?=\d{11}$)/, '');
}

export function matchCustomer(customers: Customer[], input: string) {
  const query = phoneDigits(input.trim()).toLowerCase();
  return customers.filter((customer) => customer.name.toLowerCase().includes(query) || customer.phone.includes(query));
}

export function createCustomer(
  data: DemoState,
  input: { name: string; phone: string; source?: string; preferences?: string[]; notes?: string },
) {
  const name = input.name.trim();
  const phone = phoneDigits(input.phone);
  if (!/^1\d{10}$/.test(phone)) throw new Error('请输入 11 位中国大陆手机号。');
  if (data.customers.some((customer) => customer.phone === phone)) throw new Error('此手机号已存在于客户档案中。');
  if (!name) throw new Error('请输入客户姓名。');
  const now = new Date().toISOString();
  const customer: Customer = {
    id: Math.max(0, ...data.customers.map(({ id }) => id)) + 1,
    name, phone, status: 'prospect', updated_at: now, created_at: now,
    notes: input.notes?.trim(),
    demo: { note: input.source || '新客建档', spend: 0, purchases: 0, preferences: input.preferences || [], dates: [], followUps: [] },
  };
  return { ...data, customers: [customer, ...data.customers] };
}

const storageKey = 'tasaki-ba-demo-v1';

export function readDemo(): DemoState {
  try {
    const saved = sessionStorage.getItem(storageKey);
    if (!saved) return freshDemo();
    const { invitations, reminded, ...data }: DemoState & Pick<Partial<DemoActivity>, 'invitations' | 'reminded'> = JSON.parse(saved);
    const activities = data.activities ?? freshDemo().activities.map((activity) => activity.id === 1 ? {
      ...activity, invitations: invitations ?? activity.invitations, reminded: reminded ?? activity.reminded,
    } : activity);
    return { ...data, activities, customers: data.customers.map((customer) => ({
      ...customer,
      created_at: customer.created_at ?? (entries[customer.id - 1] ? fixtureDate(customer.id - 1) : customer.updated_at),
    })) };
  } catch {
    return freshDemo();
  }
}

export function saveDemo(state: DemoState) {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(state));
  } catch {
    // The preview remains usable in memory if storage is blocked.
  }
}

export const tasks = [
  { id: 1, group: 'date', tag: '纪念日', detail: '结婚纪念日 12 月 10 日 · 偏好 Akoya 珍珠', action: '发祝福' },
  { id: 3, group: 'event', tag: '活动', detail: '珠韵华章邀约尚未回执', action: '提醒' },
  { id: 5, group: 'date', tag: '生日', detail: '生日 12 月 9 日 · 生日礼遇待领取', action: '发祝福' },
  { id: 6, group: 'sleep', tag: '沉睡', detail: '已 186 天未到店 · 上次购买 balance 戒指', action: '写跟进' },
  { id: 2, group: 'event', tag: '首单', detail: '新客首单跟进 · danger 系列耳环', action: '写跟进' },
] as const;

export const inviteLabels: Record<InviteStatus, string> = {
  confirmed: '已确认', tentative: '待定', declined: '已婉拒', invited: '未回执', attended: '已签到',
  waitlist: '候补', no_show: '未到场',
};

export const preferenceGroups = [
  ['材质偏好', ['Akoya 珍珠', '南洋珍珠', '钻石', 'K18 黄金', '樱花金', '铂金']],
  ['系列偏好', ['balance', 'danger', 'chants', 'basic', 'bridal']],
  ['购买场合', ['自用', '纪念日礼物', '婚嫁', '送家人', '商务']],
] as const;

export const notices = [
  { id: 1, type: '跨店消费', title: '陈女士在北京 SKP 完成购买', body: '购买 balance 系列作品，可在下次联系时跟进。', date: '今天 09:18', customer: 1 },
  { id: 2, type: '归属变更', title: '郑先生已分配至您的名下', body: '已同步客户档案和当前意向。', date: '昨天 16:20', customer: 4 },
  { id: 3, type: '跨店消费', title: '孙女士在上海港汇完成购买', body: '客户归属保持在当前门店。', date: '昨天 14:10', customer: 2 },
] as const;
