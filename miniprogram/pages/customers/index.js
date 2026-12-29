const { openWorkspace } = require('../../lib/crm');
const { customerRow } = require('../../lib/presentation');

const tabs = [
  { id: 'all', label: '全部' }, { id: 'member', label: '会员' },
  { id: 'prospect', label: '潜客' }, { id: 'fan', label: '关注' },
];

Page({
  data: { tabs, filter: 'all', term: '', page: 0, rows: [], count: 0, next: false,
    loading: true, loadingMore: false, error: '', moreError: '' },

  onShow() {
    const previousDemo = this.demoSession;
    if (!openWorkspace(this)) return;
    const returning = this.returningFromCustomer && previousDemo === this.demoSession;
    this.returningFromCustomer = false;
    // 原生页面栈返回时保留已加载列表与滚动位置；切换 Tab 后重新读取数据。
    if (returning && !this.searchPending && this.data.rows.length) return;
    return this.load();
  },
  markCustomerOpened() { this.returningFromCustomer = true; },
  scanMember() {
    if (this.demoSession) return;
    wx.scanCode({ onlyFromCamera: true, scanType: ['qrCode'], success: async ({result}) => {
      try {
        const row = await this.api('customers/member-code/', { data: { token: result } });
        this.markCustomerOpened();
        wx.navigateTo({ url: '/pages/customer/index?id=' + row.id, fail: () => { this.returningFromCustomer = false; } });
      } catch (err) { wx.showToast({ title: err.message, icon: 'none' }); }
    }, fail: err => {
      if (!/cancel/i.test(err.errMsg)) wx.showToast({ title: '扫码失败，请检查相机权限后重试。', icon: 'none' });
    }});
  },
  onHide() { clearTimeout(this.searchTimer); },
  onUnload() { this.onHide(); this.requestId = null; },
  onPullDownRefresh() { return this.load().finally(() => wx.stopPullDownRefresh()); },
  onReachBottom() {
    if (!this.data.moreError) return this.loadMore();
  },

  search(event) {
    clearTimeout(this.searchTimer);
    // 输入变化时立即使旧请求失效，防止旧搜索结果在防抖期间回填。
    this.requestId = null;
    this.searchPending = true;
    this.setData({ term: event.detail.value, page: 0, rows: [], count: 0, next: false,
      loading: true, loadingMore: false, error: '', moreError: '' });
    this.searchTimer = setTimeout(() => this.load(), 250);
  },

  pickFilter(event) {
    const filter = event.currentTarget.dataset.id;
    if (filter === this.data.filter) return;
    this.setData({ filter });
    wx.pageScrollTo?.({ scrollTop: 0, duration: 0 });
    return this.load();
  },

  async load() {
    clearTimeout(this.searchTimer);
    this.searchPending = false;
    this.setData({ page: 0, rows: [], count: 0, next: false,
      loading: true, loadingMore: false, error: '', moreError: '' });
    return this.fetchPage(1, false);
  },

  loadMore() {
    const { page, next, loading, loadingMore } = this.data;
    if (!next || loading || loadingMore || this.searchPending) return;
    this.setData({ loadingMore: true, moreError: '' });
    return this.fetchPage(page + 1, true);
  },

  async fetchPage(page, append) {
    const id = this.requestId = Symbol();
    const { filter, term } = this.data;
    const params = [`page=${page}`, 'lookup=name_or_tail'];
    if (filter !== 'all') params.push(`status=${filter}`);
    if (term.trim()) params.push(`q=${encodeURIComponent(term.trim())}`);
    try {
      const result = await this.api(`customers/?${params.join('&')}`);
      if (this.requestId !== id) return;
      const existing = append ? this.data.rows : [];
      const seen = new Set(existing.map(row => String(row.id)));
      const rows = [];
      for (const item of result.results) {
        const key = String(item.id);
        if (seen.has(key)) continue;
        seen.add(key);
        rows.push(customerRow(item));
      }
      const patch = { page, count: result.count, scope: result.scope, pages: result.pages, next: Boolean(result.next) };
      if (append) {
        // 只把新行传给渲染层，避免每次重新传输全部已加载记录。
        rows.forEach((row, index) => { patch[`rows[${existing.length + index}]`] = row; });
      } else patch.rows = rows;
      this.setData(patch);
    } catch (error) {
      if (this.requestId !== id) return;
      if (append && ![401, 403].includes(error.status)) {
        this.setData({ moreError: error.message || '加载失败' });
      } else {
        this.setData({ error: error.message || '加载失败', rows: [], count: 0, next: false, page: 0 });
      }
    } finally {
      if (this.requestId === id) this.setData({ loading: false, loadingMore: false });
    }
  },
});
