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
    draft: result ? draft.slice(0, 500) : draft,
    feedback: result && draft.length > 500 ? '已截取前 500 字，请核对。' : message,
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

  loadNote(notes = '') {
    const match = /^(\d{4}-\d{2}-\d{2} \d{2}:\d{2} · [^\r\n]+)\r?\n/.exec(notes);
    const savedNote = match ? notes.slice(match[0].length) : notes;
    const draft = this.data.draft === this.data.savedNote ? savedNote : this.data.draft;
    return { noteHeader: match?.[1] || '', savedNote, draft };
  },

  startNoteEdit() {
    if (this.data.busy || this.data.editingNote) return;
    this.setData({ editingNote: true, draft: this.data.savedNote, feedback: '' });
  },

  cancelNoteEdit() {
    if (this.data.busy || this.data.recording) return;
    this.setData({ editingNote: false, draft: this.data.savedNote, feedback: '' });
  },

  editNote(event) {
    if (this.data.editingNote) this.setData({ draft: event.detail.value });
  },

  dictate() {
    if (!this.data.editingNote || this.data.busy || this.data.processing) return;
    if (owner && owner !== this) return this.setData({ feedback: '上一段录音处理中，请稍后重试。' });
    try {
      if (owner === this) {
        this.setData({ processing: true });
        this.recorder.stop();
        return;
      }
      if (this.data.draft.length >= 500) return;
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
    if (!this.data.editingNote || this.data.busy || this.data.recording) return;
    if (!note) return this.setData({ feedback: '请输入备注内容。' });
    if (note === this.data.savedNote.trim()) return;
    if (note.length > 500) return this.setData({ feedback: '请将备注缩减至 500 字以内再保存。' });
    this.setData({ busy: true, feedback: '' });
    try {
      const { notes } = await this.api('ba/mini/customers/' + this.data.id + '/notes/', { data: { note } });
      const noteState = this.loadNote(notes);
      this.setData({
        ...noteState, customer: { ...this.data.customer, notes },
        draft: noteState.savedNote, editingNote: false, feedback: '备注已保存。',
      });
    } catch (error) {
      this.setData({ feedback: error.message });
    } finally {
      this.setData({ busy: false });
    }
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
