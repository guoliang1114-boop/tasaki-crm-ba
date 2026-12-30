const { shortList } = require('../../lib/paging');
const { openWorkspace } = require('../../lib/crm');
const { base } = require('../../lib/gift-tasks');
const { eventDate, recordId } = require('../../lib/presentation');

const { labels, ledgerRows } = require('../../lib/gift-ledger');
const { deliverable, operators, corrections } = require('../../lib/gift-manager');
const pageSize = 4;

Page({
  ...shortList,
  data: { labels, corrections, busy: false, tab: '', rows: [], page: 1, editing: '', error: '', message: '' },
  onLoad(query) {
    const id = recordId(query.id);
    if (id) this.path = base + id + '/';
    if (query.tab === 'assign') {
      this.customerRoute = true;
      wx.switchTab({ url: '/pages/customers/index' });
      return;
    }
    this.setData({ tab: query.tab || '' });
    this.initialEdit = query.kind ? { kind: query.kind, id: recordId(query.case) } : null;
  },
  async onShow() {
    if (this.customerRoute || !openWorkspace(this) || this.demoSession || this.data.busy || this.data.editing) return;
    return this.load();
  },
  onPullDownRefresh() { return this.onShow().finally(() => wx.stopPullDownRefresh()); },
  async load() {
    if (!this.path) return this.setData({ error: '礼品任务编号无效。' });
    this.setData({ busy: true, error: '', options: null, task: null, rows: [], page: 1, more: false });
    try {
      const task = await this.api(this.path);
      if (task.unshared == null) throw new Error('仅店长可管理本店赠礼。');
      const managed = !!task.selection;
      const tabs = managed ? ['stock', 'movements', 'log'] : [];
      if (managed || task.state === 'active') tabs.push('sent');
      const tab = tabs.includes(this.data.tab) ? this.data.tab : tabs[0];
      const { givings, ...summary } = task;
      summary.available = deliverable(task);
      this.sent = givings.filter(r => r.delivered_at && !r.pending).map(r => ({
        id: r.id, name: r.customer_name, customer: r.customer_id, actor: r.actor_name?.trim(), date: eventDate(r.delivered_at),
        choices: managed ? ['undo', 'correct', 'wrong'] : ['undo'],
      }));
      this.setData({ task: summary, tabs, tab: tab || '' });
      await this.loadTab();
      if (this.initialEdit) {
        const { kind, id } = this.initialEdit;
        this.initialEdit = null;
        const index = id ? this.entries.findIndex(row => row.id === id) : -1;
        if (id && index < 0) {
          this.setData({ message: '记录已更新，请核对后再操作。' });
          return;
        }
        if (index >= 0) this.render(Math.floor(index / pageSize) + 1);
        this.setData({ busy: false });
        this.edit({ currentTarget: { dataset: { kind, id } } });
      }
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  async loadTab() {
    const { tab, task } = this.data;
    this.entries = [];
    this.setData({ rows: [], page: 1, more: false, stock: null });
    wx.setNavigationBarTitle?.({ title: labels[tab] || '门店管理' });
    const ledger = task.selection ? await this.api(this.path + 'stock/') : { actions: [], stores: [] };
    const movements = ['receipt', 'adjust'];
    const rows = ledgerRows(ledger.actions, task.state === 'active');
    const cases = rows.filter(row => row.kind === 'wrong');
    if (tab === 'sent') {
      const actors = operators(ledger.actions);
      this.entries = this.sent.map(row => ({ ...row, actor: actors.get(row.id)?.trim() || row.actor || '未记录' }));
      this.setData({ hasCases: cases.length > 0 });
    } else if (tab === 'log') {
      this.entries = cases;
    } else if (tab === 'movements') {
      this.entries = rows.filter(row => movements.includes(row.kind));
    } else if (tab === 'stock') {
      this.setData({ stock: ledger.stores[0] || null });
    }
    this.render(Math.min(this.returnPage || 1, Math.max(1, Math.ceil(this.entries.length / pageSize))));
    this.returnPage = null;
  },
  openOptions(e) {
    const row = this.data.rows.find(item => item.id === Number(e.currentTarget.dataset.id));
    this.setData({ options: row || null });
  },
  closeOptions() { this.setData({ options: null }); },
  render(page) {
    const entries = this.entries;
    this.setData({ page, rows: entries.slice(0, page * pageSize), more: page * pageSize < entries.length });
  },
  onReachBottom() { this.loadMore(); },
  loadMore() {
    const { busy, editing, options, more, page } = this.data;
    if (more && !busy && !editing && !options) this.render(page + 1);
  },
  cancelEdit() {
    if (this.data.busy) return;
    const options = this.data.tab === 'sent' ? this.data.selected : null;
    wx.disableAlertBeforeUnload?.();
    this.setData({ editing: '', options, selected: null, error: '' });
  },
  edit(e) {
    if (this.data.busy) return;
    const { kind, id } = e.currentTarget.dataset;
    const row = this.data.rows.find(r => r.id === Number(id));
    if (kind && !row?.choices?.includes(kind) && !(this.data.tab === 'stock' && this.data.stock &&
        (kind === 'adjust' || (kind === 'receipt' && this.data.task.state !== 'ended')))) return;
    if (kind) wx.enableAlertBeforeUnload?.({ message: '当前表单尚未提交，确定离开？' });
    else wx.disableAlertBeforeUnload?.();
    this.setData({ options: null, editing: kind || '', selected: row || null, error: '', message: '', matches: [], target: null, keyword: '' });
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
      return this.write(prefix + 'undo/', {}, labels[kind], selected.name + ' · 确认撤销误登记？');
    }
    if (!reason) return invalid('请填写处理原因。');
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
      wx.disableAlertBeforeUnload?.();
      this.returnPage = this.data.page;
      this.setData({ editing: '', message: result?.state === 'pending' ? '已提交总部审批。' : title + '已完成。' });
      await this.load();
    } catch (e) {
      this.setData({ error: e.code === 'insufficient_stock' ? '门店可用库存不足，请核对到货与库存。' : e.message });
    } finally { this.setData({ busy: false }); }
  },
});
