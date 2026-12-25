const { base, card, lifecycle, givingStatus, givingTitle, givingSheet, canPick, reservable } = require('../../lib/gift-tasks');

Page({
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
    this.id = Number(query.id) || 0;
    if (query.focus === 'pick') this.setData({ tab: 'pick' });
  },
  async load(keepDraft = false) {
    if (!this.id) {
      wx.switchTab({ url: '/pages/gift-tasks/index' });
      return;
    }
    this.path = base + this.id + '/';
    const draft = keepDraft ? this.data.team : [];
    const selected = keepDraft ? this.data.selected : [];
    const selectedPage = keepDraft ? this.data.page : 1;
    this.setData({ givings: [] });
    const task = await this.api(this.path);
    const manager = task.unshared != null;
    const showTabs = !manager && task.selection !== 'named';
    const pick = canPick(task) && task.remaining > 0;
    const limit = reservable(task);
    this.setData({
      detail: card(task),
      manager,
      team: [],
      rows: [],
      showTabs,
      tab: showTabs ? this.data.tab : 'giving',
      selected: selected.slice(0, limit),
      pick, limit,
      unshared: task.unshared ?? 0,
      givings: task.givings.map((row) => ({
        ...row,
        initial: Array.from(row.customer_name || '')[0] || '客',
        label: givingStatus(row),
        recordTitle: givingTitle(row),
      })),
    });
    if (manager && task.state !== 'ended') {
      const { staff } = await this.api(this.path + 'allocations/');
      const team = staff.map((person) => {
        const previous = draft.find((entry) => entry.id === person.id);
        const changed = previous && previous.draft !== String(previous.quantity);
        return { ...person, used: person.chosen + person.delivered + (person.lost || 0), draft: changed ? previous.draft : String(person.quantity) };
      });
      const unshared = task.unshared - team.reduce((sum, person) => sum + Number(person.draft) - person.quantity, 0);
      this.setData({ team, unshared });
    } else if (pick) {
      await this.customers(selectedPage);
      if (selectedPage > 1 && !this.data.rows.length) await this.customers(1);
    }
  },
  refreshGivings() { return this.load(true); },
  selectTab(event) {
    const { tab } = event.currentTarget.dataset;
    if (this.data.busy || !this.data.showTabs || (tab !== 'pick' && tab !== 'giving')) return;
    this.setData({ tab });
  },
  async customers(page) {
    const result = await this.api(
      this.path + 'customers/?q=' + encodeURIComponent(this.data.q.trim()) + '&page=' + page,
    );
    this.setData({
      rows: result.customers.map((r) => ({
        ...r,
        preferencesLabel: (r.preferences || []).join(' · '),
        picked: this.data.selected.includes(r.id),
        last: r.last_purchase_at?.slice(0, 10) || '—',
      })),
      more: result.has_more,
      page,
    });
  },
  query(e) {
    this.setData({ q: e.detail.value });
  },
  search() {
    return this.run(() => this.customers(1));
  },
  turn(e) {
    return this.run(() => this.customers(Number(e.currentTarget.dataset.page)));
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
    const { id, delta } = e.currentTarget.dataset;
    const p = this.data.team.find((row) => row.id === Number(id));
    if (p) this.amount({ currentTarget: e.currentTarget, detail: { value: String(Number(p.draft) + Number(delta)) } });
  },
  amount(e) {
    const id = Number(e.currentTarget.dataset.id);
    const team = this.data.team.map((p) => (p.id === id && p.working ? { ...p, draft: e.detail.value } : p));
    this.setData({ team, unshared: this.data.detail.quantity - team.reduce((sum, p) => sum + Number(p.draft), 0) });
  },
  allocate() {
    return this.run(async () => {
      const allocations = [];
      let total = 0;
      for (const p of this.data.team) {
        const n = Number(p.draft);
        if (!/^\d+$/.test(p.draft) || n < p.used) throw new Error('请检查 ' + p.name + ' 的分配数量。');
        total += n;
        if (n !== p.quantity) allocations.push({ staff_id: p.id, quantity: n });
      }
      if (!allocations.length) return;
      if (total > this.data.detail.quantity) throw new Error('分配数量超过门店额度。');
      const ok = await wx.showModal({
        title: '保存分配',
        content: '调整 ' + allocations.length + ' 位 SA，合计分配 ' + total + ' 份，确认并通知？',
      });
      if (!ok.confirm) return;
      await this.api(this.path + 'allocations/', { method: 'PUT', data: { allocations } });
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
