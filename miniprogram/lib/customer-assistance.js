const { eventDate, inviteLabels } = require('./presentation');
const { registrationOptions, repliesClosed, seatConflict } = require('./activity-seats');

const activityPaths = { register: 'event-registration/', walk: 'walk-in/' };

// WechatSI shares one recorder across pages. Keep late results with their owner.
let owner = null;

function finish(page, message, result = '') {
  if (owner !== page) return;
  owner = null;
  page.recorder = null;
  if (page.discardVoice) return;
  const draft = page.data.draft + result;
  page.setData({
    recording: false, processing: false,
    draft: draft.slice(0, 500),
    feedback: draft.length > 500 ? '已截取前 500 字，请核对。' : message,
  });
}

function leave() {
  if (owner !== this) return;
  this.discardVoice = true;
  this.setData({ recording: false, processing: false });
  try { this.recorder.stop(); } catch (error) { finish(this, ''); }
}

module.exports = {
  onHide: leave,
  onUnload: leave,

  editNote(event) { this.setData({ draft: event.detail.value }); },

  dictate() {
    if (this.data.busy || this.data.processing) return;
    if (owner && owner !== this) return this.setData({ feedback: '上一段录音处理中，请稍后重试。' });
    try {
      if (owner === this) {
        this.setData({ processing: true });
        this.recorder.stop();
        return;
      }
      owner = this;
      this.discardVoice = false;
      const manager = requirePlugin('WechatSI').getRecordRecognitionManager();
      this.recorder = manager;
      manager.onStop = ({ result }) => finish(this, result ? '请核对转写内容后保存。' : '未识别到语音，请重试。', result || '');
      manager.onError = () => finish(this, '识别失败，请检查麦克风权限和网络，或手动输入。');
      this.setData({ recording: true, feedback: '' });
      manager.start({ lang: 'zh_CN', duration: 60000 });
    } catch (error) {
      finish(this, '当前环境无法使用语音识别，请手动输入。');
    }
  },

  async saveNote() {
    const note = this.data.draft.trim();
    if (this.data.busy || this.data.recording) return;
    if (!note) return this.setData({ feedback: '请输入备注内容。' });
    this.setData({ busy: true, feedback: '' });
    try {
      const { notes } = await this.api('ba/mini/customers/' + this.data.id + '/notes/', { data: { note } });
      this.setData({ customer: { ...this.data.customer, notes }, draft: '', feedback: '备注已保存。' });
    } catch (error) {
      this.setData({ feedback: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },

  eventOptions() { return this.openActivity('register'); },
  walkInOptions() { return this.openActivity('walk'); },

  async openActivity(mode) {
    if (this.data.busy || this.data.recording || this.data.activityBusy) return;
    const current = this.data.activityMode;
    if (current && this.data.chosenEvent && (this.data.eventConsent || this.data.eventCount || this.data.eventReason.trim())) {
      const answer = await wx.showModal({
        title: '放弃未提交的更改？', content: '当前填写的内容还没有保存。', confirmText: '放弃更改',
      });
      if (!answer.confirm || this.data.busy || this.data.activityBusy) return;
    }
    const next = current === mode && !this.data.eventError ? '' : mode;
    this.setData({
      activityMode: next, events: null, chosenEvent: null, eventConsent: false, eventCount: 0,
      eventReason: '', eventError: '', eventMessage: '',
    });
    if (next) await this.loadActivityOptions();
  },

  activityPath() { return 'ba/mini/customers/' + this.data.id + '/' + activityPaths[this.data.activityMode]; },

  async loadActivityOptions() {
    if (this.data.activityBusy || !this.data.activityMode) return;
    this.setData({ activityBusy: true, eventError: '' });
    try {
      await this.refreshActivityOptions();
    } catch (error) {
      this.setData({ eventError: error.message });
    } finally { this.setData({ activityBusy: false }); }
  },

  async refreshActivityOptions() {
    const walk = this.data.activityMode === 'walk';
    const rows = await this.api(this.activityPath());
    const confirmed = walk && rows.some(row => row.status === 'confirmed');
    const activities = confirmed ? await this.api('campaigns/advisor-events/').catch(() => []) : [];
    const events = rows.map(row => ({
      ...row, date: eventDate(row.starts_at), late: !walk && repliesClosed(row),
      reserved: activities.find(activity => activity.id === row.id)?.guests
        .find(guest => guest.id === this.data.id)?.reserved ?? null,
      statusLabel: walk ? inviteLabels[row.status] || '' : '',
      disabled: row.status === 'attended' || (!row.remaining && row.status !== 'confirmed'),
      countOptions: registrationOptions(row),
    }));
    const chosen = events.find(row => row.id === this.data.chosenEvent?.id);
    this.setData({ events });
    if (this.data.chosenEvent) {
      if (!chosen || chosen.disabled) {
        this.setData({ chosenEvent: null, eventConsent: false, eventCount: 0 });
      } else if (this.data.eventCount >= chosen.countOptions.length || chosen.status !== this.data.chosenEvent.status) {
        this.setData({ chosenEvent: chosen, eventConsent: false, eventCount: 0 });
      } else this.setData({ chosenEvent: chosen });
    }
  },

  async pickEvent(e) {
    const chosenEvent = this.data.events?.find(row => row.id === Number(e.currentTarget.dataset.id));
    if (!chosenEvent || chosenEvent.disabled || this.data.activityBusy || this.data.busy || this.data.recording ||
        chosenEvent.id === this.data.chosenEvent?.id) return;
    if (this.data.chosenEvent && (this.data.eventConsent || this.data.eventCount || this.data.eventReason.trim())) {
      const answer = await wx.showModal({
        title: '放弃未提交的更改？', content: '切换场次会清空当前填写的内容。', confirmText: '切换场次',
      });
      if (!answer.confirm || this.data.activityBusy || this.data.busy) return;
    }
    this.setData({ chosenEvent, eventConsent: false, eventCount: 0, eventReason: '', eventError: '', eventMessage: '' });
  },

  pickEventCount(e) { this.setData({ eventCount: Number(e.detail.value) }); },
  editEventReason(e) { this.setData({ eventReason: e.detail.value }); },
  consentEvent(e) { this.setData({ eventConsent: e.detail.value.length > 0 }); },

  async registerEvent() {
    const { chosenEvent: event, activityMode, activityBusy, eventConsent, eventCount, customer, busy, recording } = this.data;
    if (!event || event.disabled || !eventConsent || activityBusy || busy || recording ||
        !Number.isInteger(eventCount) || !event.countOptions[eventCount]) return;
    const walk = activityMode === 'walk';
    const reason = this.data.eventReason.trim();
    const late = !walk && repliesClosed(event);
    if (late && !reason) {
      this.setData({ chosenEvent: { ...event, late }, eventError: '已过回复截止时间，请填写补报名原因。' });
      return;
    }
    this.setData({ activityBusy: true, eventError: '', eventMessage: '' });
    try {
      const result = await this.api(this.activityPath(), {
        data: { event_id: event.id, consent: true, companion_count: eventCount, ...(late && { reason }) },
      });
      if (result?.event !== event.id || result.status !== (walk ? 'attended' : 'confirmed')) {
        throw new Error('未收到有效的操作结果，请刷新活动后核对。');
      }
      const action = walk ? (result.registered ? '已完成现场登记签到' : '已完成代客签到')
        : (result.created ? '代客报名成功' : '报名已确认');
      this.setData({
        activityMode: '', events: null, chosenEvent: null, eventConsent: false, eventCount: 0, eventReason: '',
        eventMessage: action + ' · ' + customer.name + (result.companion_count ? ' · 携伴 ' + result.companion_count + ' 位' : ''),
      });
      await this.load();
    } catch (error) {
      if (error.status === 404 || error.status === 403) {
        this.setData({ activityMode: '', events: null, chosenEvent: null, eventError: '当前客户或活动已不可见，请刷新档案后核对。' });
      } else if (error.code === 'late_reason_required') {
        this.setData({ chosenEvent: { ...event, late: true }, eventError: '已过回复截止时间，请填写补报名原因。' });
      } else if (seatConflict(error) || ['already_checked_in', 'registration_closed', 'walk_in_unavailable', 'rsvp_locked'].includes(error.code)) {
        try {
          await this.refreshActivityOptions();
          this.setData({ eventError: seatConflict(error) ? '席位已变化，已刷新可用名额。请核对人数后重试。' : error.message });
        } catch {
          this.setData({ eventError: error.message + ' 暂时无法刷新场次，请重新加载。', events: null, chosenEvent: null });
        }
      } else this.setData({ eventError: error.message || '提交失败，请重试。' });
    } finally { this.setData({ activityBusy: false }); }
  },

  async toggleBooking() {
    if (this.data.busy) return;
    if (this.data.options) return this.setData({ options: null });
    this.setData({ busy: true, bookingMessage: '' });
    try {
      const options = await this.api('ba/mini/customers/' + this.data.id + '/booking/');
      this.setData({ options, serviceIndex: 0, slotIndex: -1 });
    } catch (error) {
      this.setData({ bookingMessage: error.message });
    } finally {
      this.setData({ busy: false });
    }
  },

  pickService(event) { this.setData({ serviceIndex: Number(event.detail.value) }); },
  pickSlot(event) { this.setData({ slotIndex: Number(event.detail.value) }); },

  async book() {
    const { customer, busy, options, serviceIndex, slotIndex } = this.data;
    if (busy || !options || slotIndex < 0) return;
    const slot = options.slots[slotIndex];
    const service = options.services[serviceIndex];
    this.setData({ busy: true, bookingMessage: '' });
    try {
      const summary = [customer.name, options.store, service.name, slot.name].join(' · ');
      const answer = await wx.showModal({ title: '确认代客预约', content: summary, confirmText: '确认预约' });
      if (!answer.confirm) return;
      const result = await this.api('ba/mini/customers/' + customer.id + '/booking/', {
        data: { service: service.id, slot: slot.id },
      });
      this.setData({ options: null, bookingMessage: (result.created ? '预约成功：' : '已有预约：') + summary });
      await this.load();
    } catch (error) {
      this.setData({ options: null, bookingMessage: error.message || '预约失败，请重试。' });
    } finally {
      this.setData({ busy: false });
    }
  },
};
