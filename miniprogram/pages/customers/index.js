const { openWorkspace } = require('../../lib/crm');
const { customerRow } = require('../../lib/presentation');

const tabs = [
  { id: 'all', label: '全部' }, { id: 'member', label: '会员' },
  { id: 'prospect', label: '潜客' }, { id: 'fan', label: '关注' },
];

Page({
  data: { tabs, filter: 'all', term: '', page: 1, rows: [], count: 0, next: false, previous: false, loading: true, error: '' },

  onShow() { if (openWorkspace(this)) this.load(); },
  scanMember() {
    if (this.demoSession) return;
    wx.scanCode({ onlyFromCamera: true, scanType: ['qrCode'], success: async ({result}) => {
      try {
        const row = await this.api('customers/member-code/', { data: { token: result } });
        wx.navigateTo({ url: '/pages/customer/index?id=' + row.id });
      } catch (err) { wx.showToast({ title: err.message, icon: 'none' }); }
    }, fail: err => {
      if (!/cancel/i.test(err.errMsg)) wx.showToast({ title: '扫码失败，请检查相机权限后重试。', icon: 'none' });
    }});
  },
  onHide() { clearTimeout(this.searchTimer); },
  onUnload() { this.onHide(); this.requestId = null; },
  onPullDownRefresh() { this.load().finally(() => wx.stopPullDownRefresh()); },

  search(event) {
    this.setData({ term: event.detail.value, page: 1 });
    clearTimeout(this.searchTimer);
    this.searchTimer = setTimeout(() => this.load(), 250);
  },

  pickFilter(event) {
    clearTimeout(this.searchTimer);
    this.setData({ filter: event.currentTarget.dataset.id, page: 1 });
    this.load();
  },

  turnPage(event) {
    this.setData({ page: this.data.page + Number(event.currentTarget.dataset.delta) });
    this.load();
  },

  async load() {
    const id = Symbol();
    this.requestId = id;
    const { page, filter, term } = this.data;
    const params = [`page=${page}`, 'lookup=name_or_tail'];
    if (filter !== 'all') params.push(`status=${filter}`);
    if (term.trim()) params.push(`q=${encodeURIComponent(term.trim())}`);
    this.setData({ loading: true, error: '' });
    try {
      const result = await this.api(`customers/?${params.join('&')}`);
      if (this.requestId !== id) return;
      this.setData({ rows: result.results.map(customerRow), count: result.count, scope: result.scope, pages: result.pages, next: Boolean(result.next), previous: Boolean(result.previous) });
    } catch (error) {
      if (this.requestId === id) this.setData({ error: error.message, rows: [], count: 0, next: false, previous: false });
    } finally {
      if (this.requestId === id) this.setData({ loading: false });
    }
  },
});
