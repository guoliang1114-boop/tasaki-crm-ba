const { sections, switchSection } = require('../../lib/section-tabs');
const { openWorkspace } = require('../../lib/crm');
const { customerRow, eventDate, labelDate, money, recordId } = require('../../lib/presentation');
const customerAssistance = require('../../lib/customer-assistance');
const { openChat } = require('../../lib/wecom');
const { base: giftBase, labels: giftLabels } = require('../../lib/gift-tasks');

const tabs = [{ id: 'overview', label: '概览' }, { id: 'purchases', label: '消费' }, { id: 'services', label: '服务' }, { id: 'timeline', label: '时间线' }];
const methods = { purchase: '首笔消费', manual: '人工入会', history: '历史名单确认' };
const kinds = { enrollment: '入会', appointment: '预约', purchase: '消费', service: '服务', event: '活动', consent: '授权', merge: '档案合并', created: '建档', follow_up: '跟进' };
const channels = { wecom: '企微消息', phone: '电话', in_store: '到店', other: '其他' };
const statusLabels = { completed: '已完成', scheduled: '已预约', in_progress: '处理中' };

const serviceNames = { visit: '到店鉴赏', care: '保养清洁', restring: '珍珠项链重穿', repair: '维修', resize: '尺寸调整' };
const appointmentStates = { confirmed: '已确认', completed: '已完成', cancelled: '已取消' };

function timelineTitle(row) {
  if (row.kind === 'enrollment') return [methods[row.meta?.method], { silver: '银卡', gold: '金卡' }[row.title] || row.title.toUpperCase()].join(' · ');
  if (row.kind !== 'appointment' || !row.meta) return row.title;
  const { starts_at, status, store, store_name_translations } = row.meta;
  return [serviceNames[row.title] || row.title, eventDate(starts_at), store_name_translations?.['zh-CN'] || store,
    appointmentStates[status]].filter(Boolean).join(' · ');
}

