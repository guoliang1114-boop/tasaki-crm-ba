const { board, statuses } = require('../../lib/tasks');
const { openWorkspace } = require('../../lib/crm');
const { eventDate, money } = require('../../lib/presentation');

function monthlyStats({ sales, created }) {
  const rawAmount = sales?.amount;
  const amount = typeof rawAmount === 'string' && rawAmount.trim() ? Number(rawAmount) : rawAmount;
  if (!Number.isFinite(amount)
      || !Number.isInteger(sales.orders) || !Number.isInteger(created?.count)) {
    throw new Error('本月业绩数据不完整');
  }
  const fullAmount = money(amount);
  const divisor = Math.abs(amount) >= 1e9 ? 1e8 : 1e4;
  const display = fullAmount.length <= 9 || Math.abs(amount) < 1e4 ? fullAmount
    : '¥' + Number((amount / divisor).toFixed(2)) + (divisor === 1e8 ? '亿' : '万');
  return { amount: display, fullAmount, orders: sales.orders, created: created.count };
}

Page({
  async loadBoard() {
    if (this.demoSession) return;
    const request = this.boardRequest = Symbol();
    this.setData({ boardError: '', summary: null, todayTasks: [], hasTodayTasks: false, remainingTodayTasks: 0 });
    try {
      const { summary, results, date } = await board(this.api, { scope: 'day', page_size: 3, unfinished: 1 });
      const todayTasks = results.filter(task => task.status !== 'completed').map(task => {
        const when = eventDate(task.due_at).slice(11);
        return {
          key: task.key, action: task.action, state: statuses[task.status], status: task.status,
          meta: [task.title, when].filter(Boolean).join(' · '),
          url: '/pages/tasks/index?task_key=' + encodeURIComponent(task.key)
            + (date ? '&date=' + encodeURIComponent(date) : ''),
        };
      });
      const remainingTodayTasks = Math.max(0, summary.total - summary.completed - todayTasks.length);
      if (request === this.boardRequest) this.setData({ summary, todayTasks, hasTodayTasks: todayTasks.length > 0, remainingTodayTasks });
    } catch (e) {
      if (request === this.boardRequest) this.setData({ boardError: e.message });
    }
  },
  async loadNotices() {
    if (this.demoSession) return;
    const request = this.noticeRequest = Symbol();
    this.setData({ noticeError: '' });
    try {
      const result = await this.api('ba/mini/notices/?page=1');
      if (request === this.noticeRequest) this.setData({ unread: result.unread });
    } catch (error) {
      if (request === this.noticeRequest) this.setData({ noticeError: error.message });
    }
  },
  data: { loading: true, stats: null, amountHidden: false, user: null, error: '', date: '' },

  openPerformance() {
    if (this.demoSession || !this.data.user) return;
    wx.navigateTo({ url: '/pages/member-tools/index?view=performance' });
  },
  toggleAmount() {
    this.setData({ amountHidden: !this.data.amountHidden });
  },

  onShow() { if (openWorkspace(this)) return this.load(); },
  onPullDownRefresh() { return this.load().finally(() => wx.stopPullDownRefresh()); },

  async load() {
    const request = this.loadRequest = Symbol();
    this.boardRequest = this.noticeRequest = null;
    this.setData({
      loading: true, error: '', stats: null, user: null, unread: 0, summary: null, boardError: '',
      date: eventDate(new Date().toISOString()).slice(0, 10),
    });
    const notices = this.loadNotices();
    const staffSession = this.api('ba/mini/auth/session/');
    const tasksReady = staffSession.then(({ user }) => {
      if (request === this.loadRequest) this.setData({ user });
    }, () => {}).then(() => request === this.loadRequest && this.loadBoard());
    try {
      const [, stats] = await Promise.all([
        staffSession,
        this.demoSession ? null : this.api('ba/mini/performance/?period=month').then(monthlyStats),
      ]);
      if (request === this.loadRequest) this.setData({ loading: false, stats });
    } catch (error) {
      if (request === this.loadRequest) this.setData({ loading: false, error: error.message || '本月业绩加载失败' });
    }
    await Promise.all([notices, tasksReady]);
  },
});
