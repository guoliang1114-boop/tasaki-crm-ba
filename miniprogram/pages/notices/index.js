const { paging, resetPaging, appendRows } = require('../../lib/paging');
const { openWorkspace } = require('../../lib/crm');
const { eventDate } = require('../../lib/presentation');
const { kinds, labels, openNotice, noticeLabel, noticeAction } = require('../../lib/notice-tabs');

function noticeTime(value) {
  const date = eventDate(value);
  if (date === '—') return date;
  const now = Date.now();
  if (date.slice(0, 10) === eventDate(new Date(now).toISOString()).slice(0, 10)) return date.slice(11);
  if (date.slice(0, 10) === eventDate(new Date(now - 86400000).toISOString()).slice(0, 10)) return '昨天';
  return date.slice(0, 4) === eventDate(new Date(now).toISOString()).slice(0, 4) ? date.slice(5, 10) : date.slice(0, 10);
}

Page({
  ...paging,
  openNotice,
  data: { view: 'notices', tabs: labels, index: 0, page: 1, top: 0, busy: false, error: '' },

  onLoad(query) {
    const capsule = wx.getMenuButtonBoundingClientRect?.();
    this.setData({ index: Math.max(0, kinds.indexOf(query.kind)), top: capsule?.bottom ? capsule.bottom + 4 : 0 });
  },

  onShow() {
    if (!openWorkspace(this) || this.demoSession) return;
    if (this.returningFromNotice) {
      this.returningFromNotice = false;
      return;
    }
    return this.load();
  },

  back() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/workbench/index' }) });
  },

  onPullDownRefresh() {
    return this.load().finally(() => wx.stopPullDownRefresh());
  },

  pick(event) {
    if (this.data.busy || this.openingNotice) return;
    const index = Number(event.currentTarget.dataset.i);
    if (index === this.data.index) return;
    this.setData({ index, page: 1 });
    return this.load();
  },

  reloadList() { return this.load(); },
  canLoadMore() { return !this.openingNotice; },
  nextBatch() { return this.readNotices(this.data.page + 1); },
  async readNotices(page) {
    const { index } = this.data;
    const result = await this.api('ba/mini/notices/?page=' + page + (index ? '&kind=' + kinds[index] : ''));
    const incoming = result.notices.map(row => ({
      ...row, category: noticeLabel(row), date: noticeTime(row.created_at), action: noticeAction(row),
    }));
    result.notices = page === 1 ? incoming : appendRows(this.data.result.notices, incoming);
    return { result, page: result.page || page, more: result.has_more };
  },

  retry() { return this.load(); },
  readAll() { return this.load(true); },

  async load(readAll = false) {
    if (!this.api || this.demoSession || this.data.busy || this.openingNotice) return;
    resetPaging(this);
    this.setData({ busy: true, error: '' });
    try {
      if (readAll) {
        const { unread } = await this.api('ba/mini/notices/read/', { data: {} });
        const result = this.data.result;
        if (result) this.setData({ result: { ...result, unread, notices: result.notices.map(row => ({ ...row, read: true })) } });
      }
      this.setData(await this.readNotices(1));
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },
});
