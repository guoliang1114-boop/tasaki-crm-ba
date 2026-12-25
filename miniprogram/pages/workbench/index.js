const { board } = require('../../lib/tasks');
const { openWorkspace } = require('../../lib/crm');
const { eventDate } = require('../../lib/presentation');

Page({
  async loadBoard() {
    if (this.demoSession) return;
    const request = this.boardRequest = Symbol();
    this.setData({ boardError: '', summary: null });
    try {
      const { summary } = await board(this.api, { scope: 'day', page_size: 1 });
      if (request === this.boardRequest) this.setData({ summary });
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
  data: { loading: true, stats: null, user: null, tasks: [], taskCount: 0, recent: [], invitationSummary: null, error: '', date: '' },

  onShow() { if (openWorkspace(this)) return this.load(); },
  onPullDownRefresh() { this.load().finally(() => wx.stopPullDownRefresh()); },

  async load() {
    this.setData({ loading: true, error: '', date: eventDate(new Date().toISOString()).slice(0, 10) });
    const notices = this.loadNotices();
    const tasksReady = this.loadBoard();
    const [session, counts, activities] = await Promise.allSettled([
      this.api('ba/mini/auth/session/'),
      this.api('dashboard/?include=created_this_month'),
      this.api('campaigns/advisor-events/'),
    ]);
    const changes = { loading: false };
    if (session.status === 'fulfilled') changes.user = session.value.user;
    if (counts.status === 'fulfilled') changes.stats = counts.value;
    if (activities.status === 'fulfilled') {
      const active = activities.value.filter(({ status }) => status === 'open');
      const tasks = active.flatMap((event) => event.guests.filter(({ status }) => status === 'invited').map((guest) => ({
        key: `${event.id}-${guest.id}`, customerId: guest.id, name: guest.name,
        initial: Array.from(guest.name)[0] || '客', eventId: event.id, title: event.name,
      })));
      changes.tasks = tasks.slice(0, 5);
      changes.taskCount = tasks.length;
      const invited = active.reduce((count, event) => count + event.guests.length, 0);
      changes.invitationSummary = { responded: invited - tasks.length, total: invited };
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
