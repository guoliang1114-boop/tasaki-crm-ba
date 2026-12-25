const sso = require('../../lib/sso');
const { openWorkspace, getToken, isDemo } = require('../../lib/crm');
const { recordId } = require('../../lib/presentation');
const { base, kinds, formats, statuses, tabs, recipient, material, chatCustomer, exclusionLabels } = require('../../lib/materials');

const categories = [...tabs(kinds).slice(1), { id: 'script', label: '话术' }];

Page({
  data: {
    picking: false, toolbar: false, customer: null, item: null, term: '', kind: 'product', format: '',
    categories, kinds: tabs(statuses), formats: tabs(formats), filtersOpen: false,
    rows: [], count: 0, page: 1, pages: 1,
    loading: true, starting: true, error: '', blocked: '',
    multi: false, selected: {}, selectedCount: 0, unlinkedCount: 0,
    review: false, planning: false, submitting: false, plan: null, broadcastError: '',
  },

  onLoad(query = {}) {
    if (sso.waitForPage(this, () => this.onLoad(query))) return;
    const toolbar = query.entry === 'toolbar';
    if (toolbar && sso.status().state === 'legacy' && !isDemo() && !getToken()) {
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
      this.setData({ picking: true, kind: '' });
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
  onShow() {
    if (!this.refreshOnReturn) return;
    this.refreshOnReturn = false;
    return this.load();
  },
  onUnload() { clearTimeout(this.timer); this.ticket = null; this.closed = true; },
  onPullDownRefresh() { this.start().finally(() => wx.stopPullDownRefresh()); },

  search(event) {
    this.ticket = null;
    clearTimeout(this.timer);
    this.setData({ term: event.detail.value, page: 1, loading: true, error: '' });
    this.timer = setTimeout(() => this.load(), 250);
  },
  reset() {
    this.setData({ term: '', kind: this.data.picking ? '' : 'product', format: '', page: 1 });
    return this.load();
  },
  toggleFilters() { this.setData({ filtersOpen: !this.data.filtersOpen }); },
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
    const { picking, page, term, kind, format, customer } = this.data;
    const params = ['page=' + page, 'q=' + encodeURIComponent(term.trim())];
    if (picking) params.push('lookup=name_or_tail', 'status=' + kind);
    else params.push('kind=' + kind, 'material_format=' + format);
    this.setData({ loading: true, error: '' });
    try {
      if (kind === 'script') {
        const query = 'q=' + encodeURIComponent(term.trim()) + (customer ? '&customer_id=' + customer.id : '');
        const { scripts } = this.demoSession ? { scripts: [] } : await this.api('ba/mini/scripts/?' + query);
        if (ticket === this.ticket) this.setData({ rows: scripts, count: scripts.length, pages: 1, page: 1 });
        return;
      }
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
  copyScript(event) {
    const { kind, rows, loading, blocked } = this.data;
    const script = rows[event.currentTarget.dataset.index];
    if (kind !== 'script' || loading || blocked || this.demoSession || !script?.text) return;
    wx.setClipboardData({
      data: script.text,
      success: () => wx.showToast({ title: '已复制，请到企微粘贴发送', icon: 'none' }),
      fail: () => wx.showToast({ title: '复制失败，请重试', icon: 'none' }),
    });
  },
  coverError(event) {
    const index = event.currentTarget.dataset.index;
    const row = this.data.rows[index];
    if (row?.id === event.currentTarget.dataset.id) this.setData({ ['rows[' + index + '].image_url']: '' });
  },
  toggleMulti() {
    if (!this.data.picking || this.data.submitting) return;
    this.setData({ multi: !this.data.multi, selected: {}, selectedCount: 0, unlinkedCount: 0 });
    wx.disableAlertBeforeUnload?.();
  },
  toggleRecipient(event) {
    if (!this.data.multi || this.data.loading || this.data.review) return;
    const row = this.data.rows[event.currentTarget.dataset.index];
    if (!row) return;
    const selected = { ...this.data.selected };
    if (event.detail.value.length) selected[row.id] = row;
    else delete selected[row.id];
    const rows = Object.values(selected);
    this.setData({ selected, selectedCount: rows.length, unlinkedCount: rows.filter(item => !item.linked).length });
    if (rows.length) wx.enableAlertBeforeUnload?.({ message: '返回将清除已选客户。' });
    else wx.disableAlertBeforeUnload?.();
  },
  confirmSelection() {
    if (!this.data.multi || this.data.review) return;
    const rows = Object.values(this.data.selected);
    if (rows.length === 1) return this.selectCustomer(rows[0]);
    if (rows.length && this.data.unlinkedCount < rows.length) {
      this.setData({ review: true, plan: null, broadcastError: '' });
      return this.loadBroadcastPlan();
    }
  },
  async loadBroadcastPlan() {
    if (!this.data.review || this.data.planning || this.data.submitting) return;
    const ids = Object.values(this.data.selected).map(row => row.id);
    this.setData({ planning: true, broadcastError: '', plan: null });
    try {
      const plan = await this.api(base + this.pickingId + '/broadcasts/plan/', { data: { customer_ids: ids } });
      if (!this.closed) this.setData({ plan: {
        request_id: plan.request_id, customer_ids: ids,
        eligible: plan.eligible,
        skipped: plan.skipped.map(row => ({ ...row, reasonLabel: exclusionLabels[row.reason] || '不可发送' })),
      } });
    } catch (error) {
      if (!this.closed) this.setData({ broadcastError: error.message });
    } finally {
      if (!this.closed) this.setData({ planning: false });
    }
  },
  closeBroadcastReview() {
    if (!this.data.planning && !this.data.submitting) this.setData({ review: false, plan: null, broadcastError: '' });
  },
  async submitBroadcast() {
    const { plan, submitting } = this.data;
    if (!plan?.eligible.length || submitting) return;
    this.setData({ submitting: true, broadcastError: '' });
    try {
      const task = await this.api(base + this.pickingId + '/broadcasts/', { data: {
        customer_ids: plan.customer_ids, eligible_ids: plan.eligible.map(row => row.id), request_id: plan.request_id,
      } });
      if (this.closed) return;
      wx.disableAlertBeforeUnload?.();
      wx.redirectTo({
        url: '/pages/material-preview/index?id=' + this.pickingId + '&entry=broadcasts&batch=' + encodeURIComponent(task.batch),
        fail: () => this.setData({ broadcastError: '群发记录打开失败。请重试，或返回素材预览查看群发记录。' }),
      });
    } catch (error) {
      if (!this.closed) this.setData({
        ...(error.code === 'material_broadcast_changed' && { plan: null }),
        broadcastError: error.message,
      });
    } finally {
      if (!this.closed) this.setData({ submitting: false });
    }
  },
  selectCustomer(row) {
    if (this.navigating) return;
    this.navigating = true;
    wx.disableAlertBeforeUnload?.();
    this.getOpenerEventChannel().emit('selected', row);
    wx.navigateBack({ complete: () => { this.navigating = false; } });
  },
  choose(event) {
    const { picking, rows, toolbar, customer, loading, blocked } = this.data;
    const row = rows[event.currentTarget.dataset.index];
    if (loading || blocked || !row || this.navigating) return;
    if (picking) {
      if (!this.data.multi) this.selectCustomer(row);
      return;
    }
    this.navigating = true;
    const complete = () => { this.navigating = false; };
    if ((toolbar || this.customerId) && !customer) { complete(); return; }
    const suffix = (customer ? '&customer=' + customer.id : '') + (toolbar ? '&entry=toolbar' : '');
    wx.navigateTo({
      url: '/pages/material-preview/index?id=' + row.id + suffix,
      success: () => { this.refreshOnReturn = !toolbar && !customer; }, complete,
    });
  },
});
