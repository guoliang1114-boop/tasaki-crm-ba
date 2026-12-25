const { eventDate } = require('./presentation');

const labels = {
  stock: '库存', assign: '分配客户', log: '流水与审批', sent: '送出纠错',
  receipt: '到货入库', adjust: '盘点调整', delivery: '登记送出', delivery_undo: '撤销送出',
  cancel: '取消预留', promise: '登记承诺', correct: '更正收礼人', wrong: '上报错赠',
  return: '收回入库', replace: '另建补送单', approve: '通过取消', reject: '驳回取消', undo: '撤销误登记',
  done: '已处理', void: '已作废', approved: '已通过', rejected: '已驳回', pending: '待复核',
};

function ledgerRows(actions, active) {
  const resolved = new Set(actions.map(a => a.parent + '/' + a.kind));
  return actions.map(a => {
    const choices = [];
    if (a.kind === 'cancel' && a.state === 'pending') choices.push('approve', 'reject');
    if (a.kind === 'wrong' && a.state === 'approved') {
      if (!resolved.has(a.id + '/return')) choices.push('return');
      if (active && !resolved.has(a.id + '/replace')) choices.push('replace');
    }
    return {
      id: a.id, kind: a.kind, rawState: a.state, label: labels[a.kind] || a.kind, state: labels[a.state] || a.state,
      date: eventDate(a.created_at), actor: a.actor, quantity: a.quantity, reference: a.reference,
      giving: a.giving_id, customer: a.before?.customer_id || a.after?.customer_id,
      corrected: a.kind === 'correct' ? a.after?.customer_id : null,
      reason: a.reason, decision: a.decision, reviewer: a.reviewer, reviewed: eventDate(a.reviewed_at), choices,
    };
  });
}

module.exports = { labels, ledgerRows };
