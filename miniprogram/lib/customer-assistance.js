const { eventDate } = require('./presentation');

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

  async eventOptions() {
    if (this.data.busy) return;
    if (this.data.events) return this.setData({ events: null });
    this.setData({ busy: true, eventMessage: '', eventConsent: false, chosenEvent: null });
    try {
      const events = await this.api('ba/mini/customers/' + this.data.id + '/event-registration/');
      this.setData({ events: events.map(row => ({ ...row, date: eventDate(row.starts_at) })) });
    } catch (error) {
      this.setData({ eventMessage: error.message });
    } finally { this.setData({ busy: false }); }
  },

  pickEvent(e) {
    const chosenEvent = this.data.events.find(row => row.id === Number(e.currentTarget.dataset.id));
    if (chosenEvent?.remaining) this.setData({ chosenEvent, eventConsent: false });
  },
  consentEvent(e) { this.setData({ eventConsent: e.detail.value.length > 0 }); },
  async registerEvent() {
    const { events, customer, busy } = this.data;
    const event = events?.find(row => row.id === this.data.chosenEvent?.id);
    if (!this.data.eventConsent) return;
    if (busy || !event?.remaining) return;
    this.setData({ busy: true });
    try {
      const answer = await wx.showModal({ title: '代客报名', confirmText: '确认报名',
        content: customer.name + ' · ' + event.name + ' · ' + event.date + '（北京时间）。已征得客户同意并确认占用 1 个席位？' });
      if (!answer.confirm) return;
      const result = await this.api('ba/mini/customers/' + customer.id + '/event-registration/', { data: { event_id: event.id, consent: true } });
      this.setData({ events: null, eventMessage: event.name + (result.created ? ' · 报名成功' : ' · 已经报名') });
      await this.load();
    } catch (error) {
      this.setData({ eventMessage: error.message, events: null });
    } finally { this.setData({ busy: false }); }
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
