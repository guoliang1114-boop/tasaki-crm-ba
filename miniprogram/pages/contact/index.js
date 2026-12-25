const { board } = require('../../lib/tasks');
const { sections, switchSection } = require('../../lib/section-tabs');
const { openWorkspace } = require('../../lib/crm');
const { customerRow, eventDate, labelDate, recordId } = require('../../lib/presentation');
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
  switchSection,
  data: { sections,
    id: null, customer: null, activity: '', draft: '', note: '', channels, channel: 0,
    loading: true, opening: false, saving: false, canChat: false, notice: '', error: '', saved: false,
    scripts: [], scriptIndex: -1, scriptsLoading: false, scriptError: '',
    history: [], historyLoading: true, historyError: '', contactError: '',
  },

  onLoad(query) {
    const today = eventDate(new Date().toISOString()).slice(0, 10);
    const last = eventDate(new Date(Date.now() + 366 * 86400000).toISOString()).slice(0, 10);
    this.setData({ today, last, phoneTaskId: recordId(query.phoneTaskId), nextDate: '', nextNote: '' });
    const recordOnly = query.mode === 'record';
    if (recordOnly) wx.setNavigationBarTitle({ title: '记录跟进' });
    this.scene = query.scene || (query.channel === 'phone' ? 'booking' : 'event');
    this.activityId = recordId(query.activity);
    this.setData({ id: recordId(query.id), recordOnly, canChat: !recordOnly && canOpenChat(),
      channel: this.data.phoneTaskId || query.channel === 'phone' ? channels.findIndex(item => item.value === 'phone') : 0 });
    if (openWorkspace(this, () => this.onLoad(query))) {
      this.load();
      if (!this.demoSession && !this.data.phoneTaskId) {
        this.getOpenerEventChannel?.()?.on?.('phoneNotice', target => this.matchPhone(target));
      }
    }
  },

  onUnload() { this.left = true; },
  async matchPhone(target) {
    // 旧通知不含任务 ID，只允许同客户、同轮次、同邀请记录精确匹配。
    if (!target.round || !target.invitation_id || !target.event_id || this.data.saving || this.data.saved) return;
    this.setData({ matching: true, unmatched: false });
    try {
      let page = 1;
      while (!this.left) {
        const response = await board(this.api, { scope: 'open', kind: 'phone', page_size: 100, page });
        if (this.left) return;
        const hits = response.results.filter(({ target: t }) => t.customer_id === this.data.id
          && t.round === target.round && t.invitation_id === target.invitation_id && t.event_id === target.event_id);
        if (hits.length === 1 && recordId(hits[0].target.phone_task_id)) {
          this.setData({ phoneTaskId: hits[0].target.phone_task_id, channel: channels.findIndex(c => c.value === 'phone') });
          return;
        }
        if (hits.length || !response.results.length || !response.page_size || !(page * response.page_size < response.count)) break;
        page++;
      }
      if (!this.left) this.setData({ unmatched: true });
    } catch { if (!this.left) this.setData({ unmatched: true }); }
    finally { if (!this.left) this.setData({ matching: false }); }
  },
  nextDate(e) { this.setData({ nextDate: e.detail.value, saved: false }); this.guardDraft(); },
  nextNote(e) { this.setData({ nextNote: e.detail.value, saved: false }); this.guardDraft(); },
  clearNext() { this.setData({ nextDate: '', nextNote: '' }); this.guardDraft(); },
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
      if (!this.demoSession && !this.data.recordOnly) this.loadScripts();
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

  hasFollowDraft() {
    return Boolean(this.data.nextDate || this.data.note.trim() || (this.edited && this.data.draft.trim()));
  },
  guardDraft() {
    const guarded = this.hasFollowDraft();
    if (guarded === this.guarded) return;
    this.guarded = guarded;
    if (guarded) wx.enableAlertBeforeUnload?.({ message: '离开将丢失未保存的话术或跟进内容。' });
    else wx.disableAlertBeforeUnload?.();
  },
  editDraft(event) { this.edited = true; this.setData({ draft: event.detail.value }); this.guardDraft(); },
  editNote(event) { this.setData({ note: event.detail.value, saved: false }); this.guardDraft(); },
  openProfile() {
    wx.navigateTo({ url: '/pages/customer/index?id=' + this.data.id });
  },
  async loadScripts() {
    if (this.data.scriptsLoading) return;
    this.setData({ scriptsLoading: true, scriptError: '' });
    try {
      const { scripts } = await this.api('ba/mini/scripts/?customer_id=' + this.data.id);
      const scene = this.data.activity ? 'event' : this.scene;
      const name = { event: '活动邀约', booking: '预约确认', level: '等级礼遇' }[scene];
      let index = scripts.findIndex(item => item.scene === name);
      if (index < 0 && scene === 'event') index = scripts.findIndex(item => item.category === 'invitation');
      const changes = { scripts };
      const first = scripts[index]?.text;
      if (!this.edited && first && first.length <= 500) Object.assign(changes, { draft: first, scriptIndex: index });
      this.setData(changes);
    } catch (err) {
      this.setData({ scriptError: err.message || '话术加载失败' });
    } finally {
      this.setData({ scriptsLoading: false });
    }
  },
  useScript(e) {
    const index = Number(e.currentTarget.dataset.i);
    if (this.edited && this.data.draft.trim()) {
      this.setData({ proposed: { index, text: this.data.scripts[index].text } });
      return;
    }
    this.applyScript(index, false);
  },
  cancelScript() { this.setData({ proposed: null }); },
  acceptScript(event) {
    if (!this.data.proposed) return;
    this.applyScript(this.data.proposed.index, event.currentTarget.dataset.mode === 'append');
  },
  applyScript(index, append) {
    const text = this.data.scripts[index].text;
    const draft = append ? this.data.draft + '\n' + text : text;
    this.cancelScript();
    if (draft.length > 500) {
      this.setData({ contactError: '话术超过 500 字，已保留原文。' });
      return;
    }
    this.edited = append;
    this.setData({ draft, scriptIndex: index, contactError: '' });
    this.guardDraft();
  },
  chooseChannel(event) { if (this.data.phoneTaskId || this.data.matching) return; this.setData({ channel: Number(event.currentTarget.dataset.channel), saved: false }); },

  copy() {
    const data = this.data.draft.trim();
    if (!data) return;
    this.setData({ contactError: '' });
    wx.setClipboardData({ data, fail: () => this.setData({ contactError: '无法自动复制，请长按话术手动复制。' }) });
  },

  chat() {
    if (!this.data.canChat || this.data.opening || this.data.chatPreview) return;
    const message = this.data.draft.trim();
    if (!message) return this.launchChat('');
    this.setData({ chatPreview: message, contactError: '' });
  },
  cancelChat() { this.setData({ chatPreview: '' }); },
  confirmChat() {
    if (this.data.chatPreview) return this.launchChat(this.data.chatPreview);
  },
  async launchChat(message) {
    if (!this.data.canChat || this.data.opening) return;
    this.setData({ chatPreview: '', opening: true, contactError: '', notice: '' });
    try {
      if (message) {
        await new Promise((resolve, reject) => wx.setClipboardData({
          data: message, success: resolve,
          fail: () => reject(new Error('复制失败，尚未打开企微。请重试。')),
        }));
      }
      if (await openChat(this.data.id, this.data.customer.name)) this.setData({ notice: '沟通后可回来填写跟进结果。' });
    } catch (error) {
      this.setData({ contactError: error.message });
    } finally {
      this.setData({ opening: false });
    }
  },

  async save() {
    if (this.data.saving || this.data.matching) return;
    const note = this.data.note.trim();
    if (!note) return this.setData({ error: '请填写沟通结果。' });
    const channel = channels[this.data.channel].value;
    this.setData({ saving: true, error: '', saved: false });
    try {
      const fields = { channel, note };
      const { phoneTaskId, nextDate, nextNote } = this.data;
      if (!this.demoSession && phoneTaskId && channel === 'phone') fields.phone_task_id = phoneTaskId;
      if (!this.demoSession && nextDate) Object.assign(fields, { next_contact_on: nextDate, next_contact_note: nextNote.trim() });
      const key = JSON.stringify(fields);
      if (!this.submission || this.submissionKey !== key) {
        this.submission = { ...fields, ...(!this.demoSession && { request_id: await requestId() }) };
        this.submissionKey = key;
      }
      await this.api(`customers/${this.data.id}/follow-ups/`, { data: this.submission });
      this.submission = null;
      this.setData({ note: '', saved: true, phoneTaskId: null, nextDate: '', nextNote: '', unmatched: false });
      this.guardDraft();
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
