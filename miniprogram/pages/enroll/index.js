const { openWorkspace } = require('../../lib/crm');
const { recordId } = require('../../lib/presentation');

Page({
  data: { loading: true, customer: null, reason: '', busy: false, error: '' },
  onLoad(query) {
    this.id = recordId(query.id);
    return this.load();
  },
  async load() {
    if (!openWorkspace(this)) return;
    this.setData({ loading: true, error: '' });
    try {
      if (this.demoSession || !this.id) throw new Error('当前无法办理入会。');
      const path = 'customers/' + this.id + '/';
      const [customer, profile] = await Promise.all([this.api(path), this.api(path + 'profile/')]);
      if (customer.status !== 'prospect' || !profile.can_enroll) throw new Error('客户状态或权限已变化，请返回档案核实。');
      const store = customer.store_name_translations?.['zh-CN'] || customer.store;
      this.setData({ pointsEnabled: customer.points_enabled === true, customer: { name: customer.name, store, last: customer.phone.slice(-4) } });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },
  change(event) {
    const reason = event.detail.value;
    if (!this.data.reason && reason) wx.enableAlertBeforeUnload?.({ message: '离开后将清空转会员原因。' });
    if (!reason) wx.disableAlertBeforeUnload?.();
    this.setData({ reason, error: '' });
  },
  cancel() {
    if (!this.data.busy) wx.navigateBack();
  },
  async submit() {
    if (this.data.busy || !this.data.customer || this.demoSession) return;
    const reason = this.data.reason.trim();
    if (!reason) return this.setData({ error: '请填写转会员原因。' });
    this.setData({ busy: true, error: '' });
    try {
      const { name, store } = this.data.customer;
      const result = await wx.showModal({ title: '确认转为会员？', content: name + ' · ' + store + (this.data.pointsEnabled ? '。将成为银卡会员，本次不额外赠送积分。' : '。将成为银卡会员。'), confirmText: '确认入会' });
      if (!result.confirm) return;
      await this.api('ba/mini/customers/' + this.id + '/enroll/', { data: { reason } });
      wx.disableAlertBeforeUnload?.();
      this.setData({ customer: null, saved: true });
      wx.navigateBack({ success: () => wx.showToast({ title: '已转为银卡会员', icon: 'success' }) });
    } catch (error) {
      this.setData({ error: error.message || '提交失败，请重试。' });
    } finally {
      this.setData({ busy: false });
    }
  },
});
