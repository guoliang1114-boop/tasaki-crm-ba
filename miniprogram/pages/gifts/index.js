const { paging, resetPaging, appendRows } = require('../../lib/paging');
const { base, card, lifecycle, givingStatus, givingTitle, givingSheet, canPick, reservable } = require('../../lib/gift-tasks');
const { openWorkspace } = require('../../lib/crm');
const { deliverable } = require('../../lib/gift-manager');

function draftRemaining(unshared, team) {
  return unshared - team.reduce((sum, person) => sum + Number(person.draft) - person.quantity, 0);
}

Page({
  ...paging,
  ...lifecycle,
  ...givingSheet,
  data: {
    selected: [],
    detail: null,
    busy: false,
    error: '',
    message: '',
    q: '',
    rows: [],
    page: 1,
    tab: 'giving',
    showTabs: false,
    giftSheet: null,
    sheetSubmitting: false,
  },
  onLoad(query) {
    this.sharePage = query.focus === 'share';
    this.id = Number(query.id) || 0;
    if (query.focus === 'pick') this.setData({ tab: 'pick' });
  },
  onShow() {
    if (this.data.sharePage && this.data.team.some(row => row.draft !== String(row.quantity))) {
      if (openWorkspace(this)) return this.run(() => this.load(true));
      return;
    }
    return lifecycle.onShow.call(this);
  },
  onPullDownRefresh() {
    if (this.data.sharePage && this.data.team.some(row => row.draft !== String(row.quantity))) {
      wx.stopPullDownRefresh();
      return wx.showToast({ title: '请先保存分配', icon: 'none' });
    }
    return lifecycle.onPullDownRefresh.call(this);
  },
  async load(keepDraft = false) {
    if (!this.id) {
      wx.switchTab({ url: '/pages/gift-tasks/index' });
      return;
    }
    this.path = base + this.id + '/';
    const draft = keepDraft ? this.data.team : [];
    const selected = keepDraft ? this.data.selected : [];
    resetPaging(this);
    this.setData({ givings: [] });
    const task = await this.api(this.path);
    const manager = task.unshared != null;
    const direct = task.mode === 'staff';
    const showShare = manager && (direct || task.state !== 'ended');
    const canEditShare = showShare && !direct;
    if (manager) wx.setNavigationBarTitle?.({ title: this.sharePage ? (direct ? '分配明细' : '额度分配') : '门店管理' });
    const showPick = !manager && task.selection !== 'named';
    const tabs = ['giving'];
    if (showPick) tabs.unshift('pick');
    const pick = canPick(task) && task.remaining > 0;
    const limit = reservable(task);
    this.setData({
      detail: card(task),
      manager,
      team: draft,
      rows: [],
      showTabs: tabs.length > 1,
      showPick, showShare, canEditShare, tabs, sharePage: manager && this.sharePage, available: manager ? deliverable(task) : 0,
      tab: tabs.includes(this.data.tab) ? this.data.tab : 'giving',
      selected: selected.slice(0, limit),
      pick, limit,
      unshared: task.unshared ?? 0,
      givings: manager ? [] : task.givings.map((row) => ({
        ...row,
        initial: Array.from(row.customer_name || '')[0] || '客',
        label: givingStatus(row),
        recordTitle: givingTitle(row),
      })),
    });
    if (showShare && this.sharePage) {
      const { staff, unshared: balance, store_quota_used, quantity } = await this.api(this.path + 'allocations/');
      const team = staff.map((person) => {
        const previous = draft.find((entry) => entry.id === person.id);
        const changed = canEditShare && previous && previous.draft !== String(previous.quantity);
        return { ...person, used: person.chosen + person.delivered + (person.lost || 0), draft: changed ? previous.draft : String(person.quantity) };
      });
      this.shareBalance = balance ?? task.unshared;
      this.setData({
        team, unshared: draftRemaining(this.shareBalance, team),
        detail: { ...this.data.detail, quantity: quantity ?? task.quantity, store_quota_used: store_quota_used ?? task.store_quota_used },
      });
    } else if (pick) {
      await this.customers();
    }
  },
  refreshGivings() { return this.load(true); },
  selectTab(event) {
    const { tab } = event.currentTarget.dataset;
    if (this.data.busy || !this.data.tabs?.includes(tab) || tab === this.data.tab) return;
    this.setData({ tab });
  },
  canLoadMore() { return this.data.tab === 'pick' && this.data.pick && !this.data.giftSheet; },
  reloadList() { return this.search(); },
  nextBatch() { return this.readCustomers(this.data.page + 1); },
  async readCustomers(page) {
    const result = await this.api(
      this.path + 'customers/?q=' + encodeURIComponent(this.appliedQuery) + '&page=' + page,
    );
    const incoming = result.customers.map(r => ({
      ...r, preferencesLabel: (r.preferences || []).join(' · '),
      picked: this.data.selected.includes(r.id), last: r.last_purchase_at?.slice(0, 10) || '—',
    }));
    return { rows: page === 1 ? incoming : appendRows(this.data.rows, incoming), more: result.has_more, page };
  },
  async customers() {
    resetPaging(this);
    this.appliedQuery = this.data.q.trim();
    this.setData({ rows: [] });
    this.setData(await this.readCustomers(1));
  },
  query(e) {
    this.setData({ q: e.detail.value });
  },
  search() {
    return this.run(() => this.customers());
  },
  togglePick(e) {
    const id = Number(e.currentTarget.dataset.id);
    const { rows, selected, limit, busy } = this.data;
    if (busy || !rows.some((r) => r.id === id && !r.chosen)) return;
    const next = selected.includes(id) ? selected.filter((n) => n !== id) : [...selected, id];
    if (next.length > limit) return;
    this.setData({ selected: next, rows: rows.map((r) => ({ ...r, picked: next.includes(r.id) })) });
  },
  chooseMany() {
    return this.run(async () => {
      const ids = this.data.selected;
      if (!ids.length) return;
      const ok = await wx.showModal({
        title: '确认选择',
        content: '为 ' + ids.length + ' 位客户预留' + this.data.detail.gift + '，每人 1 份。',
      });
      if (!ok.confirm) return;
      await this.api(this.path + 'givings/', { data: { customer_ids: ids } });
      this.setData({ tab: 'giving' });
      await this.load();
      this.setData({ message: '已选定 ' + ids.length + ' 位客户，请在当面送出后登记。' });
    });
  },
  step(e) {
    if (!this.data.canEditShare || !this.data.sharePage) return;
    const { id, delta } = e.currentTarget.dataset;
    const p = this.data.team.find((row) => row.id === Number(id));
    if (p) this.amount({ currentTarget: e.currentTarget, detail: { value: String(Number(p.draft) + Number(delta)) } });
  },
  amount(e) {
    if (!this.data.canEditShare || !this.data.sharePage) return;
    const id = Number(e.currentTarget.dataset.id);
    const team = this.data.team.map((p) => (p.id === id && p.working ? { ...p, draft: e.detail.value } : p));
    if (team.some(row => row.draft !== String(row.quantity))) {
      wx.enableAlertBeforeUnload?.({ message: '额度分配尚未保存，确定离开？' });
    } else wx.disableAlertBeforeUnload?.();
    this.setData({ team, unshared: draftRemaining(this.shareBalance, team) });
  },
  allocate() {
    if (!this.data.canEditShare || !this.data.sharePage) return;
    return this.run(async () => {
      const allocations = [];
      let total = 0;
      for (const p of this.data.team) {
        const n = Number(p.draft);
        if (!/^\d+$/.test(p.draft) || n < p.used) throw new Error('请检查 ' + p.name + ' 的分配数量。');
        total += n;
        if (n !== p.quantity) allocations.push({ staff_id: p.id, quantity: n,
          ...(this.data.detail.store_quota_used != null && { expected_quantity: p.quantity }) });
      }
      if (!allocations.length) return;
      if (this.data.unshared < 0) throw new Error('分配数量超过门店额度。');
      const ok = await wx.showModal({
        title: '保存分配',
        content: '调整 ' + allocations.length + ' 位 SA，合计分配 ' + total + ' 份，确认并通知？',
      });
      if (!ok.confirm) return;
      try {
        await this.api(this.path + 'allocations/', { method: 'PUT', data: { allocations } });
      } catch (error) {
        if (['below_used', 'over_allocated', 'allocation_changed'].includes(error.code)) {
          await this.load(true);
          throw new Error('额度已变化，已刷新余额并保留草稿，请核对分配数量。');
        }
        throw error;
      }
      wx.disableAlertBeforeUnload?.();
      await this.load();
      this.setData({ message: '已保存分配。' });
    });
  },
  openGiving(event) {
    const id = Number(event.currentTarget.dataset.id);
    const row = this.data.givings.find((item) => item.id === id);
    if (row) this.showGiving(this.data.detail, row.customer_name, row.customer_id, row);
  },
});
