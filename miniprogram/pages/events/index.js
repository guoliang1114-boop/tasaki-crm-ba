const { openWorkspace } = require('../../lib/crm');
const { eventDate, inviteLabels } = require('../../lib/presentation');
const { takeEventSelection } = require('../../lib/event-navigation');
const { eventAvailability, eventGuest } = require('../../lib/event-presentation');

const tabs = [{ id: 'all', label: '全部' }, ...['confirmed','tentative','invited','attended','declined','waitlist','no_show'].map((id) => ({ id, label: inviteLabels[id] }))];
function scan() {
  return new Promise((resolve, reject) => wx.scanCode({ onlyFromCamera: true, scanType: ['qrCode'], success: resolve, fail: reject }));
}

Page({
  data: { activities: [], activityChoices: [], selected: null, operations: '', index: 0, tabs, tab: 'all', visible: [], scanning: false, loading: true, error: '', notice: '' },

  onShow() { if (openWorkspace(this) && !this.data.scanning) return this.load(); },
  onPullDownRefresh() {
    if (this.data.scanning) wx.stopPullDownRefresh();
    else this.load().finally(() => wx.stopPullDownRefresh());
  },

  selectEvent(event) {
    const index = Number(event.detail.value);
    if (this.data.scanning || this.data.loading) return;
    if (index === this.data.activities.length) return this.openOtherOperations();
    if (index === this.data.index) return;
    this.setData({ tab: 'all', notice: '', error: '' });
    this.showEvent(index);
  },

  selectTab(event) {
    const tab = event.currentTarget.dataset.id;
    if (tab === this.data.tab || this.data.scanning || this.data.loading) return;
    this.setData({ tab });
    this.showEvent(this.data.index);
  },

  showEvent(index) {
    const event = this.data.activities[index];
    const selected = event ? { ...event, ...eventAvailability(event) } : null;
    const tab = this.data.tab;
    const visible = selected?.guests.filter(({ status }) =>
      tab === 'all' || status === tab || (tab === 'confirmed' && status === 'attended')) || [];
    this.setData({ index, selected, visible });
  },

  async load() {
    if (this.loadingRequest) return;
    this.loadingRequest = true;
    const selectedId = this.data.selected?.id;
    this.setData({ loading: true, error: '' });
    try {
      const rows = await this.api('campaigns/advisor-events/');
      const activities = rows.map((event) => {
        const date = eventDate(event.starts_at);
        const counts = {};
        for (const guest of event.guests) counts[guest.status] = (counts[guest.status] || 0) + 1;
        // 已签到仍计入已确认，签到权限继续以客户的原始状态判断。
        counts.confirmed = (counts.confirmed || 0) + (counts.attended || 0);
        return {
          ...event,
          date,
          cutoff: event.reply_by && eventDate(event.reply_by),
          pickerLabel: `${event.name} · ${date.slice(5, 10)}`,
          counts,
          guests: event.guests.map(guest => eventGuest(guest, event)),
        };
      });
      this.setData({ activities, activityChoices: [...activities, { pickerLabel: '按客户查找其他场次' }] });
      const requestedId = takeEventSelection();
      const requestedIndex = activities.findIndex(({ id }) => id === requestedId);
      if (requestedId) {
        this.setData({ tab: 'all', operations: '', notice: requestedIndex < 0 ? '该活动当前不可查看。' : '' });
      }
      const previousIndex = activities.findIndex(({ id }) => id === selectedId);
      this.showEvent(requestedIndex >= 0 ? requestedIndex : Math.max(0, previousIndex));
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.loadingRequest = false;
      this.setData({ loading: false });
    }
  },

  openGuest(event) {
    const { selected, loading, scanning } = this.data;
    const guest = selected?.guests.find(row => row.id === Number(event.currentTarget.dataset.id));
    if (!guest || loading || scanning) return;
    wx.navigateTo({
      url: '/pages/event-guest/index?eventId=' + selected.id + '&guestId=' + guest.id,
      fail: () => this.setData({ error: '暂时无法打开来宾详情，请重试。' }),
    });
  },

  showOperations(mode) {
    if (this.data.scanning || this.data.loading) return;
    if (mode === 'current' && (!this.data.selected || !eventAvailability(this.data.selected).canCheckIn)) return;
    this.showEvent(this.data.index);
    this.setData({ operations: mode });
  },

  openOperations() { return this.showOperations('current'); },
  openOtherOperations() { return this.showOperations('lookup'); },
  closeOperations() { this.setData({ operations: '' }); },
  ignoreOperationsTouch() {},

  openAssistance(event) {
    const { operations, selected, scanning, loading } = this.data;
    if (!operations || scanning || loading) return;
    const walk = event.currentTarget.dataset.mode === 'walk';
    const scope = operations === 'current' ? selected : null;
    if (operations === 'current') {
      if (!scope || !walk) return;
      const availability = eventAvailability(scope);
      if (!availability.canCheckIn) {
        this.showEvent(this.data.index);
        return;
      }
    }
    const mode = walk ? 'walk' : 'register';
    const scene = scope ? '&eventId=' + scope.id + '&eventName=' + encodeURIComponent(scope.name) : '';
    wx.navigateTo({
      url: '/pages/event-assistance/index?mode=' + mode + scene,
      success: () => this.closeOperations(),
      fail: () => {
        this.closeOperations();
        this.setData({ error: '暂时无法打开活动办理页，请重试。' });
      },
    });
  },

  openEventLog() {
    const selected = this.data.selected;
    if (!selected || this.data.scanning || this.data.loading) return;
    wx.navigateTo({
      url: '/pages/event-log/index?id=' + selected.id + '&name=' + encodeURIComponent(selected.name),
      fail: () => this.setData({ error: '暂时无法打开活动操作日志，请重试。' }),
    });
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
    const { selected, scanning, loading } = this.data;
    if (!selected || scanning || loading) return;
    if (!eventAvailability(selected).canCheckIn) {
      this.showEvent(this.data.index);
      return;
    }
    this.closeOperations();
    if (this.demoSession) return this.demoCheckIn();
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
