const { money } = require('../../lib/presentation');
const { openWorkspace, signOut } = require('../../lib/crm');

Page({
  data: { user: null, store: null, stats: null, error: '', loading: true, pending: false },

  onShow() { if (openWorkspace(this)) this.load(); },
  onPullDownRefresh() { this.load().finally(() => wx.stopPullDownRefresh()); },

  async load() {
    this.setData({ loading: true, error: '' });
    const current = this.api('ba/mini/auth/session/');
    const hasPerformance = user => !!user && user.features?.[user.role === 'manager' ? 'store' : 'personal'] !== false;
    const [session, counts, store, monthly] = await Promise.allSettled([
      current, this.api('dashboard/'), this.api('my-store/'),
      current.then(({ user }) => this.demoSession || !hasPerformance(user) ? null : this.api('ba/mini/performance/?period=month')),
    ]);
    const state = { loading: false, sales: monthly.status === 'fulfilled' && monthly.value?.sales
      ? money(monthly.value.sales.amount) : '' };
    state.performanceEnabled = session.status === 'fulfilled' && hasPerformance(session.value.user);
    if (session.status === 'fulfilled') state.user = session.value.user;
    if (counts.status === 'fulfilled') state.stats = counts.value;
    if (store.status === 'fulfilled') state.store = store.value.store;
    const failed = [session, counts, store].find((result) => result.status === 'rejected');
    if (failed) state.error = failed.reason.message;
    this.setData(state);
  },

  async logout() {
    if (this.data.pending) return;
    this.setData({ pending: true, error: '' });
    try {
      await signOut();
    } catch (error) {
      this.setData({ pending: false, error: error.message });
    }
  },
});
