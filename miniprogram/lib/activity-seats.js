function seatOptions(limit) {
  return Array.from({ length: limit + 1 }, (_, count) => count + ' 位');
}

function registrationOptions(event) {
  const limit = Math.max(0, Math.min(event.companion_limit || 0, event.remaining - 1, 3));
  return seatOptions(limit);
}

function eventChangeOptions(event, guest) {
  const reserved = guest.reserved;
  if (!Number.isInteger(reserved) || reserved < 0 || reserved > 3) return null;
  const joined = guest.companions.filter(friend => ['confirmed', 'attended'].includes(friend.status)).length;
  const hasLimits = Number.isInteger(event.companion_limit) && Number.isInteger(event.remaining);
  const limit = hasLimits ? Math.min(3, event.companion_limit - joined, reserved + event.remaining) : reserved;
  return {
    joined, hasLimits,
    options: seatOptions(Math.max(0, reserved, limit)),
  };
}

function repliesClosed(event) {
  return event.late === true || event.closed === true ||
    (event.reply_by && Date.parse(event.reply_by) <= Date.now()) || false;
}

function seatConflict(error) {
  return error.code === 'capacity_reached' || error.code === 'companion_limit';
}

module.exports = { eventChangeOptions, registrationOptions, repliesClosed, seatConflict };
