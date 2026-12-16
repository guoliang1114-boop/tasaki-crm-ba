const { openWorkspace } = require('../../lib/crm');
const base = 'ba/mini/gifts/';
const labels = {
  active: '进行中',
  scheduled: '未开始',
  ended: '已结束',
  chosen: '待送出',
  observing: '已送出 · 观察中',
  converted: '已转化',
  not_converted: '未转化',
};
function card(row) {
  return {
    ...row,
    label: labels[row.state],
    percent: row.quantity ? Math.round((100 * row.delivered) / row.quantity) : 0,
  };
}

Page({
  data: {
    selected: [],
    tasks: [],
    notices: [],
    detail: null,
    busy: false,
    error: '',
    message: '',
    q: '',
    rows: [],
    page: 1,
  },
  onLoad(query) {
    this.id = Number(query.id) || 0;
  },
  onShow() {
    if (openWorkspace(this)) return this.run(() => this.load());
  },
  onPullDownRefresh() {
    this.run(() => this.load()).finally(() => wx.stopPullDownRefresh());
  },
  async run(action) {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '', message: '' });
    try {
      await action();
    } catch (error) {
      this.setData({ error: error.message || '操作失败，请刷新后重试。' });
    } finally {
      this.setData({ busy: false });
    }
  },
  async load() {
    if (!this.id) {
      const { tasks, conversion } = await this.api(base);
      this.setData({ tasks: tasks.map(card), conversion });
      const { notices } = await this.api('ba/mini/notices/?kind=gift');
      const unread = notices.filter((row) => !row.read && tasks.some((t) => t.id === row.gift_task_id)).slice(0, 5);
      this.setData({ notices: unread });
      if (unread.length) await this.api('ba/mini/notices/read/', { data: { ids: unread.map((row) => row.id) } });
      return;
    }
    this.path = base + this.id + '/';
    const task = await this.api(this.path);
    const manager = task.unshared != null;
    this.setData({
      detail: card(task),
      manager,
      team: [],
      rows: [],
      selected: [],
      unshared: task.unshared ?? 0,
      givings: task.givings.map((row) => ({ ...row, label: labels[row.state] })),
    });
    if (manager && task.state !== 'ended') {
      const { staff } = await this.api(this.path + 'allocations/');
      this.setData({ team: staff.map((person) => ({ ...person, draft: String(person.quantity) })) });
    } else if (!manager && task.state === 'active' && task.remaining) await this.customers(1);
  },
  async customers(page) {
    const result = await this.api(
      this.path + 'customers/?q=' + encodeURIComponent(this.data.q.trim()) + '&page=' + page,
    );
    this.setData({
      rows: result.customers.map((r) => ({
        ...r,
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
    const { rows, selected, detail, busy } = this.data;
    if (busy || !rows.some((r) => r.id === id && !r.chosen)) return;
    const next = selected.includes(id) ? selected.filter((n) => n !== id) : [...selected, id];
    if (next.length > Math.min(detail.remaining, 100)) return;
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
        if (!/^\d+$/.test(p.draft) || n < p.chosen + p.delivered) throw new Error('请检查 ' + p.name + ' 的分配数量。');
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
  act(e) {
    return this.run(async () => {
      const { action, id } = e.currentTarget.dataset;
      const row = this.data.givings.find((item) => item.id === Number(id));
      if (!row || row.state !== 'chosen' || this.data.detail.state !== 'active') return;
      const title = { release: '取消选择', deliver: '登记送出' }[action];
      if (!title) return;
      const result = await wx.showModal({
        title,
        content:
          (row.name || row.customer_name) +
          ' · ' +
          this.data.detail.gift +
          (action === 'deliver' ? '，确认客户已收到礼品？' : '，确认' + title + '？'),
      });
      if (!result.confirm) return;
      const path = this.path + 'givings/';
      if (action === 'release') await this.api(path + row.id + '/', { method: 'DELETE' });
      else await this.api(path + row.id + '/delivered/', { data: {} });
      await this.load();
      this.setData({ message: title + '成功。' });
    });
  },
});
