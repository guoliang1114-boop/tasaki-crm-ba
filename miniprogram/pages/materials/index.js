const { openWorkspace, getToken, isDemo } = require('../../lib/crm');
const { recordId } = require('../../lib/presentation');
const { base, kinds, formats, statuses, tabs, recipient, material, chatCustomer } = require('../../lib/materials');

Page({
  data: {
    picking: false, toolbar: false, customer: null, item: null, term: '', kind: '', format: '',
    kinds: tabs(kinds), formats: tabs(formats), rows: [], count: 0, page: 1, pages: 1,
    loading: true, starting: true, error: '', blocked: '',
  },

  onLoad(query = {}) {
    const toolbar = query.entry === 'toolbar';
    if (toolbar && !isDemo() && !getToken()) {
      wx.redirectTo({ url: '/pages/employee-login/index?from=material-toolbar' });
      return;
    }
    if (!openWorkspace(this)) return;
    this.customerId = recordId(query.customer);
    this.pickingId = recordId(query.pick);
    if ((query.customer && !this.customerId) || (query.pick && !this.pickingId) || (toolbar && this.pickingId)) {
      this.invalid = true;
      this.setData({ blocked: '入口已失效，请返回重试。' });
      return;
    }
    if (this.pickingId) {
      wx.setNavigationBarTitle({ title: '选择客户' });
      this.setData({ picking: true, kinds: tabs(statuses) });
    }
    this.setData({ toolbar });
    return this.start();
  },

  async start() {
    if (this.invalid) return;
    clearTimeout(this.timer);
    const ticket = this.ticket = Symbol();
    this.setData({ loading: true, starting: true, blocked: '', customer: null, rows: [] });
    try {
      let customer = null, item = null;
      if (this.data.toolbar) {
        if (this.demoSession) throw new Error('体验模式无法访问真实会话，请退出体验后重试。');
        customer = (await chatCustomer(this.api)).customer;
      } else if (this.customerId) customer = recipient(await this.api('customers/' + this.customerId + '/'));
      else if (this.pickingId) item = material(await this.api(base + this.pickingId + '/'));
      if (ticket !== this.ticket) return;
      this.setData({ customer, item, starting: false });
      await this.load();
    } catch (e) {
      if (ticket === this.ticket) this.setData({ loading: false, blocked: e.message });
    }
  },
  onUnload() { clearTimeout(this.timer); this.ticket = null; },
  onPullDownRefresh() { this.start().finally(() => wx.stopPullDownRefresh()); },

  search(event) {
    this.ticket = null;
    clearTimeout(this.timer);
    this.setData({ term: event.detail.value, page: 1, loading: true, error: '' });
    this.timer = setTimeout(() => this.load(), 250);
  },
  reset() {
    this.setData({ term: '', kind: '', format: '', page: 1 });
    return this.load();
  },
  filter(event) {
    const { field, id } = event.currentTarget.dataset;
    this.setData({ [field]: id, page: 1 });
    return this.load();
  },
  turn(event) {
    this.setData({ page: this.data.page + Number(event.currentTarget.dataset.delta) });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
    return this.load();
  },
  async load() {
    clearTimeout(this.timer);
    const ticket = this.ticket = Symbol();
    const { picking, page, term, kind, format } = this.data;
    const params = ['page=' + page, 'q=' + encodeURIComponent(term.trim())];
    if (picking) params.push('lookup=name_or_tail', 'status=' + kind);
    else params.push('kind=' + kind, 'material_format=' + format);
    this.setData({ loading: true, error: '' });
    try {
      const result = await this.api(base + (picking ? 'recipients/' : '') + '?' + params.join('&'));
      if (ticket !== this.ticket) return;
      const rows = picking ? result.results.map(recipient) : result.materials.map(material);
      this.setData({ rows, count: result.count, pages: result.pages, page: result.page || page });
    } catch (e) {
      if (ticket === this.ticket) this.setData({ error: e.message, rows: [] });
    } finally {
      if (ticket === this.ticket) this.setData({ loading: false });
    }
  },
  choose(event) {
    const { picking, rows, toolbar, customer, loading, blocked } = this.data;
    const row = rows[event.currentTarget.dataset.index];
    if (loading || blocked || !row || this.navigating) return;
    this.navigating = true;
    const complete = () => { this.navigating = false; };
    if (picking) {
      this.getOpenerEventChannel().emit('selected', row);
      wx.navigateBack({ complete });
      return;
    }
    if ((toolbar || this.customerId) && !customer) { complete(); return; }
    const suffix = (customer ? '&customer=' + customer.id : '') + (toolbar ? '&entry=toolbar' : '');
    wx.navigateTo({ url: '/pages/material-preview/index?id=' + row.id + suffix, complete });
  },
});
