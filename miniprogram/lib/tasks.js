const { eventDate, recordId, money } = require('./presentation');

const tiers = { top_vic: '顶级 VIC', vic: 'VIC', core: '核心客户', new: '新客', potential: '潜力客户', other: '其他' };
const kinds = {
  invite: '活动邀约', phone: '电话邀约', material: '素材群发', give: '礼品派发',
  confirm: '到店前确认', outcome: '到店结果', contact: '定期联系',
  allocate: '额度分配', assign: '候选分配', unowned: '无归属预约', review: '年度复核',
};
const managerKinds = ['allocate', 'assign', 'unowned', 'review'];
const statuses = { pending: '待办', overdue: '已超期', failed: '异常', completed: '已完成' };

// PC 共享接口与小程序专用路由使用同一份数据结构。仅在鉴权明确拒绝路径时尝试专用查询。
// 写入沿用读取时的路由，不重放业务请求。
async function readTaskApi(api, path) {
  try {
    return { result: await api(path), mini: false };
  } catch (error) {
    if (error.code !== 'ba_path_not_allowed') throw error;
    try {
      return { result: await api('ba/mini/' + path), mini: true };
    } catch (fallback) {
      if (fallback.status === 404) throw new Error('当前 CRM 尚未开放该小程序接口。');
      throw fallback;
    }
  }
}

async function board(api, query) {
  const params = Object.entries(query).filter(([, v]) => v).map(([k,v]) => k + '=' + encodeURIComponent(v));
  const { result, mini } = await readTaskApi(api, 'tasks/?' + params.join('&'));
  if (!Array.isArray(result?.results) || !result.summary) throw new Error('任务数据暂不可用。');
  return { ...result, mini };
}

function destination(row, manager) {
  const { kind, target: t, status } = row;
  const customer = recordId(t.customer_id);
  const gift = recordId(t.gift_task_id);
  if (gift && kind === 'assign' && manager) return '/pages/gift-admin/index?id=' + gift + '&tab=assign';
  if (gift) return '/pages/gift-tasks/detail?id=' + gift;
  const ids = (t.broadcast_ids || []).map(recordId).filter(Boolean);
  if (ids.length) return '/pages/broadcast-task/index?ids=' + ids.join(',');
  if (!customer) return '';
  if (status !== 'completed') {
    if (!manager && kind === 'phone' && recordId(t.phone_task_id)) {
      return '/pages/contact/index?id=' + customer + '&channel=phone&scene=event&phoneTaskId=' + t.phone_task_id
        + (recordId(t.event_id) ? '&activity=' + t.event_id : '');
    }
    if (kind === 'contact') return '/pages/contact/index?id=' + customer + '&mode=record';
  }
  return '/pages/customer/index?id=' + customer;
}

function taskRow(row, manager, people) {
  const p = row.progress || {};
  const t = row.target || {};
  const active = row.status !== 'completed';
  const confirm = (row.kind === 'confirm' && !manager) || (manager && row.kind === 'unowned' && p.phase === 'confirm');
  const outcome = row.kind === 'outcome' || (row.kind === 'unowned' && p.phase === 'outcome');
  const lines = {
    give: '已送 ' + p.delivered + ' / ' + p.quantity + ' · 待选 ' + p.to_pick + ' · 待送 ' + p.to_deliver + ' · 损耗 ' + p.lost,
    allocate: '已分 ' + p.allocated + ' / ' + p.quantity + ' · 待分 ' + p.remaining,
    review: (tiers[p.from_tier] || p.from_tier) + ' → ' + (tiers[p.to_tier] || p.to_tier)
      + ' · 年度消费 ' + money(p.spend),
    contact: '上次联系 ' + (p.last_contact ? eventDate(p.last_contact) : '暂无记录'),
    assign: '待指派 ' + p.remaining + ' 人',
    confirm: ({ confirmed: '已确认', unreachable: '未接通', change_requested: '申请改期' })[p.result] || '待确认',
    outcome: ({ completed: '已到店', no_show: '未到店' })[p.result] || '待登记到店结果',
  };
  const detail = ['invite','material'].includes(row.kind) ? '已送达 ' + p.sent + ' / ' + p.total + ' · 失败 ' + p.failures
    : lines[row.kind === 'unowned' ? p.phase : row.kind] || p.reason || '';
  return {
    ...row, detail, date: eventDate(row.due_at), state: statuses[row.status],
    owner: manager ? people[row.staff_id] || '店长' : '',
    url: destination({ ...row, target: t }, manager),
    canChat: Boolean(active && row.kind === 'contact' && recordId(t.customer_id)),
    canConfirm: Boolean(confirm && active && p.actionable && recordId(t.appointment_id) && recordId(t.slot_id)),
    canReview: Boolean(manager && active && row.kind === 'review' && p.decision === 'pending' && recordId(t.review_id)),
    outcomeId: outcome && active ? recordId(t.appointment_id) : null,
  };
}

module.exports = { kinds, managerKinds, statuses, readTaskApi, board, taskRow };
