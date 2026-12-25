const { openWorkspace } = require('../../lib/crm');
const { base } = require('../../lib/gift-tasks');
const { eventDate, recordId } = require('../../lib/presentation');

const labels = {
  stock: '库存', assign: '分配客户', log: '流水与审批', sent: '送出纠错',
  receipt: '到货入库', adjust: '盘点调整', delivery: '登记送出', delivery_undo: '撤销送出',
  cancel: '取消预留', promise: '登记承诺', correct: '更正收礼人', wrong: '上报错赠',
  return: '收回入库', replace: '另建补送单', approve: '通过取消', reject: '驳回取消', undo: '撤销误登记',
  done: '已处理', void: '已作废', approved: '已通过', rejected: '已驳回', pending: '待复核',
};
const pageSize = 20;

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
      id: a.id, label: labels[a.kind] || a.kind, state: labels[a.state] || a.state,
      date: eventDate(a.created_at), actor: a.actor, quantity: a.quantity, reference: a.reference,
      giving: a.giving_id, customer: a.before?.customer_id || a.after?.customer_id,
      corrected: a.kind === 'correct' ? a.after?.customer_id : null,
      reason: a.reason, decision: a.decision, reviewer: a.reviewer, reviewed: eventDate(a.reviewed_at), choices,
    };
  });
}

