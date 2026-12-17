const statuses = { member: '会员', prospect: '潜客', fan: '关注' };
const inviteLabels = { invited: '未回执', confirmed: '已确认', tentative: '待定', declined: '已婉拒', waitlist: '候补', attended: '已签到', no_show: '未到场' };

function labelDate(value) {
  return value ? value.slice(0, 10) : '—';
}

function eventDate(value) {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ') : '—';
}

function pointsLabel(value) {
  return value == null ? '—' : Number(value).toLocaleString('zh-CN');
}

function money(value) {
  return value == null ? '—' : `¥${Number(value).toLocaleString('zh-CN')}`;
}

function customerRow(row) {
  return {
    ...row,
    initial: Array.from(row.name)[0] || '客',
    badge: statuses[row.status],
    tier: row.status === 'member' && row.level
      ? ({ silver: '银卡', gold: '金卡' }[row.level.toLowerCase()] || row.level.toUpperCase()) : '',
    storeLabel: row.store_name_translations?.['zh-CN'] || row.store || '',
    updatedLabel: labelDate(row.updated_at),
  };
}

function recordId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

module.exports = { inviteLabels, pointsLabel, labelDate, eventDate, money, customerRow, recordId };