Page({
  switchSection,
  ...customerAssistance,
  data: { sections, tabs, draft: '', busy: false, recording: false, processing: false, tab: 'overview',
    resettingCode: false, resetMessage: '', resetError: '', id: null, customer: null, profile: null, loading: true, opening: false, error: '' },

  onLoad(query) {
    this.focusBooking = query.focus === 'booking';
    this.giftTaskId = recordId(query.giftTask);
    this.setData({ id: recordId(query.id), followScene: this.focusBooking ? 'booking' : query.scene || 'event', tab: query.focus === 'purchases' ? 'purchases' : 'overview' });
  },
  onShow() { if (openWorkspace(this)) return this.refreshProfile(); },
  onPullDownRefresh() { this.refreshProfile().finally(() => wx.stopPullDownRefresh()); },
  refreshProfile() {
    return Promise.all([this.load(), this.giftTaskId && this.loadProfileGift()]);
  },
  pickTab(event) { if (this.data.recording) return; this.setData({ tab: event.currentTarget.dataset.id }); },

  async loadProfileGift() {
    this.setData({ giftLoading: true, giftError: '' });
    try {
      const task = await this.api(giftBase + this.giftTaskId + '/');
      const giving = task.givings.find((row) => row.customer_id === this.data.id);
      const activeAdvisor = task.state === 'active' && task.unshared == null;
      const action = activeAdvisor && (giving ? giving.state === 'chosen' && 'deliver' : task.remaining > 0 && 'choose');
      this.setData({
        profileGift: {
          task: task.name, gift: task.gift, givingId: giving?.id || null,
          status: giving ? giftLabels[giving.state] : '未派发',
          action: action || '',
        },
      });
    } catch (error) {
      this.setData({ profileGift: null, giftError: error.message || '礼品任务加载失败。' });
    } finally {
      this.setData({ giftLoading: false });
    }
  },

  async applyProfileGift() {
    const { profileGift, giftSaving, giftLoading, customer, id } = this.data;
    if (giftSaving || giftLoading || !customer || !profileGift?.action) return;
    const delivery = profileGift.action === 'deliver';
    const title = delivery ? '登记送出' : '预留礼品';
    this.setData({ giftSaving: true, giftError: '', giftMessage: '' });
    try {
      const answer = await wx.showModal({
        title,
        content: delivery ? '确认' + customer.name + '已收到' + profileGift.gift + '？'
          : '确认给' + customer.name + '预留' + profileGift.gift + ' 1 份？',
      });
      if (!answer.confirm) return;
      const path = giftBase + this.giftTaskId + '/givings/';
      if (delivery) await this.api(path + profileGift.givingId + '/delivered/', { data: {} });
      else await this.api(path, { data: { customer_ids: [id] } });
      await this.loadProfileGift();
      this.setData({ giftMessage: title + '成功。' });
    } catch (error) {
      await this.loadProfileGift();
      this.setData({ giftError: error.message || '操作失败，请刷新后重试。' });
    } finally {
      this.setData({ giftSaving: false });
    }
  },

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

  async resetMemberCode() {
    const { id, customer, profile, resettingCode } = this.data;
    if (resettingCode || customer?.status !== 'member' || !profile?.canResetMemberCode) return;
    this.setData({ resettingCode: true, resetError: '', resetMessage: '' });
    try {
      const answer = await wx.showModal({
        title: '重置' + customer.name + '的会员码？',
        content: '重置后旧会员码立即失效。会员下次打开会员码页面时会看到新码。',
        confirmText: '确认重置',
      });
      if (!answer.confirm) return;
      const result = await this.api('customers/' + id + '/member-code/reset/', { data: {} });
      if (result?.reset !== true) throw new Error('未收到重置确认，请核对后再试。');
      this.setData({ resetMessage: '会员码已重置。' });
    } catch (error) {
      if (error.status === 403 || error.status === 404) {
        this.setData({ 'profile.canResetMemberCode': false, resetError: '当前客户档案已不可操作，请刷新后核对。' });
      } else this.setData({ resetError: error.message || '会员码暂时无法重置，请重试。' });
    } finally { this.setData({ resettingCode: false }); }
  },

  async load() {
    const id = this.data.id;
    if (!id) return this.setData({ loading: false, error: '客户档案不存在。' });
    this.setData({ loading: true, error: '' });
    try {
      const [customer, profile, portrait] = await Promise.all([
        this.api(`customers/${id}/`), this.api(`customers/${id}/profile/`),
        this.demoSession ? null : this.api('ba/mini/customers/' + id + '/portrait/').catch(() => null),
      ]);
      const interests = { pearl: '珍珠', bridal: '婚戒', engagement: '订婚戒指', gift: '礼赠', diamond: '钻石', care: '保养' };
      this.setData({
        customer: { ...customerRow(customer), birthdayLabel: labelDate(customer.birthday) },
        profile: {
          historical: !!profile.pending_enrollment,
          canEnroll: profile.can_enroll === true,
          canResetMemberCode: profile.permissions?.member_code === true,
          method: methods[profile.enrollment?.method] || '未记录',
          joined: profile.enrollment?.at ? eventDate(profile.enrollment.at) : '未记录',
          total: money(profile.summary.total_spend), orders: profile.summary.orders, recent: labelDate(eventDate(profile.summary.last_purchase_at)),
          tags: profile.tags,
          appointments: (profile.appointments || []).filter(row => row.status === 'confirmed')
            .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))
            .map(row => ({ id: row.id, title: timelineTitle({ kind: 'appointment', title: row.service, meta: row }) })),
          preferences: (portrait?.intents || []).map(i => interests[i] || i).join(' · '),
          anniversaries: [...(portrait?.anniversaries || []), ...(portrait?.member_anniversaries || [])],
          purchases: profile.purchases.map((row) => ({ ...row, date: labelDate(eventDate(row.purchased_at)), money: money(row.amount) })),
          services: profile.services.map((row) => ({ ...row, date: labelDate(row.service_date), label: statusLabels[row.status] || '服务记录' })),
          timeline: profile.timeline.map((row, index) => ({
            ...row, title: timelineTitle(row), key: `${row.kind}-${row.at}-${index}`, date: labelDate(row.at.includes('T') ? eventDate(row.at) : row.at),
            label: [kinds[row.kind] || '记录', channels[row.meta?.channel], row.meta?.handled_by].filter(Boolean).join(' · '),
          })),
        },
      });
      if (this.focusBooking) {
        this.focusBooking = false;
        wx.nextTick(() => wx.pageScrollTo({ selector: '#customer-booking', duration: 0 }));
      }
    } catch (error) {
      this.setData({ customer: null, profile: null, error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },
});
