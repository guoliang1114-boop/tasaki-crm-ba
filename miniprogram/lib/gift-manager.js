// The manager delivery endpoint accepts existing store records only.
function deliverable(task) {
  if (task.state !== 'active') return 0;
  return task.givings.filter(g => g.state === 'chosen' && !g.pending && g.reserved !== false).length;
}

// The ledger is newest first. A correction does not change the original operator.
function operators(actions) {
  const result = new Map();
  for (const action of actions) {
    if (action.kind === 'delivery' && !result.has(action.giving_id)) result.set(action.giving_id, action.actor);
  }
  return result;
}

const corrections = [
  { kind: 'undo', title: '撤销误登记', note: '礼品仍在店内，撤销后恢复为未发放' },
  { kind: 'correct', title: '更正收礼人', note: '实物已交付，仅更正客户，库存不变' },
  { kind: 'wrong', title: '上报错赠', note: '实物交给了错误的客户，提交总部审批' },
];

module.exports = { deliverable, operators, corrections };
