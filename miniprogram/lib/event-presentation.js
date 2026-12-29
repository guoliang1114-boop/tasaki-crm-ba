const { eventDate, inviteLabels } = require('./presentation');
const { repliesClosed } = require('./activity-seats');

function localDate(value, zone) {
  if (!value) return '—';
  if (!zone || zone === 'Asia/Shanghai') return eventDate(value);
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const parts = {};
  for (const p of fmt.formatToParts(new Date(value))) parts[p.type] = p.value;
  return parts.year + '-' + parts.month + '-' + parts.day + ' ' + parts.hour + ':' + parts.minute;
}

async function storeZone(page) {
  if (!page.zone) {
    const { user } = await page.api('ba/mini/auth/session/');
    page.zone = user?.store_timezone || 'Asia/Shanghai';
  }
  return page.zone;
}

function eventAvailability(event, now = Date.now()) {
  const start = Date.parse(event.starts_at);
  const today = localDate(new Date(now).toISOString(), event.zone).slice(0, 10);
  const day = localDate(event.starts_at, event.zone).slice(0, 10);
  const open = event.status === 'open' && Number.isFinite(start) && day >= today;
  const canCheckIn = open && day === today;
  const phase = !open ? 'ended' : canCheckIn ? 'today' : 'invite';
  const canCancel = open && now < start;
  return {
    canCancel, canCheckIn, phase,
    canRemind: phase === 'invite' && !repliesClosed(event) && event.reminder?.enabled === true,
    statusLabel: !open ? '已结束' : canCheckIn ? (canCancel ? '活动当天 · 开始前' : '活动当天')
      : repliesClosed(event) ? '回执已截止' : '邀约中',
  };
}

function defaultIndex(events) {
  const priority = { today: 0, invite: 1, ended: 2 };
  let best = -1, rank, time;
  events.forEach((event, index) => {
    const phase = eventAvailability(event).phase;
    const value = Date.parse(event.starts_at) * (phase === 'ended' ? -1 : 1);
    if (best < 0 || priority[phase] < rank || (priority[phase] === rank && value < time)) {
      best = index;
      rank = priority[phase];
      time = value;
    }
  });
  return best;
}

function eventGuest(guest, event) {
  const host = guest.brought_by || '';
  const companions = (guest.companions || []).map(friend => ({ ...friend, label: inviteLabels[friend.status] || '—' }));
  const joined = companions.filter(friend => ['confirmed', 'attended'].includes(friend.status)).length;
  const review = guest.status === 'waitlist' && guest.origin === 'shared';
  return {
    ...guest, host, label: inviteLabels[guest.status] || '—', review, joined,
    initial: Array.from(guest.name)[0] || '客', companions,
    canEditCompanions: guest.status === 'confirmed' && !host && guest.origin !== 'companion' &&
      guest.can_edit_companion_count !== false && Number.isInteger(guest.reserved) &&
      (guest.reserved > 0 || (event.companion_limit > joined && event.remaining > 0)),
  };
}

const labels = { ...inviteLabels, all: '全部', waiting: '已确认未签到', rate: '到场率' };
const phases = {
  invite: { title: '我的邀约名单', stats: ['confirmed', 'tentative', 'invited'], filters: ['invited', 'confirmed', 'tentative', 'declined'] },
  today: { title: '现场来宾', stats: ['confirmed', 'attended', 'waiting'], filters: ['attended', 'waiting'] },
  ended: { title: '出席名单', stats: ['attended', 'no_show', 'rate'], filters: ['attended', 'no_show'] },
};

function roster(event, requested, term) {
  const phase = eventAvailability(event);
  const config = phases[phase.phase];
  const guests = event.guests || [];
  const counts = { ...event.counts, all: event.guest_count ?? guests.length };
  if (!event.counts) {
    for (const { status } of guests) counts[status] = (counts[status] || 0) + 1;
  }
  counts.waiting = counts.confirmed || 0;
  counts.confirmed = counts.waiting + (counts.attended || 0);
  counts.rate = counts.all ? (100 * (counts.attended || 0) / counts.all).toFixed(1) + '%' : '—';
  const filters = ['all', ...config.filters];
  if (phase.phase === 'invite' && counts.waitlist) filters.push('waitlist');
  if (phase.canCheckIn && requested === 'confirmed') filters.push('confirmed');
  const tab = filters.includes(requested) ? requested : 'all';
  const keyword = term.trim().toLowerCase();
  const searched = guests.filter(({ name }) => name.toLowerCase().includes(keyword));
  const matchesStatus = (id, status) => id === 'all' || id === status ||
    (id === 'confirmed' && status === 'attended') || (id === 'waiting' && status === 'confirmed');
  const matches = searched.filter(({ status }) => matchesStatus(tab, status));
  const stats = ['all', ...config.stats].map(id => ({ id, value: counts[id] || 0, label: id === 'all' ? '我的邀约' : labels[id] }));
  const tabs = filters.map(id => ({
    id, label: labels[id],
    count: Array.isArray(event.guests) && keyword
      ? searched.filter(({ status }) => matchesStatus(id, status)).length
      : counts[id] ?? 0,
  }));
  return { ...phase, counts, matches, tabs, tab, stats, title: config.title };
}

function guestRow(guest, phase) {
  const { id, name, status, reserved, brought_by: host, origin, attendance } = guest;
  const check = phase === 'today' && (status === 'confirmed' || (status === 'attended' && attendance?.status === 'partial'));
  const book = phase === 'invite' && !origin && ['invited', 'tentative'].includes(status);
  return { id, name, status, reserved, host: host || '', initial: Array.from(name)[0] || '客',
    label: attendance?.status === 'partial' ? '部分签到 · ' + attendance.attended + ' / ' + attendance.expected : check ? '已确认 · 未签到' : inviteLabels[status] || '—',
    quick: host && !attendance ? '' : book ? 'register' : check ? 'check-in' : '' };
}

async function guestActivity(page, eventId, customerId) {
  const path = 'campaigns/advisor-events/';
  const result = await page.api(page.demoSession ? path : path + '?event_id=' + eventId + '&customer_id=' + customerId);
  if (Array.isArray(result)) return result.find(row => row.id === eventId);
  if (result.event_id !== eventId) return null;
  const { results, ...activity } = result;
  return { ...activity, guests: results };
}

module.exports = { guestActivity, eventAvailability, eventGuest, defaultIndex, roster, guestRow, storeZone, localDate };
