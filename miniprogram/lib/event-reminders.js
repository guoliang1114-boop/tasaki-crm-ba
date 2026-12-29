const { localDate } = require('./event-presentation');
const reasons = {
  responded: '客户已回复', blocked: '客户已拒收', withdrawn: '客户已撤回授权', no_wecom: '未关联企微好友',
  pending: '已有待发送任务', frequency: '已达频控上限', recent_reminder: '近期已提醒', already_sent: '已发送',
};
const taskLabels = {
  creating: '正在创建', unknown: '创建结果待核实', pending: '待企微确认', partial: '部分送达',
  sent: '已送达', failed: '未送达', cancelled: '已取消',
};
function schedule(info, zone) {
  if (info?.schedule === 'scheduled' && info.next_remind_at) return '下次自动提醒　' + localDate(info.next_remind_at, zone).slice(5);
  if (info?.schedule === 'none') return '未配置自动提醒';
  return info?.schedule === 'finished' ? '暂无后续自动提醒' : '自动提醒计划暂不可用';
}
function endpoint(eventId) {
  return 'ba/mini/events/' + eventId + '/reminders/';
}
async function preview(api, eventId, candidates, term = '') {
  const data = candidates ? { customer_ids: candidates.map(g => g.id) } : { scope: 'invited', q: term.trim() };
  const p = await api(endpoint(eventId) + 'plan/', { data });
  const ids = data.customer_ids || p.candidates.map(row => row.id);
  const covered = new Set([...p.eligible_ids, ...p.excluded.map(r => r.customer_id)]);
  if (p.event_id !== eventId || p.candidate_count !== ids.length || p.eligible_count !== p.eligible_ids.length ||
      p.eligible_count + p.excluded.length !== ids.length || covered.size !== ids.length || !ids.every(id => covered.has(id)) ||
      (p.eligible_count && !p.quiet_until && (!p.plan_id || !p.content || !(p.interval_hours >= 24)))) {
    throw new Error('提醒名单或内容不完整，请刷新重试。');
  }
  return p;
}
function reminderError(e) {
  if (e.status === 403) return '客户归属或操作权限已变更，请返回刷新名单。';
  return ({
    reminder_closed: '当前活动已停止提醒，请返回刷新名单。', template_unavailable: '暂无可用提醒模板，请联系总部。',
    request_conflict: '创建记录与本次选择不一致，请先核对原任务。', plan_changed: '提醒内容或发送条件已变化。',
    plan_expired: '提醒预览已过期。', selection_changed: '部分客户已回复或不再符合提醒条件。',
    duplicate_customer: '客户档案已合并，请刷新名单。',
  })[e.code] || e.message;
}
function taskUrl(task) {
  return '/pages/broadcast-task/index?ids=' + task.broadcast_ids.join(',') + '&activity=' + task.event_id;
}
module.exports = { reasons, schedule, taskLabels, endpoint, preview, reminderError, taskUrl };
