const { board, statuses } = require('../../lib/tasks');
const { openWorkspace } = require('../../lib/crm');
const { eventDate } = require('../../lib/presentation');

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
    this.setData({ noticeError: '' });
    try {
      const result = await this.api('ba/mini/notices/?page=1');
      this.setData({ unread: result.unread });
    } catch (error) {
      this.setData({ noticeError: error.message });
    }
  },
  data: { loading: true, stats: null, user: null, invitationSummary: null, error: '', date: '' },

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
      this.api('campaigns/advisor-events/?roster=summary'),
    ]);
    const changes = { loading: false };
    if (counts.status === 'fulfilled') changes.stats = counts.value;
    if (activities.status === 'fulfilled' && !Array.isArray(activities.value)) {
      changes.invitationSummary = activities.value;
    } else if (activities.status === 'fulfilled') {
      // Demo and older CRM versions return event details.
      const active = activities.value.filter(({ status }) => status === 'open');
      const invited = active.reduce((count, event) => count + (event.guest_count ?? event.guests.length), 0);
      const waiting = active.reduce((count, event) => count + (event.counts?.invited ?? event.guests.filter(guest => guest.status === 'invited').length), 0);
      changes.invitationSummary = { responded: invited - waiting, total: invited };
    }
    const failed = [session, counts, activities].find((result) => result.status === 'rejected');
    if (failed) changes.error = failed.reason.message;
    this.setData(changes);
    await Promise.all([notices, tasksReady]);
  },
});
