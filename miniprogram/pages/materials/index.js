const { paging, resetPaging, appendRows, shortList } = require('../../lib/paging');
const sso = require('../../lib/sso');
const { openWorkspace, getToken, isDemo } = require('../../lib/crm');
const { recordId } = require('../../lib/presentation');
const { base, kinds, formats, tabs, recipient, material, chatCustomer, exclusionLabels } = require('../../lib/materials');

const { shareSelection } = require('../../lib/material-share');

const categories = [...tabs(kinds).slice(1), { id: 'script', label: '话术' }];

Page({
  ...paging,
  ...shortList,
  data: {
    picking: false, toolbar: false, customer: null, item: null, term: '', kind: 'product', format: '',
    categories, formats: tabs(formats), filtersOpen: false,
    rows: [], count: 0, page: 1, pages: 1,
    loading: true, starting: true, error: '', blocked: '',
    multi: false, selected: {}, selectedCount: 0, unlinkedCount: 0,
    review: false, planning: false, submitting: false, plan: null, broadcastError: '', shareUnknown: false,
  },

  onLoad(query = {}) {
    if (sso.waitForPage(this, () => this.onLoad(query))) return;
    const toolbar = query.entry === 'toolbar';
    if (toolbar && !isDemo() && !getToken()) {
      wx.redirectTo({ url: sso.loginPage + '?from=material-toolbar' });
      return;
    }
    if (!openWorkspace(this)) return;
    this.customerId = recordId(query.customer);
    this.pickingId = recordId(query.pick);
    this.directSend = Boolean(this.pickingId && query.entry === 'send');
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
    resetPaging(this);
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
  async onShow() {
    this.hidden = false;
    const id = this.refreshOnReturn;
    if (!id) return;
    this.refreshOnReturn = null;
    const ticket = this.ticket;
    try {
      const updated = await this.api(base + id + '/');
      if (ticket !== this.ticket || this.closed) return;
      const index = this.data.rows.findIndex(row => row.id === id);
      if (index >= 0) this.setData({ ['rows[' + index + '].sent']: updated.sent });
    } catch {
      if (ticket === this.ticket && !this.closed) return this.load();
    }
  },
  onHide() { this.hidden = true; },
  onUnload() { clearTimeout(this.timer); this.ticket = null; this.closed = true; },
  onPullDownRefresh() { this.start().finally(() => wx.stopPullDownRefresh()); },

  search(event) {
    resetPaging(this);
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
  reloadList() { return this.load(); },
  canLoadMore() { return !this.data.review && !this.data.starting; },
  nextBatch() { return this.readMaterials(this.data.page + 1); },
  async readMaterials(page) {
    const { picking, term, kind, format } = this.data;
    const params = ['page=' + page, 'q=' + encodeURIComponent(term.trim())];
    if (picking) params.push('lookup=name_or_tail');
    else params.push('kind=' + kind, 'material_format=' + format);
    const result = await this.api(base + (picking ? 'recipients/' : '') + '?' + params.join('&'));
    const incoming = picking ? result.results.map(recipient) : result.materials.map(material);
    return { rows: page === 1 ? incoming : appendRows(this.data.rows, incoming),
      count: result.count, pages: result.pages, page: result.page || page, more: page < result.pages };
  },
  async load() {
    clearTimeout(this.timer);
    resetPaging(this);
    const ticket = this.ticket = Symbol();
    const { term, kind, customer } = this.data;
    this.setData({ loading: true, error: '' });
    try {
      if (kind === 'script') {
        const query = 'q=' + encodeURIComponent(term.trim()) + (customer ? '&customer_id=' + customer.id : '');
        const { scripts } = this.demoSession ? { scripts: [] } : await this.api('ba/mini/scripts/?' + query);
        if (ticket === this.ticket) this.setData({ rows: scripts, count: scripts.length, pages: 1, page: 1 });
        return;
      }
      const result = await this.readMaterials(1);
      if (ticket === this.ticket) this.setData(result);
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
    if (!this.data.picking || this.data.review || this.data.submitting) return;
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
    if (rows.length > 500) return wx.showToast({ title: '一次最多选择 500 位客户', icon: 'none' });
    if (rows.length === 1) return this.selectCustomer(rows[0]);
    if (this.data.shareUnknown) return;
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
      const reviewed = [...plan.eligible, ...plan.skipped].map(row => row.id);
      if (reviewed.length !== ids.length || new Set(reviewed).size !== ids.length || !reviewed.every(id => ids.includes(id))) {
        throw new Error('客户名单不一致，请重新核对。');
      }
      if (!this.closed) this.setData({ plan: {
        selection_digest: plan.selection_digest || '', customer_ids: ids,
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
    if (!plan?.eligible.length || submitting || this.data.shareUnknown) return;
    this.setData({ submitting: true, broadcastError: '' });
    try {
      if (this.demoSession || isDemo()) throw new Error('体验模式无法发起企微群发。');
      const opened = await shareSelection(this.api, this.data.item, plan, this.ssoGeneration,
        () => !this.closed && !this.hidden && !isDemo() && this.data.plan === plan);
      if (!opened || this.closed) return;
      wx.disableAlertBeforeUnload?.();
      this.setData({ review: false, plan: null, selected: {}, selectedCount: 0, unlinkedCount: 0 });
      wx.showModal({ title: '已返回小程序', content: '请在企微群发记录中核实发送结果，避免重复发送。', showCancel: false });
    } catch (error) {
      if (!this.closed) this.setData({
        ...(error.code === 'material_broadcast_changed' && { plan: null }),
        shareUnknown: error.code === 'material_share_unknown',
        broadcastError: ({
          quiet_hours: '当前处于免打扰时段，请稍后再发送。',
          material_version_changed: '素材已更新，请返回素材库重新选择。',
        })[error.code] || error.message,
      });
    } finally {
      if (!this.closed) this.setData({ submitting: false });
    }
  },
  selectCustomer(row) {
    if (this.navigating) return;
    this.navigating = true;
    if (this.directSend) {
      wx.navigateTo({
        url: '/pages/material-preview/index?id=' + this.pickingId + '&customer=' + row.id + '&entry=picker',
        fail: () => wx.showToast({ title: '无法打开发送确认，请重试', icon: 'none' }),
        complete: () => { this.navigating = false; },
      });
      return;
    }
    wx.disableAlertBeforeUnload?.();
    this.getOpenerEventChannel().emit('selected', row);
    wx.navigateBack({ complete: () => { this.navigating = false; } });
  },
  sendMaterial(event) {
    if (this.data.toolbar || this.customerId) return this.choose(event);
    const { rows, loading, blocked } = this.data;
    const row = rows[event.currentTarget.dataset.index];
    if (loading || blocked || !row || this.navigating) return;
    this.navigating = true;
    wx.navigateTo({
      url: '/pages/materials/index?pick=' + row.id + '&entry=send',
      success: () => { this.refreshOnReturn = row.id; },
      fail: () => wx.showToast({ title: '无法打开客户列表，请重试', icon: 'none' }),
      complete: () => { this.navigating = false; },
    });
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
      success: () => { this.refreshOnReturn = !toolbar && !customer && row.id; }, complete,
    });
  },
});
