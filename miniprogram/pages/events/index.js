const { openWorkspace } = require('../../lib/crm');
const { recordId } = require('../../lib/presentation');
const { takeEventSelection } = require('../../lib/event-navigation');
const { eventAvailability, localDate, storeZone, defaultIndex, roster, guestRow } = require('../../lib/event-presentation');
const { preview, schedule, taskLabels, reminderError, taskUrl } = require('../../lib/event-reminders');

const pageSize = 50;
function scan() {
  return new Promise((resolve, reject) => wx.scanCode({ onlyFromCamera: true, scanType: ['qrCode'], success: resolve, fail: reject }));
}

Page({
  data: { activityChoices: [], selected: null, operations: '', index: 0, tabs: [], tab: 'all', term: '',
    visible: [], scanning: false, loading: true, error: '', notice: '' },

  onLoad(query = {}) { this.requestedId = query.eventId ? recordId(query.eventId) || -1 : null; },
  onHide() { this.cancelPreview(); },
  onUnload() { this.cancelPreview(); },
  onShow() { if (openWorkspace(this) && !this.data.scanning) return this.load(); },
  onPullDownRefresh() {
    if (this.data.scanning) wx.stopPullDownRefresh();
    else this.load().finally(() => wx.stopPullDownRefresh());
  },
  onReachBottom() {
    if (this.data.visible.length < this.data.total) this.renderRows(this.data.visible.length + pageSize);
  },
  renderRows(limit) {
    const { selected } = this.data;
    this.setData({ visible: this.matches.slice(0, limit).map(row => guestRow(row, selected.phase)) });
  },
  selectEvent(event) {
    const index = Number(event.detail.value);
    if (this.data.scanning || this.data.loading) return;
    if (!Number.isInteger(index) || index < 0 || index >= this.activities.length) return;
    if (index === this.data.index && this.data.selected) return;
    this.setData({ tab: 'all', term: '', notice: '', error: '' });
    this.showEvent(index);
    wx.pageScrollTo?.({ scrollTop: 0, duration: 0 });
  },
  selectTab(event) {
    const tab = event.currentTarget.dataset.id;
    if (tab === this.data.tab || this.data.scanning || this.data.loading) return;
    if (tab === 'rate') return this.showOperations('rate');
    this.setData({ tab });
    this.showEvent(this.data.index);
  },
  search(e) {
    this.setData({ term: e.detail.value });
    this.showEvent(this.data.index, false, true);
  },
  clearSearch() { this.search({ detail: { value: '' } }); },
  showEvent(index, preserve = false, typing = false) {
    this.cancelPreview();
    const event = this.activities[index];
    if (!event) {
      this.matches = [];
      this.setData({ index: -1, selected: null, total: 0, visible: [], operations: '' });
      return;
    }
    const { matches, tab, tabs, ...state } = roster(event, this.data.tab, this.data.term);
    this.matches = matches;
    // Keep full rosters in JS. Only transfer the visible rows to the view.
    const { guests, ...info } = event;
    const selected = { ...info, ...state };
    const task = event.reminder?.latest_task;
    const remind = tab === 'invited' && state.canRemind && matches.length > 0 && !this.demoSession;
    const limit = preserve ? Math.max(pageSize, this.data.visible.length) : pageSize;
    this.setData({ index, selected, tab, tabs, total: matches.length, remind, planError: '', planReady: false,
      taskText: task ? (taskLabels[task.status] || '待核实') + ' · ' + task.total + ' 人' : '',
      nextTime: schedule(event.reminder, event.zone), quiet: '', eligible: 0 });
    this.renderRows(limit);
    if (remind) this.timer = setTimeout(() => this.loadPlan(), typing ? 320 : 0);
  },
  cancelPreview() {
    clearTimeout(this.timer);
    this.previewKey = null;
    this.plan = null;
  },
  async loadPlan() {
    if (!this.data.remind || this.data.loading || !this.data.selected) return;
    this.cancelPreview();
    const key = this.previewKey = Symbol();
    this.setData({ planError: '', planReady: false });
    try {
      const plan = await preview(this.api, this.data.selected.id, this.matches);
      if (this.previewKey !== key) return;
      this.plan = plan;
      this.setData({ planReady: true, eligible: plan.eligible_count, nextTime: schedule(plan, this.zone),
        quiet: plan.quiet_until ? '免打扰时段至 ' + localDate(plan.quiet_until, this.zone) : '' });
    } catch (e) {
      if (this.previewKey === key) this.setData({ planError: reminderError(e) });
    }
  },
  openReminder() {
    const { selected, term, loading, remind } = this.data;
    if (loading || !remind || !this.plan) return;
    if (!eventAvailability(selected).canRemind) return this.load();
    const payload = { eventId: selected.id, name: selected.name, term, zone: this.zone, plan: this.plan,
      candidates: this.matches.map(({ id, name }) => ({ id, name })) };
    wx.navigateTo({ url: '/pages/event-reminder/index',
      success: ({ eventChannel }) => eventChannel.emit('selection', payload),
      fail: () => this.setData({ error: '暂时无法打开批量提醒。' }) });
  },
  openTask() {
    const task = this.data.selected?.reminder?.latest_task;
    if (task?.broadcast_ids?.length) wx.navigateTo({ url: taskUrl(task) });
  },
  async load() {
    const requested = takeEventSelection();
    if (requested) this.requestedId = requested;
    if (this.loadingRequest) return;
    this.loadingRequest = true;
    this.cancelPreview();
    const selectedId = this.data.selected?.id;
    this.setData({ loading: true, error: '' });
    try {
      const [rows, zone] = await Promise.all([this.api('campaigns/advisor-events/'), storeZone(this)]);
      this.activities = rows.map(event => ({ ...event, zone, date: localDate(event.starts_at, zone),
        cutoff: event.reply_by ? localDate(event.reply_by, zone) : '' }));
      const activityChoices = this.activities.map(event => event.name + ' · ' + event.date.slice(5));
      const previousExists = this.activities.some(event => event.id === selectedId);
      const id = this.requestedId || (previousExists ? selectedId : null);
      const index = id ? this.activities.findIndex(event => event.id === id) : defaultIndex(this.activities);
      const preserve = !this.requestedId && previousExists && index >= 0;
      this.requestedId = null;
      this.setData({ activityChoices, ...(preserve ? {} : { tab: 'all', term: '', operations: '',
        notice: id && index < 0 ? '该活动当前不可查看。请重新选择活动。' : '' }) });
      this.showEvent(index, preserve);
    } catch (error) {
      this.setData({ error: error.message, ...(this.requestedId || [403,404].includes(error.status)
        ? { selected: null, activityChoices: [], visible: [], operations: '' } : {}) });
    } finally {
      this.loadingRequest = false;
      this.setData({ loading: false });
    }
  },

  openGuest(event) {
    const { selected, loading, scanning } = this.data;
    const guest = this.matches?.find(row => row.id === Number(event.currentTarget.dataset.id));
    if (!guest || !selected || loading || scanning) return;
    const quick = event.currentTarget.dataset.quick;
    const mode = quick && guestRow(guest, selected.phase).quick === quick ? '&action=' + quick : '';
    wx.navigateTo({
      url: '/pages/event-guest/index?eventId=' + selected.id + '&guestId=' + guest.id + mode,
      fail: () => this.setData({ error: '暂时无法打开来宾详情，请重试。' }),
    });
  },

  showOperations(mode) {
    if (this.data.scanning || this.data.loading) return;
    if (mode === 'current' && (!this.data.selected || !eventAvailability(this.data.selected).canCheckIn)) return;
    if (this.activities) this.showEvent(this.data.index);
    this.setData({ operations: mode });
  },

  openWalk() { this.showOperations('current'); return this.openAssistance({ currentTarget: { dataset: { mode: 'walk' } } }); },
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
    const guests = this.activities[this.data.index].guests.filter(guest => guest.status === 'confirmed');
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
      this.setData({ tab: 'attended', term: '', notice: '签到成功。' });
      await this.load();
    } catch (error) {
      if (/cancel/i.test(error.errMsg || '')) return;
      if (error.code === 'already_checked_in') await this.load();
      const denied = error.status === 403 || error.code === 'member_not_visible';
      this.setData({ error: denied ? '无权签到，请交由客户所属 SA 或本店店长办理。' : error.message || '无法打开摄像头，请检查小程序权限。' });
    } finally {
      this.setData({ scanning: false });
    }
  },
});
