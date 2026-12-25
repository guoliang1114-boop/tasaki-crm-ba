const { sections, switchSection } = require('../../lib/section-tabs');
const { openWorkspace } = require('../../lib/crm');
const { recordId, money } = require('../../lib/presentation');
const periods = ['month', 'quarter', 'year'];

function periodFigures(figures) {
  return {
    amount: money(figures.sales?.amount),
    sales: { orders: figures.sales?.orders ?? 0 },
    created: { count: figures.created?.count ?? 0 },
    events: { attended: figures.events?.attended ?? 0, converted: figures.events?.converted ?? 0 },
    top_customers: (figures.top_customers || []).map(row => ({
      ...row, initial: Array.from(row.name || '')[0] || '客', total: money(row.amount),
    })),
  };
}

Page({
  switchSection,
  data: { sections, view: '', index: 0, page: 1, error: '', busy: false },
  onLoad(q) {
    const { view } = q;
    if (view === 'notices') return wx.redirectTo({ url: '/pages/notices/index?kind=' + encodeURIComponent(q.kind || '') });
    if (view !== 'performance') {
      const id = recordId(q.id);
      if (id) return wx.redirectTo({ url: '/pages/customer/index?id=' + id });
      return wx.switchTab({ url: '/pages/customers/index' });
    }
    const title = '经营情况';
    wx.setNavigationBarTitle({ title });
    this.setData({
      view,
      index: 0,
      title,
      tabs: ['本月', '本季', '本年'],
    });
  },
  onHide() { this.periodRequest = null; },
  onUnload() { this.periodRequest = null; },
  onShow() {
    if (!this.data.view || !openWorkspace(this) || this.demoSession) return;
    return this.load();
  },
  async onPullDownRefresh() {
    try {
      await this.load();
    } finally {
      wx.stopPullDownRefresh();
    }
  },
  pick(e) {
    if (!this.data.busy) return this.switchPeriod(Number(e.currentTarget.dataset.i));
  },
  async switchPeriod(index) {
    if (!periods[index] || !this.data.result || this.periodRequest?.index === index) return;
    // 点回当前周期也要作废在途请求，避免旧响应覆盖最后一次选择。
    if (index === this.data.index) {
      this.periodRequest = null;
      return;
    }
    const request = this.periodRequest = { index };
    try {
      const figures = await this.api('ba/mini/performance/?period=' + periods[index]);
      if (this.periodRequest !== request) return;
      const patch = { index };
      for (const [key, value] of Object.entries(periodFigures(figures))) {
        if (JSON.stringify(this.data.result[key]) !== JSON.stringify(value)) patch['result.' + key] = value;
      }
      this.setData(patch);
    } catch (error) {
      if (this.periodRequest === request) wx.showToast({ title: '业绩更新失败，请重试', icon: 'none' });
    } finally {
      if (this.periodRequest === request) this.periodRequest = null;
    }
  },
  retry() {
    return this.load();
  },
  async load() {
    if (!this.data.view || this.demoSession || !this.api || this.data.busy) return;
    this.periodRequest = null;
    this.setData({ busy: true, error: '' });
    try {
      const [session, figures] = await Promise.all([
        this.session || this.api('ba/mini/auth/session/'),
        this.api('ba/mini/performance/?period=' + periods[this.data.index]),
      ]);
      this.session = session;
      const manager = session.user?.role === 'manager';
      const title = manager ? '门店业绩' : '我的业绩';
      wx.setNavigationBarTitle({ title });
      const result = { ...periodFigures(figures), portrait: figures.portrait, scope: manager ? '本店客户' : '名下客户' };
      this.setData({ title, result });
    } catch (error) {
      this.setData({ error: error.message, result: null });
    } finally {
      this.setData({ busy: false });
    }
  },
});
