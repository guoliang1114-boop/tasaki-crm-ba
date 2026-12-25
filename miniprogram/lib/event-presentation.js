const { eventDate, inviteLabels } = require('./presentation');
const { repliesClosed } = require('./activity-seats');

function eventAvailability(event, now = Date.now()) {
  const start = Date.parse(event.starts_at);
  const today = eventDate(new Date(now).toISOString()).slice(0, 10);
  const day = eventDate(event.starts_at).slice(0, 10);
  const open = event.status === 'open' && Number.isFinite(start) && day >= today;
  const canCheckIn = open && day === today;
  return {
    canCancel: open && now < start,
    canCheckIn,
    statusLabel: !open ? '已结束' : canCheckIn ? '活动当天' : '邀约中',
    registrationLabel: repliesClosed(event) ? '补报名' : '代客报名',
  };
}

function eventGuest(guest, event) {
  return {
    ...guest, host: guest.brought_by, label: inviteLabels[guest.status] || '—',
    initial: Array.from(guest.name)[0] || '客',
    companions: (guest.companions || []).map(friend => ({ ...friend, label: inviteLabels[friend.status] || '—' })),
    canEditCompanions: guest.status === 'confirmed' && !guest.brought_by && guest.can_edit_companion_count !== false &&
      Number.isInteger(guest.reserved) && (guest.reserved > 0 || event.companion_limit > 0),
  };
}

module.exports = { eventAvailability, eventGuest };