Page({
  data: { labels, busy: false, tab: '', rows: [], page: 1, editing: '', error: '', message: '' },
  onLoad(query) {
    const id = recordId(query.id);
    if (id) this.path = base + id + '/';
    this.setData({ tab: query.tab || '' });
  },
  async onShow() {
    if (!openWorkspace(this) || this.demoSession || this.data.busy || this.data.editing) return;
    return this.load();
  },
  onPullDownRefresh() { return this.onShow().finally(() => wx.stopPullDownRefresh()); },
  async load() {
    if (!this.path) return this.setData({ error: '礼品任务编号无效。' });
    this.setData({ busy: true, error: '', task: null, rows: [], page: 1 });
    try {
      const task = await this.api(this.path);
      if (task.unshared == null) throw new Error('仅店长可管理本店赠礼。');
      const managed = !!task.selection;
      const assign = task.state !== 'ended' && (task.selection === 'segment' || task.mode === 'segment');
      const tabs = managed ? ['stock', 'log'] : [];
      if (assign) tabs.push('assign');
      if (managed || task.state === 'active') tabs.push('sent');
      const tab = tabs.includes(this.data.tab) ? this.data.tab : tabs[0];
      const { givings, ...summary } = task;
      this.sent = givings.filter(r => r.delivered_at && !r.pending).map(r => ({
        id: r.id, name: r.customer_name, customer: r.customer_id, actor: r.staff, date: eventDate(r.delivered_at),
        choices: managed ? ['undo', 'correct', 'wrong'] : ['undo'],
      }));
      this.setData({ task: summary, tabs, tab: tab || '', pendingOnly: false });
      await this.loadTab();
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  async loadTab() {
    const { tab, task } = this.data;
    this.entries = [];
    this.setData({ rows: [], page: 1, more: false, stock: null, staff: [], pendingOnly: false });
    if (tab === 'assign') {
      const [people, quotas] = await Promise.all([this.api(this.path + 'unassigned/'), this.api(this.path + 'allocations/')]);
      this.setData({ staff: quotas.staff.filter(r => r.working) });
      this.entries = people.customers;
    } else if (tab === 'sent') {
      this.entries = this.sent;
    } else if (tab === 'log' || tab === 'stock') {
      const ledger = await this.api(this.path + 'stock/');
      this.setData({ stock: ledger.stores[0] || null });
      this.entries = ledgerRows(ledger.actions, task.state === 'active');
    }
    this.render(1);
  },
  async switchTab(e) {
    const { tab } = e.currentTarget.dataset;
    if (this.data.busy || this.data.editing || !this.data.tabs.includes(tab)) return;
    this.setData({ tab, error: '', message: '', busy: true });
    try { await this.loadTab(); }
    catch (err) { this.setData({ error: err.message }); }
    finally { this.setData({ busy: false }); }
  },
  render(page) {
    const entries = this.data.pendingOnly ? this.entries.filter(r => r.choices.length) : this.entries;
    this.setData({ page, rows: entries.slice((page - 1) * pageSize, page * pageSize), more: page * pageSize < entries.length });
  },
  turn(e) { this.render(Math.max(1, this.data.page + Number(e.currentTarget.dataset.step))); },
  pending() { this.setData({ pendingOnly: !this.data.pendingOnly }); this.render(1); },
  edit(e) {
    if (this.data.busy) return;
    const { kind, id } = e.currentTarget.dataset;
    const row = this.data.rows.find(r => r.id === Number(id));
    if (kind && !row?.choices?.includes(kind) && !(this.data.tab === 'stock' && this.data.stock &&
        (kind === 'adjust' || (kind === 'receipt' && this.data.task.state !== 'ended')))) return;
    this.setData({ editing: kind || '', selected: row || null, error: '', message: '', matches: [], target: null, keyword: '' });
  },
  keyword(e) { this.setData({ keyword: e.detail.value, target: null, matches: [] }); },
  async search() {
    if (this.data.busy || !this.data.keyword.trim()) return;
    this.setData({ busy: true, error: '', target: null, matches: [] });
    try {
      const result = await this.api('customers/?page=1&lookup=name_or_tail&q=' + encodeURIComponent(this.data.keyword.trim()));
      const matches = result.results.filter(r => r.id !== this.data.selected.customer)
        .map(r => ({ id: r.id, name: r.name, tail: (r.phone || '').slice(-4) }));
      this.setData({ matches, error: matches.length ? '' : '未找到其他客户，请换个关键词。' });
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  select(e) {
    if (this.data.busy) return;
    this.setData({ target: this.data.matches.find(r => r.id === Number(e.currentTarget.dataset.id)) || null });
  },
  assign(e) {
    const row = this.data.rows.find(r => r.id === Number(e.currentTarget.dataset.id));
    const staff = this.data.staff[Number(e.detail.value)];
    if (this.data.tab !== 'assign' || !row || !staff) return;
    return this.write('unassigned/', { customer_id: row.id, staff_id: staff.id }, '确认变更客户归属', row.name + ' → ' + staff.name);
  },
  submit(e) {
    const form = e.detail.value;
    const { editing: kind, selected, target, stock, task, busy } = this.data;
    if (!kind || busy) return;
    const reason = (form.reason || '').trim();
    const invalid = error => this.setData({ error });
    if (kind === 'receipt' || kind === 'adjust') {
      const reference = (form.reference || '').trim();
      const quantity = Number(form.quantity);
      if (!reference) return invalid('请填写单据编号。');
      if (!/^-?\d+$/.test(form.quantity) || !quantity || Math.abs(quantity) > 1000000 || (kind === 'receipt' && quantity < 0)) {
        return invalid('请核对数量，到货须为正整数，调整可填负整数。');
      }
      if (quantity + stock.available < 0) return invalid('调整后可用库存不能小于零。');
      if ((kind === 'adjust' || stock.received + quantity !== stock.quantity) && !reason) return invalid('请填写调整或到货差异原因。');
      return this.write('receipts/', { kind, reference, quantity, reason }, labels[kind], reference + ' · ' + quantity + ' 份');
    }
    if (!selected?.choices.includes(kind)) return;
    const prefix = 'givings/' + selected.id + '/';
    if (!task.selection && kind === 'undo') {
      return this.write(prefix + 'undo/', {}, labels[kind], selected.name + ' · 确认撤销已送出？');
    }
    if (!reason) return invalid('请填写原因或审批意见。');
    if ((kind === 'undo' || kind === 'return') && !form.checked) return invalid('请先确认实物已在店内。');
    if (kind === 'correct' && !target) return invalid('请搜索并选择实际收礼人。');
    if (this.data.tab === 'log') {
      const data = { action: kind, reason };
      if (kind === 'return') data.accepted = true;
      return this.write('exceptions/' + selected.id + '/', data, labels[kind], '流水 #' + selected.id + ' · ' + reason);
    }
    const data = { kind, reason };
    if (kind === 'undo') data.in_store = true;
    if (kind === 'correct') data.customer_id = target.id;
    return this.write(prefix + 'exceptions/', data, labels[kind],
      selected.name + (target ? ' → ' + target.name + ' #' + target.id : '') + ' · ' + reason);
  },
  async write(path, data, title, content) {
    if (this.data.busy || !this.data.task || this.demoSession) return;
    this.setData({ busy: true, error: '', message: '' });
    try {
      if (!(await wx.showModal({ title, content })).confirm) return;
      const result = await this.api(this.path + path, { data });
      this.setData({ editing: '', message: result?.state === 'pending' ? '已提交复核，原记录已锁定。' : title + '已完成。' });
      await this.load();
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
});
