const { paging, resetPaging, appendRows } = require('../../lib/paging');
const { openWorkspace, getToken, isDemo } = require('../../lib/crm');
const sso = require('../../lib/sso');
const { recordId } = require('../../lib/presentation');
const { canOpenChat, openChat } = require('../../lib/wecom');
const { base, recipient, material, chatCustomer, sendCard, broadcast } = require('../../lib/materials');

const batchId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function copy(value) {
  return new Promise((resolve, reject) => wx.setClipboardData({
    data: value, success: resolve,
    fail: () => reject(new Error('复制失败，尚未打开企微。请重试。')),
  }));
}

Page({
  ...paging,
  data: {
    loading: true, error: '', item: null, customer: null, toolbar: false, fixed: false,
    index: 0, confirm: false, busy: false, warning: '', state: '',
    history: false, tasks: [], task: null, recordPage: 1, recordsBusy: false, recordsError: '',
  },

  onLoad(query) {
    if (!openWorkspace(this, () => this.onLoad(query))) return;
    this.session = getToken();
    this.id = recordId(query.id);
    this.customerId = recordId(query.customer);
    this.confirmOnLoad = query.entry === 'picker' && Boolean(this.customerId);
    this.setData({ toolbar: query.entry === 'toolbar', fixed: !!this.customerId && !this.confirmOnLoad });
    if (!this.id || ((query.customer || this.data.toolbar) && !this.customerId)) {
      this.setData({ loading: false, error: '入口已失效，请返回素材库。' });
      return;
    }
    if (query.entry === 'broadcasts' && !query.customer) {
      this.batch = batchId.test(query.batch || '') ? query.batch : null;
      this.setData({ history: true, loading: false });
      wx.setNavigationBarTitle({ title: '群发记录' });
      return this.loadBroadcastRecords();
    }
    return this.load();
  },
  onShow() {
    if (this.data.history && this.wasHidden) {
      this.wasHidden = false;
      return this.loadBroadcastRecords(true);
    }
  },
  onHide() { this.wasHidden = true; },
  onUnload() { this.closed = true; },
  active() {
    const info = sso.status();
    const current = info.state === 'active' ? this.ssoGeneration === info.generation : this.session === getToken();
    return !this.closed && isDemo() === !!this.demoSession && current;
  },
  openBroadcastHistory() {
    wx.navigateTo({ url: '/pages/material-preview/index?id=' + this.id + '&entry=broadcasts' });
  },
  showBroadcast(event) {
    const batch = event.currentTarget.dataset.batch;
    if (this.data.recordsBusy || !batchId.test(batch)) return;
    this.batch = batch;
    this.setData({ task: null, viewingBatch: true });
    return this.loadBroadcastRecords();
  },
  listBroadcasts() {
    if (this.data.recordsBusy) return;
    const { tasks, task, recordPage, recordPages } = this.data;
    this.batch = null;
    this.setData({ task: null, viewingBatch: false, recordsError: '', more: recordPage < recordPages,
      tasks: tasks.map(row => row.batch === task?.batch ? { ...task, recipients: [] } : row) });
    if (!tasks.length) return this.loadBroadcastRecords();
  },
  canLoadMore() { return this.data.history && !this.batch && !this.data.recordsBusy && this.active(); },
  reloadList() { return this.loadBroadcastRecords(); },
  async nextBatch() {
    const page = this.data.recordPage + 1;
    const result = await this.api(base + this.id + '/broadcasts/?page=' + page);
    if (!this.active()) return {};
    return { tasks: appendRows(this.data.tasks, result.rows.map(broadcast), 'batch'),
      recordPage: result.page, recordPages: result.pages, more: result.page < result.pages };
  },
  refreshBroadcast() { return this.loadBroadcastRecords(true); },
  async loadBroadcastRecords(refresh = false) {
    if (this.data.recordsBusy || !this.active()) return;
    resetPaging(this);
    this.setData({ recordsBusy: true, recordsError: '' });
    try {
      const path = base + this.id + '/broadcasts/';
      const result = await this.api(path + (this.batch ? this.batch + '/' + (refresh ? '?refresh=1' : '') : '?page=1'));
      if (!this.active()) return;
      const next = this.batch ? { task: broadcast(result) }
        : { tasks: result.rows.map(broadcast), recordPage: result.page, recordPages: result.pages, more: result.page < result.pages };
      this.setData({ ...next, item: material(result.material), recordsError: result.sync_error ? '暂时无法更新企微发送结果，请重试。' : '' });
    } catch (error) {
      if (this.active()) this.setData({ recordsError: error.message });
    } finally {
      if (this.active()) this.setData({ recordsBusy: false });
    }
  },
  async load() {
    if (!this.id || (this.data.toolbar && !this.customerId) || !this.active()) return;
    this.setData({ loading: true, error: '' });
    try {
      const item = material(await this.api(base + this.id + '/'));
      let customer = null;
      if (this.data.toolbar) {
        if (this.demoSession) throw new Error('体验模式无法访问真实会话。');
        const match = await chatCustomer(this.api);
        if (match.customer.id !== this.customerId) throw new Error('会话已切换，请重新打开素材库。');
        this.external = match.external;
        customer = match.customer;
      } else if (this.customerId) customer = recipient(await this.api('customers/' + this.customerId + '/'));
      this.setData({ item, customer, confirm: this.confirmOnLoad && Boolean(item.link) });
      this.confirmOnLoad = false;
    } catch (e) {
      this.setData({ error: e.message });
    } finally {
      this.setData({ loading: false });
    }
  },
  turn(event) {
    const index = this.data.index + Number(event.currentTarget.dataset.delta);
    if (index >= 0 && index < this.data.item.pages.length) this.setData({ index });
  },
  choose() {
    if (this.data.fixed || this.data.busy || this.data.state) return;
    wx.navigateTo({
      url: '/pages/materials/index?pick=' + this.id,
      events: { selected: customer => this.setData({ customer, confirm: true, warning: '' }) },
    });
  },
  proceed() {
    if (!this.data.customer) return this.choose();
    this.setData({ confirm: true });
  },
  cancel() { this.setData({ confirm: false }); },

  async send() {
    const { item, customer, toolbar, busy, confirm, state } = this.data;
    if (busy || state || !confirm || !item?.link || !customer || !this.active()) return;
    this.setData({ busy: true, confirm: false, warning: '' });
    try {
      const fresh = material(await this.api(base + this.id + '/'));
      if (fresh.version !== item.version || fresh.link !== item.link) {
        this.setData({ item: fresh, index: 0, warning: '素材已更新，请重新预览后再发送。' });
        return;
      }
      if (!fresh.request_id) throw new Error('素材版本不匹配，请联系管理员更新 CRM。');
      this.requestId = fresh.request_id;
      if (!this.active()) return;
      if (toolbar) {
        const match = await chatCustomer(this.api);
        if (match.external !== this.external || match.customer.id !== customer.id || !this.active()) {
          throw new Error('会话已切换，请重新打开素材库。');
        }
        await sendCard(fresh, this.external);
      } else if (!this.demoSession) {
        if (!canOpenChat()) throw new Error('请从企业微信工作台打开小程序。');
        await copy(fresh.title + '\n' + fresh.link);
        if (!this.active() || !await openChat(customer.id, customer.name)) return;
      }
      if (!this.active()) return;
      wx.enableAlertBeforeUnload?.({ message: '本次发送记录尚未保存。' });
      wx.setNavigationBarTitle({ title: '发送记录' });
      wx.pageScrollTo({ scrollTop: 0, duration: 0 });
      this.setData({ state: toolbar ? 'saving' : 'pending' });
      if (toolbar) await this.record();
    } catch (e) {
      if (e.code === 'material_inactive') this.setData({ error: e.message });
      else this.setData({ warning: e.message });
    } finally {
      this.setData({ busy: false });
    }
  },

  notSent() {
    if (this.data.state !== 'pending') return;
    wx.disableAlertBeforeUnload?.();
    wx.setNavigationBarTitle({ title: '素材预览' });
    this.setData({ state: '' });
  },
  save() {
    if (this.data.busy || !['pending', 'failed'].includes(this.data.state)) return;
    return this.record();
  },
  async record() {
    if (!this.active() || !this.requestId) return;
    this.setData({ state: 'saving' });
    try {
      await this.api(base + this.id + '/sent/', { data: {
        customer_id: this.data.customer.id, request_id: this.requestId,
        channel: this.data.toolbar ? 'toolbar' : 'manual',
      } });
      if (!this.active()) return;
      wx.disableAlertBeforeUnload?.();
      this.setData({ state: 'saved' });
    } catch (e) {
      this.setData({ state: 'failed' });
    }
  },
  finish() {
    if (this.data.toolbar) wx.exitMiniProgram({ fail: () => wx.navigateBack() });
    else wx.navigateBack({ delta: 2 });
  },
});
