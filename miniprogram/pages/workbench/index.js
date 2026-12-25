const { openCustomerConversation } = require('../../lib/wecom');
const { board, taskRow } = require('../../lib/tasks');
const { openWorkspace } = require('../../lib/crm');
const { eventDate } = require('../../lib/presentation');
const { openEventTab } = require('../../lib/event-navigation');

Page({
  openCustomerConversation,
  openInvitationProgress(event) {
    openEventTab(event.currentTarget.dataset.id);
  },
  async loadBoard() {
    if (this.demoSession) return;
    const request = this.boardRequest = Symbol();
    this.setData({ boardError: '', summary: null, todayTasks: [], remainingTodayTasks: 0 });
    try {
      const { summary, results, date } = await board(this.api, { scope: 'day', page_size: 3, unfinished: 1 });
      const manager = this.data.user?.role !== 'advisor';
      const todayTasks = results.filter(task => task.status !== 'completed').map(task => {
        const row = taskRow(task, manager, {});
        const when = row.date.slice(11);
        const focused = '/pages/tasks/index?task_key=' + encodeURIComponent(row.key)
          + (date ? '&date=' + encodeURIComponent(date) : '');
        const url = row.outcomeId ? '/pages/service-tasks/index?mode=due&appointment=' + row.outcomeId
          : row.canConfirm || row.canReview ? focused : row.url || focused;
        return {
          key: row.key, action: row.action, state: row.state, status: row.status,
          canChat: row.canChat, customerId: row.target.customer_id, customerName: row.title,
          meta: [row.title, row.detail, when && when + ' 截止'].filter(Boolean).join(' · '), url,
        };
      });
      const remainingTodayTasks = Math.max(0, summary.total - summary.completed - todayTasks.length);
      if (request === this.boardRequest) this.setData({ summary, todayTasks, remainingTodayTasks });
    } catch (e) {
      if (request === this.boardRequest) this.setData({ boardError: e.message });
    }
  },
  async loadNotices() {
    if (this.demoSession) return;
    this.setData({ noticeError: '' });
    try {
      const result = await this.api('ba/mini/notices/?page=1');
      this.setData({ unread: result.unread });
    } catch (error) {
      this.setData({ noticeError: error.message });
    }
  },
  data: { loading: true, stats: null, user: null, recent: [], invitationSummary: null, error: '', date: '' },

  onShow() { if (openWorkspace(this)) return this.load(); },
  onPullDownRefresh() { this.load().finally(() => wx.stopPullDownRefresh()); },

  async load() {
    this.setData({ loading: true, error: '', date: eventDate(new Date().toISOString()).slice(0, 10) });
    const notices = this.loadNotices();
    const staffSession = this.api('ba/mini/auth/session/');
    const tasksReady = staffSession.then(({ user }) => this.setData({ user }), () => {})
      .then(() => this.loadBoard());
    const [session, counts, activities] = await Promise.allSettled([
      staffSession,
      this.api('dashboard/?include=created_this_month'),
      this.api('campaigns/advisor-events/'),
    ]);
    const changes = { loading: false };
    if (counts.status === 'fulfilled') changes.stats = counts.value;
    if (activities.status === 'fulfilled') {
      const active = activities.value.filter(({ status }) => status === 'open');
      const invited = active.reduce((count, event) => count + event.guests.length, 0);
      const waiting = active.reduce((count, event) => count + event.guests.filter(guest => guest.status === 'invited').length, 0);
      changes.invitationSummary = { responded: invited - waiting, total: invited };
      changes.recent = active.slice(0, 3).map((event) => {
        const count = event.guests.length;
        const responded = event.guests.filter(({ status }) => status !== 'invited').length;
        return {
          id: event.id, title: event.name, date: eventDate(event.starts_at), responded, count,
          percent: count ? Math.round(responded * 100 / count) : 0,
        };
      });
    }
    const failed = [session, counts, activities].find((result) => result.status === 'rejected');
    if (failed) changes.error = failed.reason.message;
    this.setData(changes);
    await Promise.all([notices, tasksReady]);
  },
});
