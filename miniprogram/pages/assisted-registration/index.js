const { openWorkspace } = require('../../lib/crm');
const base = 'ba/mini/registration-applications/';
const labels = { pending: '待确认', expired: '已过期', completed: '已完成', revoked: '已撤销', invalid: '已失效' };
const states = {
  new: '尚无客户档案', existing: '已有客户档案', mine: '已注册，可查看客户详情。',
  other: '已注册，保留原归属。', unassigned: '已注册，无服务顾问，请联系店长分配。',
};
const errors = {
  application_exists: '该号码已有有效邀请，请勿重复发起。',
  lookup_required: '查询已失效，请重新告知并查重。',
  already_registered: '该客户已注册，请重新查询。',
  notice_required: '告知版本已变化，请重新进入。',
  consumer_phone_conflict: '客户资料需要人工核实，请联系店长。',
  wechat_code_unavailable: '暂时无法生成小程序码，请核对客户小程序版本及配置。',
  advisor_store_required: '仅已分配门店的在职 SA 可发起注册。',
};
function display(row) {
  return { ...row, label: labels[row.status], date: row.created_at.slice(0, 16).replace('T', ' '),
    until: row.expires_at.slice(0, 16).replace('T', ' ') };
}
Page({
  data: { stage: 'lookup', policyOpen: false, confirmed: false, phone: '', name: '', birthday: '', busy: false,
    error: '', page: 1, rows: [], image: '', record: null },
  onLoad(query = {}) {
    this.records = query.records === '1';
    this.fromRegistration = query.from_registration === '1';
    if (this.records) {
      this.setData({ stage: 'records', records: true });
      wx.setNavigationBarTitle({ title: '注册记录' });
    }
  },
  markCustomerOpened() { this.returningFromCustomer = true; },
  onShow() {
    if (!openWorkspace(this) || this.demoSession) return;
    if (this.returningFromCustomer) {
      this.returningFromCustomer = false;
      return;
    }
    return this.reload();
  },
  onPullDownRefresh() { Promise.resolve(this.reload()).finally(() => wx.stopPullDownRefresh()); },
  onUnload() { this.closed = true; this.clearImage(); },
  clearImage() {
    clearTimeout(this.expiry);
    if (this.file) wx.getFileSystemManager().unlink({ filePath: this.file, fail() {} });
    this.file = '';
    if (!this.closed) this.setData({ image: '' });
  },
  async run(fn) {
    if (this.data.busy || !this.api || this.demoSession) return;
    this.setData({ busy: true, error: '' });
    try { await fn(); }
    catch (e) { if (!this.closed) this.setData({ error: errors[e.code] || e.message }); }
    finally { if (!this.closed) this.setData({ busy: false }); }
  },
  onReachBottom() {
    if (!this.data.moreError) return this.loadMore();
  },
  loadMore() {
    if (this.data.stage === 'records' && this.data.more && !this.data.loadingMore) return this.reload(true);
  },
  reload(append = false) {
    return this.run(async () => {
      if (this.data.stage === 'records') {
        const page = append === true ? this.data.page + 1 : 1;
        this.setData({ loadingMore: page > 1, moreError: '' });
        try {
          const result = await this.api(base + '?page=' + page);
          if (this.closed) return;
          const previous = page > 1 ? this.data.rows : [];
          const ids = new Set(previous.map(row => row.id));
          const rows = previous.concat(result.rows.filter(row => !ids.has(row.id)).map(display));
          this.setData({ rows, page: result.page, more: result.page < result.pages });
        } catch (error) {
          if (this.closed) return;
          if (page === 1 || [401, 403].includes(error.status)) {
            this.setData({ rows: [], more: false });
            throw error;
          }
          this.setData({ moreError: error.message || '加载失败' });
        } finally {
          if (!this.closed) this.setData({ loadingMore: false });
        }
      } else if (this.data.record) {
        const row = await this.api(base + this.data.record.id + '/');
        if (row.status !== 'pending') this.clearImage();
        this.setData({ record: display(row) });
      } else if (!this.data.notice) {
        const notice = await this.api(base + 'notice/');
        if (this.closed) return;
        // Only replace the trailing policy reference for display. Keep the original notice and version.
        const noticeLead = (notice.notice || '').replace(/下方隐私政策。$/, '');
        this.setData({ notice, noticeLead });
      }
    });
  },
  retry() { return this.reload(); },
  showPolicy() {
    if (this.data.notice && !this.data.busy) this.setData({ policyOpen: true });
  },
  closePolicy() { this.setData({ policyOpen: false }); },
  openRecords() {
    if (this.data.busy || this.demoSession || this.recordsOpening) return;
    this.recordsOpening = true;
    wx.navigateTo({
      url: '/pages/assisted-registration/index?records=1&from_registration=1',
      events: { restartRegistration: () => this.resetRegistration() },
      fail: () => this.setData({ error: '暂时无法打开注册记录，请重试。' }),
      complete: () => { this.recordsOpening = false; },
    });
  },
  resetRegistration() {
    this.lookupKey = null;
    this.clearImage();
    this.setData({
      stage: 'lookup', policyOpen: false, confirmed: false, phone: '', name: '', birthday: '', notice: null,
      record: null, customerId: null, editable: false, message: '', error: '',
    });
  },
  agree(e) { this.setData({ confirmed: !!e.detail.value.length, phone: '' }); },
  edit(e) {
    const { field } = e.currentTarget.dataset;
    if (field === 'phone' && !this.data.confirmed) return;
    this.setData({ [field]: e.detail.value });
  },
  lookup() {
    if (!this.data.confirmed || !this.data.phone.trim() || !this.data.notice) return;
    return this.run(async () => {
      const answer = await this.api(base + 'lookup/', { data: { phone: this.data.phone.trim(),
        confirmed: true, notice_version: this.data.notice.notice_version } });
      this.lookupKey = answer.lookup;
      this.setData({ stage: 'form', editable: !!answer.lookup, message: states[answer.state], customerId: answer.customer_id || null });
    });
  },
  create() {
    if (!this.lookupKey || !this.data.name.trim()) return;
    return this.run(async () => {
      const { phone, name, birthday } = this.data;
      const row = await this.api(base, { data: { lookup: this.lookupKey, phone: phone.trim(), name: name.trim(), ...(birthday && { birthday }) } });
      this.lookupKey = null;
      this.setData({ stage: 'invite', record: display(row), phone: '', name: '', birthday: '' });
      if (row.status === 'pending') await this.generate(row.id);
    });
  },
  async generate(id) {
    this.clearImage();
    // 顾客端代客注册页尚未正式发布，取码版本独立于 SA 版本。
    const env = 'trial';
    const row = await this.api(base + id + '/code/?env_version=' + env);
    if (this.closed) return;
    const { image, ...meta } = row;
    this.setData({ record: display(meta), stage: 'invite' });
    if (!image) return;
    const path = wx.env.USER_DATA_PATH + '/registration-' + Date.now() + '.png';
    wx.getFileSystemManager().writeFileSync(path, image, 'base64');
    this.file = path;
    this.setData({ image: path, trial: env === 'trial' });
    this.expiry = setTimeout(() => { this.clearImage(); this.reload(); }, Math.max(0, Date.parse(row.expires_at) - Date.now()));
  },
  showCode(e) { return this.run(() => this.generate(e.currentTarget.dataset.id)); },
  share() {
    if (!this.file) return;
    if (wx.showShareImageMenu) wx.showShareImageMenu({ path: this.file, fail: () => this.preview() });
    else this.preview();
  },
  preview() { if (this.file) wx.previewImage({ urls: [this.file] }); },
  revoke(e) {
    const id = e.currentTarget.dataset.id;
    wx.showModal({ title: '撤销注册邀请', content: '原二维码将失效，预填资料将清除。', success: ({ confirm }) => {
      if (confirm) this.run(async () => {
        const row = await this.api(base + id + '/revoke/', { data: {} });
        this.clearImage();
        this.setData({
          record: this.data.stage === 'records' ? null : display(row),
          rows: this.data.rows.map(r => r.id === id ? display(row) : r),
        });
      });
    } });
  },
  backList() {
    this.clearImage();
    const { rows, record } = this.data;
    this.setData({ stage: 'records', record: null, rows: rows.map(row => row.id === record?.id ? record : row) });
    if (!rows.length) return this.reload();
  },
  restart() {
    if (this.data.busy) return;
    if (this.records && this.fromRegistration) {
      const channel = this.getOpenerEventChannel?.();
      if (channel) {
        channel.emit('restartRegistration');
        wx.navigateBack({ delta: 1, fail: () => this.setData({ error: '暂时无法返回，请重试。' }) });
        return;
      }
    }
    wx.redirectTo({ url: '/pages/assisted-registration/index' });
  },
});
