const { openWorkspace } = require('../../lib/crm');
const { eventDate } = require('../../lib/presentation');

const { openNotice } = require('../../lib/notice-tabs');
Page({
  openNotice,
  async loadNotices() {
    if (this.demoSession) return;
    this.setData({ busy: true, noticeError: '', notices: [], unread: 0 });
    try {
      const result = await this.api('ba/mini/notices/?page=1');
      this.setData({ notices: result.notices.slice(0, 3), unread: result.unread });
    } catch (error) {
      this.setData({ noticeError: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },
  data: { loading: true, stats: null, user: null, tasks: [], taskCount: 0, recent: [], invitationSummary: null, error: '', date: '' },

  onShow() { if (openWorkspace(this)) this.load(); },
  onPullDownRefresh() { this.load().finally(() => wx.stopPullDownRefresh()); },

  async load() {
    this.setData({ loading: true, error: '', date: eventDate(new Date().toISOString()).slice(0, 10) });
    const notices = this.loadNotices();
    const [session, counts, activities, gifts] = await Promise.allSettled([
      this.api('ba/mini/auth/session/'),
      this.api('dashboard/?include=created_this_month'),
      this.api('campaigns/advisor-events/'),
      this.api('ba/mini/gifts/'),
    ]);
    const changes = { loading: false };
    changes.giftCount = gifts.status === 'fulfilled' && gifts.value.tasks
      ? gifts.value.tasks.filter(task => task.state === 'active').length : null;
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
    await notices;
  },
});
