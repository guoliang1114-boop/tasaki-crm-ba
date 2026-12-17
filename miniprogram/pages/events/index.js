const { openWorkspace } = require('../../lib/crm');
const { eventDate, inviteLabels } = require('../../lib/presentation');

const tabs = [{ id: 'all', label: '全部' }, ...['confirmed','tentative','invited','attended','declined','waitlist','no_show'].map((id) => ({ id, label: inviteLabels[id] }))];
function scan() {
  return new Promise((resolve, reject) => wx.scanCode({ onlyFromCamera: true, scanType: ['qrCode'], success: resolve, fail: reject }));
}

Page({
  data: { activities: [], selected: null, index: 0, tabs, tab: 'all', visible: [], scanning: false, loading: true, error: '', notice: '' },

  onShow() { if (openWorkspace(this) && !this.data.scanning) this.load(); },
  onPullDownRefresh() {
    if (this.data.scanning) wx.stopPullDownRefresh();
    else this.load().finally(() => wx.stopPullDownRefresh());
  },

  selectEvent(event) {
    this.setData({ tab: 'all', notice: '', error: '' });
    this.showEvent(Number(event.detail.value));
  },

  selectTab(event) {
    this.setData({ tab: event.currentTarget.dataset.id });
    this.showEvent(this.data.index);
  },

  showEvent(index) {
    const selected = this.data.activities[index] || null;
    const tab = this.data.tab;
    const visible = selected?.guests.filter(({ status }) =>
      tab === 'all' || status === tab || (tab === 'confirmed' && status === 'attended')) || [];
    this.setData({ index, selected, visible });
  },

  async load() {
    if (this.data.loading && this.loadingRequest) return;
    this.loadingRequest = true;
    const selectedId = this.data.selected?.id;
    this.setData({ loading: true, error: '' });
    try {
      const [rows, session] = await Promise.all([
        this.api('campaigns/advisor-events/'),
        this.demoSession ? null : this.api('ba/mini/auth/session/').catch(() => null),
      ]);
      this.setData({ registrationEnabled: !!this.demoSession || !!session && session.user?.features?.registration !== false });
      const activities = rows.map((event) => {
        const date = eventDate(event.starts_at);
        const counts = {};
        for (const guest of event.guests) counts[guest.status] = (counts[guest.status] || 0) + 1;
        // 已签到仍计入已确认，签到权限继续以客户的原始状态判断。
        counts.confirmed = (counts.confirmed || 0) + (counts.attended || 0);
        return {
          ...event,
          date,
          today: date.slice(0, 10) === eventDate(new Date().toISOString()).slice(0, 10),
          pickerLabel: `${event.name} · ${date.slice(5, 10)}`,
          statusLabel: event.status === 'open' ? '进行中' : '已结束',
          counts,
          guests: event.guests.map((guest) => ({ ...guest, label: inviteLabels[guest.status] || '—', initial: Array.from(guest.name)[0] || '客' })),
        };
      });
      this.setData({ activities });
      this.showEvent(Math.max(0, activities.findIndex(({ id }) => id === selectedId)));
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.loadingRequest = false;
      this.setData({ loading: false });
    }
  },

  async assistCheckIn(event) {
    const { selected, scanning, loading } = this.data;
    const guest = selected?.guests.find(row => row.id === Number(event.currentTarget.dataset.id));
    if (loading || scanning || selected?.status !== 'open' || !selected.today || guest?.status !== 'confirmed') return;
    this.setData({ scanning: true, error: '', notice: '' });
    try {
      const result = await wx.showModal({
        title: '代客签到', content: selected.name + ' · ' + selected.date + '，确认' + guest.name + '已到场？',
        confirmText: '确认签到',
      });
      if (!result.confirm) return;
      if (this.demoSession) this.demoSession.checkIn(selected.id, guest.id);
      else await this.api('ba/mini/customers/' + guest.id + '/check-in/', { data: { event_id: selected.id } });
      this.setData({ tab: 'attended', notice: guest.name + '已签到。' });
      await this.load();
    } catch (error) {
      this.setData({ error: error.message || '签到失败，请重试。' });
    } finally {
      this.setData({ scanning: false });
    }
  },

  async demoCheckIn() {
    const { selected, scanning } = this.data;
    if (!this.demoSession || !selected || scanning) return;
    const guests = selected.guests.filter(guest => guest.status === 'confirmed');
    if (!guests.length) {
      this.setData({ tab: 'attended', notice: '已确认的示例来宾均已签到。' });
      this.showEvent(this.data.index);
      return;
    }
    this.setData({ scanning: true, error: '', notice: '' });
    try {
      const { tapIndex } = await new Promise((resolve, reject) => wx.showActionSheet({
        itemList: guests.map(guest => '为' + guest.name + '模拟签到'), success: resolve, fail: reject,
      }));
      const guest = guests[tapIndex];
      this.demoSession.checkIn(selected.id, guest.id);
      this.setData({ tab: 'attended', notice: guest.name + '已完成模拟签到。' });
      await this.load();
    } catch (error) {
      if (!/cancel/i.test(error.errMsg || '')) this.setData({ error: error.message || '无法选择示例来宾，请重试。' });
    } finally {
      this.setData({ scanning: false });
    }
  },

  async scanAndRedeem() {
    if (this.demoSession) return this.demoCheckIn();
    const { selected, scanning } = this.data;
    if (!selected || selected.status !== 'open' || scanning) return;
    this.setData({ scanning: true, notice: '', error: '' });
    try {
      const code = await scan();
      const token = code.result?.trim();
      if (!token || token.length > 512) throw new Error('无法识别活动签到码。');
      const result = await this.api('customer/check-in/redeem/', { data: { token, event_id: selected.id } });
      if (result.event !== selected.id || result.status !== 'attended') throw new Error('未收到有效的签到结果。');
      this.setData({ tab: 'attended', notice: '签到成功。' });
      await this.load();
    } catch (error) {
      if (!/cancel/i.test(error.errMsg || '')) this.setData({ error: error.message || '无法打开摄像头，请检查小程序权限。' });
    } finally {
      this.setData({ scanning: false });
    }
  },
});
