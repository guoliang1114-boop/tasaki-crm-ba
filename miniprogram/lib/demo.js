const { eventDate } = require('./presentation');

// 每次体验重新创建。只处理明确支持的操作，不依赖网络、账号或本地存储。
function createDemo() {
  const now = () => new Date().toISOString();
  const started = now();
  const store = { name: '体验精品店', address: '示例广场一层' };
  const user = { display_name: '体验顾问', store: store.name };
  const customers = [
    { id: 1, name: '林女士', status: 'member', intents: ['珍珠', '礼赠'], notes: '偏好简约款式。' },
    { id: 2, name: '方先生', status: 'prospect', intents: ['婚戒'] },
    { id: 3, name: '苏女士', status: 'fan', intents: ['钻石'] },
  ].map(row => ({ ...row, phone: '0000000100' + row.id, updated_at: started }));
  const event = {
    id: 1, name: '珍珠鉴赏会', location: store.name, starts_at: new Date(Math.min(Date.now() + 1800000, Date.parse(eventDate(started).slice(0, 10) + "T23:59:59.999+08:00"))).toISOString(),
    status: 'open', closed: false, companion_limit: 3,
    guests: customers.map(({ id, name }, index) => ({ id, name, status: ['confirmed', 'invited', 'tentative'][index],
      reserved: index === 0 ? 1 : 0, companions: [] })),
  };
  const logs = [];
  function record(action, guest, note = '') {
    logs.unshift({ id: logs.length + 1, at: now(), action, customer: { id: guest.id, name: guest.name },
      actor: user.display_name, seats: 0, note });
  }
  record('registered', event.guests[0], '携伴 1 位');

  function eventOptions(guest) {
    const occupied = event.guests.filter(item => ['confirmed', 'attended'].includes(item.status))
      .reduce((seats, item) => seats + 1 + item.reserved, 0);
    return { id: event.id, name: event.name, starts_at: event.starts_at, companion_limit: event.companion_limit,
      remaining: Math.max(0, 10 - occupied), status: guest?.status || null, reserved: guest?.reserved ?? 0 };
  }
  const history = new Map(customers.map(({ id }) => [id, [{ kind: 'created', at: started, title: '建立客户档案' }]]));
  history.get(1).unshift({ kind: 'follow_up', at: started, title: '已确认参加珍珠鉴赏会。', meta: { channel: 'phone' } });

  function profile(customer) {
    const member = customer.status === 'member';
    return {
      summary: { total_spend: member ? 28000 : 0, orders: member ? 1 : 0, last_purchase_at: member ? started : null },
      permissions: { member_code: member },
      tags: customer.intents.map((name, id) => ({ id, name })),
      purchases: member ? [{ id: 1, item_name: '珍珠耳环', purchased_at: started, amount: 28000, store: store.name }] : [],
      services: member ? [{ id: 1, service: '珠宝养护', service_date: started, status: 'completed', store: store.name }] : [],
      events: event.guests.filter(guest => guest.id === customer.id).map(guest => ({
        id: guest.id, title: event.name, starts_at: event.starts_at, status: guest.status,
      })),
      gifts: givings.filter(row => row.customer_id === customer.id).map(row => ({
        ...row, gift: giftTask().gift, task: giftTask().name,
      })),
      timeline: history.get(customer.id).slice(),
    };
  }

  function list(query) {
    const params = {};
    for (const pair of query.split('&')) {
      const [key, value] = pair.split('=');
      if (value) params[key] = decodeURIComponent(value);
    }
    const q = params.q || '';
    const rows = customers.filter(row => (!params.status || row.status === params.status)
      && (row.name.includes(q) || (params.lookup === 'name_or_tail' ? /^\d{4}$/.test(q) && row.phone.endsWith(q) : row.phone.includes(q))));
    const start = (Number(params.page || 1) - 1) * 10;
    return { count: rows.length, pages: Math.max(1, Math.ceil(rows.length / 10)), results: rows.slice(start, start + 10), previous: start > 0, next: start + 10 < rows.length };
  }

  function create({ name, phone, salutation, intents, notes, source, budget }) {
    if (customers.some(row => row.phone === phone)) throw new Error('该示例号码已建档。');
    const id = customers.length + 1;
    const at = now();
    customers.unshift({
      id, phone, name: name.endsWith(salutation) ? name : name + salutation, intents,
      status: 'prospect', notes: [source, budget, notes].filter(Boolean).join(' · '), updated_at: at,
    });
    history.set(id, [{ kind: 'created', at, title: '建立客户档案' }]);
    return { id };
  }

  const options = {
    store: store.name, services: [{ id: 'visit', name: '到店鉴赏' }, { id: 'care', name: '保养清洁' }],
    slots: [{ id: 1, name: '明天 10:00' }, { id: 2, name: '明天 15:00' }],
  };

  let givings = [];
  let nextGiving = 1;
  function giftTask() {
    const delivered = givings.filter(item => item.state === 'observing').length;
    return { id: 1, name: '到店礼遇', gift: '珠宝收纳袋', starts_on: started.slice(0, 10),
      ends_on: new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10),
      state: 'active', days_left: 30, quantity: 2, delivered, chosen: givings.length - delivered, remaining: 2 - givings.length };
  }

  const materials = require('./demo-materials').demoMaterials(list, customers);

  async function request(path, { data, method = data === undefined ? 'GET' : 'POST' } = {}) {
    const [route, query = ''] = path.split('?');
    if (route.startsWith('ba/mini/materials/')) return materials(route.slice('ba/mini/materials/'.length), query, data);
    if (route === 'ba/mini/gifts/') return { tasks: [giftTask()] };
    if (route === 'ba/mini/notices/') return { notices: [] };
    if (route === 'ba/mini/gifts/1/') return { ...giftTask(), givings: givings.map(row => ({ ...row })) };
    if (route === 'ba/mini/gifts/1/customers/') {
      const page = list(query);
      return { total: page.count, has_more: page.next, customers: page.results.map(row => ({ ...row, gifts_12m: [],
        chosen: givings.some(item => item.customer_id === row.id) })) };
    }
    if (route === 'ba/mini/gifts/1/givings/' && method === 'POST') {
      const rows = data.customer_ids.map(id => customers.find(item => item.id === id));
      if (rows.length > giftTask().remaining || rows.some(row => !row || givings.some(item => item.customer_id === row.id))) throw new Error('无法选择该客户。');
      for (const row of rows) givings.push({ id: nextGiving++, customer_id: row.id, customer_name: row.name,
        staff: user.display_name, state: 'chosen', chosen_at: new Date().toISOString() });
      return giftTask();
    }
    const giving = /^ba\/mini\/gifts\/1\/givings\/(\d+)\/(delivered\/)?$/.exec(route);
    if (giving) {
      const row = givings.find(item => item.id === Number(giving[1]));
      if (!row || row.state !== 'chosen') throw new Error('记录已变化。');
      if (method === 'DELETE') givings = givings.filter(item => item !== row);
      else if (giving[2] && method === 'POST') {
        row.state = 'observing';
        row.delivered_at = new Date().toISOString();
      }
      return row;
    }
    if (method === 'GET') {
      if (route === 'ba/mini/auth/session/') return { user };
      if (route === 'my-store/') return { store };
      if (route === 'dashboard/') return {
        customers: customers.length, created_this_month: customers.length,
        members: customers.filter(row => row.status === 'member').length,
        prospects: customers.filter(row => row.status === 'prospect').length,
      };
      if (route === 'campaigns/advisor-events/') return [{
        ...event, remaining: eventOptions().remaining, guests: event.guests.map(guest => ({ ...guest, can_walk_in: ['invited','tentative','declined'].includes(guest.status) })),
      }];
      if (route === 'campaigns/events/1/log/') return logs.slice(0, 200).map(row => ({ ...row }));
      if (route === 'customers/') return list(query);
    }
    if (method === 'POST' && route === 'customers/') return create(data);
    const reply = /^ba\/mini\/customers\/(\d+)\/event-reply\/$/.exec(route);
    if (method === 'POST' && reply) {
      const guest = event.guests.find(row => row.id === Number(reply[1]));
      if (data.event_id !== event.id || !['invited','tentative'].includes(guest?.status) || !['tentative','declined'].includes(data.status)) throw Error('请刷新客户回复');
      guest.status = data.status;
      record(data.status, guest, data.reason);
      return {event:event.id,status:guest.status};
    }
    const cancel = /^ba\/mini\/customers\/(\d+)\/event-registration\/cancel\/$/.exec(route);
    if (method === 'POST' && cancel) {
      const guest = event.guests.find(item => item.id === Number(cancel[1]));
      if (data.event_id !== event.id || guest?.status !== 'confirmed') throw new Error('该报名暂不可取消。');
      guest.status = 'declined';
      guest.reserved = 0;
      record('cancelled', guest);
      return { event: event.id, status: guest.status, cancelled: true };
    }
    const reset = /^customers\/(\d+)\/member-code\/reset\/$/.exec(route);
    if (method === 'POST' && reset) {
      const row = customers.find(item => item.id === Number(reset[1]) && item.status === 'member');
      if (!row) throw new Error('未找到可操作的会员档案。');
      return { reset: true };
    }
    const assist = /^ba\/mini\/customers\/(\d+)\/(notes|booking|event-registration|walk-in)\/$/.exec(route);
    if (assist) {
      const row = customers.find(item => item.id === Number(assist[1]));
      if (!row) throw new Error('未找到体验档案。');
      if (['event-registration', 'walk-in'].includes(assist[2])) {
        const walk = assist[2] === 'walk-in';
        let guest = event.guests.find(item => item.id === row.id);
        const confirmed = guest?.status === 'confirmed';
        const attended = guest?.status === 'attended';
        const options = eventOptions(guest);
        if (method === 'GET') return walk || (!confirmed && !attended) ? [options] : [];
        if (data.event_id !== event.id || attended || (!walk && guest?.status === 'declined' && !data.reason?.trim()) || data.consent !== true) {
          throw new Error('该场次暂不可操作。');
        }
        const count = walk && confirmed ? guest.reserved : (data.companion_count ?? (confirmed ? guest.reserved : 0));
        if (!Number.isInteger(count) || count < 0 || count > event.companion_limit ||
            (confirmed ? count - guest.reserved : 1 + count) > options.remaining) throw new Error('席位不足，请核对携伴人数。');
        if (!guest) {
          guest = { id: row.id, name: row.name, companions: [] };
          event.guests.push(guest);
        }
        const changed = !confirmed || guest.reserved !== count;
        guest.status = walk ? 'attended' : 'confirmed';
        guest.reserved = count;
        if (walk || changed) {
          record(walk ? (confirmed ? 'checked_in' : 'walk_in') : 'registered', guest,
            [data.reason, count ? '携伴 ' + count + ' 位' : ''].filter(Boolean).join(' · '));
          history.get(row.id).unshift({ kind: 'event', at: now(), title: event.name + (walk ? '签到' : '报名') });
        }
        return { event: event.id, status: guest.status, companion_count: count, ...(walk ? { registered: !confirmed } : { created: !confirmed }) };
      }
      if (assist[2] === 'notes' && method === 'POST') {
        row.notes = `${eventDate(now())} · ${user.display_name}\n${data.note}`;
        return { notes: row.notes };
      }
      if (method === 'GET') return { ...options };
      const slot = options.slots.find(item => item.id === data.slot);
      const service = options.services.find(item => item.id === data.service);
      if (!slot || !service) throw new Error('请重新选择预约时段。');
      options.slots = options.slots.filter(item => item !== slot);
      history.get(row.id).unshift({ kind: 'appointment', at: now(), title: service.name + ' · ' + slot.name });
      return { created: true };
    }
    const match = /^customers\/(\d+)\/(profile\/|follow-ups\/)?$/.exec(route);
    if (match) {
      const id = Number(match[1]);
      const index = customers.findIndex(row => row.id === id);
      if (index < 0) throw new Error('未找到体验档案。');
      const customer = customers[index];
      if (method === 'GET' && !match[2]) return { ...customer };
      if (method === 'GET' && match[2] === 'profile/') return profile(customer);
      if (method === 'POST' && match[2] === 'follow-ups/') {
        const at = now();
        history.get(id).unshift({ kind: 'follow_up', at, title: data.note, meta: { channel: data.channel, handled_by: user.display_name } });
        customers.splice(index, 1);
        customers.unshift({ ...customer, updated_at: at });
        return { id: history.get(id).length };
      }
    }
    throw new Error('体验模式不支持此操作。');
  }

  function checkIn(eventId, guestId) {
    const guest = event.guests.find(row => row.id === guestId);
    if (eventId !== event.id || guest?.status !== 'confirmed') throw new Error('请选择已确认且未签到的示例客户。');
    guest.status = 'attended';
    guest.checked_in_at = now();
    record('checked_in', guest);
    history.get(guestId).unshift({ kind: 'event', at: now(), title: event.name + '签到' });
  }

  return { request, checkIn, nextPhone: () => String(1001 + customers.length).padStart(11, '0') };
}

module.exports = { createDemo };
