const { openWorkspace } = require('../../lib/crm');
const { customerRow, labelDate, recordId } = require('../../lib/presentation');
const { canOpenChat, openChat } = require('../../lib/wecom');

const channels = [
  { value: 'wecom', label: '企微消息' }, { value: 'phone', label: '电话' },
  { value: 'in_store', label: '到店' }, { value: 'other', label: '其他' },
];

function requestId() {
  return new Promise((resolve, reject) => {
    const random = typeof wx.getUserCryptoManager === 'function' ? wx.getUserCryptoManager() : wx;
    if (typeof random.getRandomValues !== 'function') return reject(new Error('请更新企业微信后再保存跟进。'));
    random.getRandomValues({
      length: 16,
      success({ randomValues }) {
        const bytes = new Uint8Array(randomValues);
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
        resolve(`${key.slice(0, 8)}-${key.slice(8, 12)}-${key.slice(12, 16)}-${key.slice(16, 20)}-${key.slice(20)}`);
      },
      fail() { reject(new Error('无法创建跟进凭证，请重试。')); },
    });
  });
}

Page({
  data: {
    id: null, customer: null, activity: '', draft: '', note: '', channels, channel: 0,
    loading: true, opening: false, saving: false, canChat: false, notice: '', error: '', saved: false,
    history: [], historyLoading: true, historyError: '', contactError: '',
  },

  onLoad(query) {
    this.activityId = recordId(query.activity);
    this.setData({ id: recordId(query.id), canChat: canOpenChat() });
    if (openWorkspace(this)) this.load();
  },

  async load() {
    const id = this.data.id;
    if (!id) return this.setData({ loading: false, error: '客户档案不存在。' });
    this.setData({ loading: true, error: '' });
    try {
      const customer = await this.api(`customers/${id}/`);
      let activity = '';
      if (this.activityId) {
        const events = await this.api('campaigns/advisor-events/').catch(() => []);
        activity = events.find((row) => row.id === this.activityId && row.guests.some((guest) => guest.id === id))?.name || '';
      }
      this.setData({ customer: customerRow(customer), activity, draft: activity
        ? `您好，想和您确认一下「${activity}」的出席安排。您方便时请回复我，谢谢。`
        : '您好，我是您的 TASAKI 专属顾问。您近期有任何需要，欢迎随时联系我。' });
      this.loadHistory();
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ loading: false });
    }
  },

  async loadHistory() {
    const request = Symbol();
    this.historyRequest = request;
    this.setData({ historyLoading: true, historyError: '' });
    try {
      const { timeline } = await this.api(`customers/${this.data.id}/profile/`);
      if (this.historyRequest !== request) return;
      const history = timeline.filter(({ kind }) => kind === 'follow_up').map((entry, index) => ({
        key: `${entry.at}-${index}`,
        note: entry.title,
        detail: [labelDate(entry.at), channels.find(({ value }) => value === entry.meta?.channel)?.label,
          entry.meta?.handled_by].filter(Boolean).join(' · '),
      }));
      this.setData({ history, historyLoading: false });
    } catch (error) {
      if (this.historyRequest === request) this.setData({ historyLoading: false, historyError: error.message });
    }
  },

  editDraft(event) { this.setData({ draft: event.detail.value }); },
  editNote(event) { this.setData({ note: event.detail.value, saved: false }); },
  async chooseScript() {
    if (this.data.scripts) return this.setData({ scripts: null });
    try {
      const {scripts} = await this.api('ba/mini/scripts/?customer_id=' + this.data.id);
      this.setData({scripts});
    } catch (err) { wx.showToast({ title: err.message, icon: 'none' }); }
  },
  useScript(e) { this.setData({ draft: this.data.scripts[e.currentTarget.dataset.i].text, scripts: null }); },
  chooseChannel(event) { this.setData({ channel: Number(event.currentTarget.dataset.channel), saved: false }); },

  copy() {
    const data = this.data.draft.trim();
    if (!data) return;
    this.setData({ contactError: '' });
    wx.setClipboardData({ data, fail: () => this.setData({ contactError: '无法自动复制，请长按话术手动复制。' }) });
  },

  async chat() {
    if (!this.data.canChat || this.data.opening) return;
    this.setData({ opening: true, contactError: '', notice: '' });
    try {
      if (await openChat(this.data.id, this.data.customer.name)) this.setData({ notice: '沟通后可回来填写跟进结果。' });
    } catch (error) {
      this.setData({ contactError: error.message });
    } finally {
      this.setData({ opening: false });
    }
  },

  async save() {
    if (this.data.saving) return;
    const note = this.data.note.trim();
    if (!note) return this.setData({ error: '请填写沟通结果。' });
    const channel = channels[this.data.channel].value;
    this.setData({ saving: true, error: '', saved: false });
    try {
      if (this.submission?.channel !== channel || this.submission.note !== note) {
        this.submission = { channel, note, ...(!this.demoSession && { request_id: await requestId() }) };
      }
      await this.api(`customers/${this.data.id}/follow-ups/`, { data: this.submission });
      this.submission = null;
      this.setData({ note: '', saved: true });
      this.loadHistory();
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ saving: false });
    }
  },

  viewProfile() {
    const stack = getCurrentPages();
    if (stack[stack.length - 2]?.route === 'pages/customer/index') {
      wx.navigateBack();
    } else {
      wx.redirectTo({ url: `/pages/customer/index?id=${this.data.id}` });
    }
  },
});
