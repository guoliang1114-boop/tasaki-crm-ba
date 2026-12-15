const { openWorkspace } = require('../../lib/crm');
const { customerRow, labelDate, money, recordId } = require('../../lib/presentation');
const { openChat } = require('../../lib/wecom');

const tabs = [{ id: 'overview', label: '概览' }, { id: 'purchases', label: '消费' }, { id: 'services', label: '服务' }, { id: 'timeline', label: '时间线' }];
const kinds = { purchase: '消费', service: '服务', event: '活动', consent: '授权', merge: '档案合并', created: '建档', follow_up: '跟进' };
const channels = { wecom: '企微消息', phone: '电话', in_store: '到店', other: '其他' };
const statusLabels = { completed: '已完成', scheduled: '已预约', in_progress: '处理中' };

Page({
  data: { tabs, tab: 'overview', id: null, customer: null, profile: null, loading: true, opening: false, error: '' },

  onLoad(query) { this.setData({ id: recordId(query.id) }); },
  onShow() { if (openWorkspace(this)) this.load(); },
  onPullDownRefresh() { this.load().finally(() => wx.stopPullDownRefresh()); },
  pickTab(event) { this.setData({ tab: event.currentTarget.dataset.id }); },

  async chat() {
    if (this.demoSession || this.data.opening || !this.data.customer || !openWorkspace(this)) return;
    this.setData({ opening: true });
    try {
      await openChat(this.data.id, this.data.customer.name);
    } catch (error) {
      wx.showModal({ title: '无法打开企微聊天', content: error.message, showCancel: false });
    } finally {
      this.setData({ opening: false });
    }
  },

  async load() {
    const id = this.data.id;
    if (!id) return this.setData({ loading: false, error: '客户档案不存在。' });
    this.setData({ loading: true, error: '' });
    try {
      const [customer, profile] = await Promise.all([this.api(`customers/${id}/`), this.api(`customers/${id}/profile/`)]);
      this.setData({
        customer: { ...customerRow(customer), birthdayLabel: labelDate(customer.birthday) },
        profile: {
          total: money(profile.summary.total_spend), orders: profile.summary.orders, recent: labelDate(profile.summary.last_purchase_at),
          tags: profile.tags,
          purchases: profile.purchases.map((row) => ({ ...row, date: labelDate(row.purchased_at), money: money(row.amount) })),
          services: profile.services.map((row) => ({ ...row, date: labelDate(row.service_date), label: statusLabels[row.status] || '服务记录' })),
          timeline: profile.timeline.map((row, index) => ({
            ...row, key: `${row.kind}-${row.at}-${index}`, date: labelDate(row.at),
            label: [kinds[row.kind] || '记录', channels[row.meta?.channel], row.meta?.handled_by].filter(Boolean).join(' · '),
          })),
        },
      });
    } catch (error) {
      this.setData({ customer: null, profile: null, error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },
});
