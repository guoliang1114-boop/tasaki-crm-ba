const { openWorkspace } = require('../../lib/crm');
const { eventDate, recordId } = require('../../lib/presentation');
const { eventAvailability, eventGuest } = require('../../lib/event-presentation');
const { eventChangeOptions, registrationOptions, repliesClosed, seatConflict } = require('../../lib/activity-seats');

const { openChat } = require('../../lib/wecom');
const { storeZone, localDate } = require('../../lib/event-presentation');
const { schedule, preview, reasons, reminderError } = require('../../lib/event-reminders');
const registerable = ['invited', 'tentative', 'declined'];
const defaultForm = { count: 0, names: [], reason: '', consent: false };

Page({
  data: { guest: null, activity: null, loading: true, busy: false, error: '', form: '',
    options: null, ...defaultForm },

  onLoad(query = {}) {
    this.quick = query.action;
    this.eventId = recordId(query.eventId);
    this.guestId = recordId(query.guestId);
  },

  onShow() {
    if (openWorkspace(this) && !this.data.form && !this.data.busy) return this.load();
  },

  onUnload() { this.left = true; },

  onPullDownRefresh() {
    const refresh = this.data.form || this.data.busy ? Promise.resolve() : this.load();
    return refresh.finally(() => wx.stopPullDownRefresh());
  },

  async load() {
    if (this.loadingGuest) return;
    if (!this.eventId || !this.guestId) {
      this.setData({ loading: false, error: '找不到该活动来宾。' });
      return;
    }
    this.loadingGuest = true;
    this.setData({ loading: true, error: '' });
    try {
      const rows = await this.api('campaigns/advisor-events/');
      const activity = rows.find(row => row.id === this.eventId);
      const rawGuest = activity?.guests.find(row => row.id === this.guestId);
      if (!rawGuest) {
        this.setData({ activity: null, guest: null, error: '该场次或来宾已不可查看。' });
        return;
      }
      const guest = eventGuest(rawGuest, activity);
      const { guests, ...summary } = activity;
      activity.zone = await storeZone(this);
      const phase = eventAvailability(activity);
      this.setData({
        loading: false,
        activity: { ...summary, zone: activity.zone, ...phase, date: localDate(activity.starts_at, activity.zone), registrationLabel: '代客报名' },
        guest: { ...guest, checked: localDate(guest.checked_in_at, activity.zone),
          canWalk: phase.canCheckIn && guest.can_walk_in === true,
          canFollow: phase.phase === "ended" && ["attended","no_show"].includes(guest.status),
          canReply: phase.canCancel && !guest.origin && ["invited","tentative"].includes(guest.status),
          canRegister: !guest.origin && !guest.host && phase.canCancel && registerable.includes(guest.status),
          canCheckIn: phase.canCheckIn && (guest.attendance
            ? guest.status === 'confirmed' || (guest.status === 'attended' && guest.attendance.status === 'partial')
            : !guest.host && guest.status === 'confirmed'),
          canCancel: phase.canCancel && guest.status === 'confirmed',
          canEdit: phase.canCancel && !repliesClosed(activity) && guest.canEditCompanions },
      });
      const quick = this.quick;
      this.quick = null;
      if (quick === 'check-in') this.openConfirmation({ currentTarget: { dataset: { action: quick } } });
      if (quick === 'register') await this.openRegistration();
      this.setData({ remindInfo: '', followHistory: [], historyError: '' });
      if (phase.canRemind && guest.status === 'invited') {
        this.setData({ remindInfo: schedule(activity.reminder, activity.zone) });
        try {
          const plan = await preview(this.api, activity.id, [guest]);
          if (plan.excluded.length) this.setData({ remindInfo: schedule(plan, activity.zone) + ' · ' + (reasons[plan.excluded[0].reason] || '暂不可提醒') });
        } catch (error) { this.setData({ remindInfo: reminderError(error) }); }
      }
      if (this.data.guest.canFollow) {
        try {
          const profile = await this.api('customers/' + this.guestId + '/profile/');
          this.setData({ followHistory: profile.timeline.filter(row => row.kind === 'follow_up').map(row => ({ title: row.title, date: localDate(row.at, activity.zone) })) });
        } catch { this.setData({ historyError: '客户跟进记录暂不可用，点此刷新' }); }
      }
    } catch (error) {
      this.setData({ activity: null, guest: null, error: error.message || '加载失败，请重试。' });
    } finally {
      this.loadingGuest = false;
      this.setData({ loading: false });
    }
  },

  namesChanged() {
    const { form, activity, guest, names } = this.data;
    if (activity?.companion_mode !== 'named') return false;
    if (form === 'register') return names.some(name => name.trim());
    return form === 'companions' && (guest?.companion_names || []).join('\n') !== names.join('\n');
  },

  guardDraft() {
    const { form, options, count, consent, reason, busy } = this.data;
    if (busy || (form && (consent || reason.trim() || this.namesChanged() || count !== (form === 'companions' ? options?.reserved : 0)))) {
      wx.enableAlertBeforeUnload?.({ message: '当前活动操作尚未完成。' });
    } else wx.disableAlertBeforeUnload?.();
  },

  async closeForm() {
    const { busy, form, options, count, consent, reason } = this.data;
    if (busy || !form) return;
    if (consent || reason.trim() || this.namesChanged() || count !== (form === 'companions' ? options?.reserved : 0)) {
      const answer = await wx.showModal({ title: '放弃未提交的更改？', confirmText: '放弃更改' });
      if (!answer.confirm) return;
    }
    this.setData({ form: '', options: null, error: '', ...defaultForm });
    this.guardDraft();
  },

  async chat() {
    if (this.data.busy) return;
    this.setData({ busy: true });
    try { await openChat(this.guestId, this.data.guest.name, { selectUnlinked: false }); }
    catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  reply(e) {
    if (this.data.guest.canReply) this.setData({ form: e.currentTarget.dataset.action, ...defaultForm, error: '' });
  },
  async saveReply() {
    const { busy, guest, consent, form, reason } = this.data;
    if (busy || !guest.canReply || !consent || !['tentative','declined'].includes(form)) return;
    this.setData({ busy: true, error: '' });
    try {
      const result = await this.api('ba/mini/customers/' + this.guestId + '/event-reply/', { data: { event_id: this.eventId, status: form, reason: reason.trim() } });
      if (result.event !== this.eventId || result.status !== form) throw Error('请刷新核对客户回复');
      this.finish('已记录回复');
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  registrationPath() { return 'ba/mini/customers/' + this.guestId + '/event-registration/'; },

  async getRegistration() {
    const rows = await this.api(this.registrationPath());
    const event = rows.find(row => row.id === this.eventId);
    if (!event) throw new Error('当前来宾无法办理本场报名，请核对报名资格或活动时间。');
    if (!(event.remaining > 0)) throw new Error('本场名额已满。');
    return { ...event, counts: repliesClosed(event) ? ['0 位'] : registrationOptions(event), late: repliesClosed(event),
      changedMind: event.status === 'declined' || this.data.guest.status === 'declined' };
  },

  async openRegistration() {
    const { guest, activity, busy, loading, form } = this.data;
    if (!guest?.canRegister || busy || loading || (form && form !== 'register')) return;
    if (!eventAvailability(activity).canCancel) {
      await this.load();
      return;
    }
    this.setData({ form: 'register', busy: true, options: null, error: '', ...defaultForm });
    try {
      this.setData({ options: await this.getRegistration() });
    } catch (error) {
      this.setData({ error: error.message });
    } finally {
      this.setData({ busy: false });
      this.guardDraft();
    }
  },

  pickCount(event) {
    const count = Number(event.detail.value);
    this.setData({ count, names: Array.from({ length: count }, (_, i) => this.data.names[i] || '') });
    this.guardDraft();
  },
  editName(event) {
    this.setData({ ['names[' + event.currentTarget.dataset.index + ']']: event.detail.value });
    this.guardDraft();
  },
  companionFields() {
    const mode = this.data.activity.companion_mode;
    if (!mode || mode === 'legacy') return {};
    const names = this.data.names.map(name => name.trim());
    if (mode === 'named' && (names.length !== this.data.count || names.some(name => !name))) {
      throw new Error('请填写每位同行人的姓名。');
    }
    return { companion_mode: mode, ...(mode === 'named' && { companion_names: names }) };
  },
  chooseAttendanceCount(event) {
    this.setData({ 'attendanceDraft.index': Number(event.detail.value) });
  },
  chooseAttendanceNames(event) {
    this.setData({ 'attendanceDraft.selected': event.detail.value.map(Number) });
  },
  async friendInvitation(event) {
    const { activity, guest, busy } = this.data;
    if (busy || activity.companion_mode !== 'self_signup' || !guest?.reserved) return;
    const withdraw = event.currentTarget.dataset.action === 'withdraw';
    const answer = await wx.showModal({ title: withdraw ? '撤回好友邀请？' : '客户已同意代发邀请？' });
    if (!answer.confirm) return;
    this.setData({ busy: true, error: '' });
    try {
      const result = await this.api('ba/mini/customers/' + this.guestId + '/friend-code/', {
        data: { event_id: this.eventId, consent: true, ...(withdraw && { action: 'withdraw' }) },
      });
      let image = '';
      if (!withdraw && result.image?.startsWith('data:image/png;base64,')) {
        image = wx.env.USER_DATA_PATH + '/event-invite-' + this.eventId + '-' + this.guestId + '.png';
        wx.getFileSystemManager().writeFileSync(image, result.image.split(',')[1], 'base64');
      }
      this.setData({ friendImage: image, friendReady: !withdraw });
      if (!withdraw && !result.image) this.setData({ error: '暂时无法生成邀请二维码，请重试。' });
    } catch (error) { this.setData({ error: error.message }); }
    finally { this.setData({ busy: false }); }
  },
  showFriendCode() {
    const image = this.data.friendImage;
    if (image) wx.previewImage({ current: image, urls: [image] });
  },
  editReason(event) { this.setData({ reason: event.detail.value }); this.guardDraft(); },
  confirmConsent(event) { this.setData({ consent: event.detail.value.length > 0 }); this.guardDraft(); },

  async saveRegistration() {
    const { form, busy, consent, count, reason, options, activity } = this.data;
    if (form !== 'register' || busy || !consent || !options || !Number.isInteger(count) || !options.counts[count]) return;
    if (!eventAvailability(activity).canCancel) {
      this.setData({ form: '', options: null, ...defaultForm });
      this.guardDraft();
      await this.load();
      return;
    }
    const note = reason.trim();
    const late = repliesClosed(options) || repliesClosed(activity);
    if ((late || options.changedMind) && !note) {
      this.setData({ options: { ...options, late }, error: options.changedMind ? '请填写客户改意的原因。' : '请填写补报名原因。' });
      return;
    }
    this.setData({ busy: true, error: '' });
    this.guardDraft();
    try {
      const current = await this.getRegistration();
      if ((current.changedMind && !options.changedMind) || !current.counts[count]) {
        this.setData({ options: current, consent: false, count: current.counts[count] ? count : 0,
          error: current.changedMind && !options.changedMind ? '来宾已婉拒，请重新确认客户意愿。' : '席位已变化，请重新核对携伴人数。' });
        return;
      }
      if (current.late && !note) {
        this.setData({ options: current, error: '已过回复截止时间，请填写补报名原因。' });
        return;
      }
      const result = await this.api(this.registrationPath(), { data: {
        event_id: this.eventId, consent: true, companion_count: count, ...this.companionFields(), ...(note && { reason: note }),
      } });
      if (result?.event !== this.eventId || result.status !== 'confirmed') {
        throw new Error('未收到有效的报名结果，请刷新名单后核对。');
      }
      this.finish(result.late || late ? '补报名成功' : '报名成功');
    } catch (error) {
      if (error.code === 'late_reason_required') {
        this.setData({ options: { ...options, late: true }, error: '已过回复截止时间，请填写补报名原因。' });
      } else if (seatConflict(error) || error.code === 'reserve_closed') {
        try {
          this.setData({ options: await this.getRegistration(), consent: false, count: 0,
            error: '席位已变化，请重新核对携伴人数。' });
        } catch (refreshError) {
          this.setData({ options: null, error: refreshError.message });
        }
      } else this.setData({ error: error.message || '报名失败，请重试。' });
    } finally {
      this.setData({ busy: false });
      if (!this.left) this.guardDraft();
    }
  },

  openCompanions() {
    const { guest, activity, loading, busy, form } = this.data;
    if (form || loading || busy || !guest?.canEdit || !eventAvailability(activity).canCancel) return;
    const options = eventChangeOptions(activity, guest);
    if (options) this.setData({ form: 'companions', options: { ...options, reserved: guest.reserved, late: repliesClosed(activity) },
      ...defaultForm, count: guest.reserved, names: guest.companion_names || [], error: '' });
  },

  async saveCompanions() {
    const { form, busy, consent, count, reason, options, activity } = this.data;
    if (form !== 'companions' || busy || !consent || !options?.options[count] || (count === options.reserved && activity.companion_mode !== 'named')) return;
    if (!eventAvailability(activity).canCancel) {
      this.setData({ form: '', options: null, ...defaultForm });
      this.guardDraft();
      await this.load();
      return;
    }
    const late = options.late || repliesClosed(activity);
    const note = reason.trim();
    if (late && !note) {
      this.setData({ options: { ...options, late }, error: '已过回复截止时间，请填写修改原因。' });
      return;
    }
    this.setData({ busy: true, error: '' });
    this.guardDraft();
    try {
      const result = await this.api(this.registrationPath(), { data: {
        event_id: this.eventId, consent: true, companion_count: count, ...this.companionFields(), ...(late && { reason: note }),
      } });
      if (result?.event !== this.eventId || result.status !== 'confirmed' || result.companion_count !== count) {
        throw new Error('未收到有效的修改结果，请刷新名单后核对。');
      }
      this.finish('携伴人数已更新');
    } catch (error) {
      if (error.code === 'late_reason_required') {
        this.setData({ options: { ...options, late: true }, error: '已过回复截止时间，请填写修改原因。' });
      } else if ([403, 404].includes(error.status) || seatConflict(error) ||
          ['registration_closed', 'rsvp_locked', 'invalid_invitee'].includes(error.code)) {
        await this.load();
        this.setData({ form: '', options: null, ...defaultForm, error: error.message + ' 请核对最新报名。' });
      } else this.setData({ error: error.message || '修改失败，请重试。' });
    } finally {
      this.setData({ busy: false });
      if (!this.left) this.guardDraft();
    }
  },

  openConfirmation(event) {
    const { action } = event.currentTarget.dataset;
    const { guest, busy, loading, form } = this.data;
    if (form || busy || loading || !guest) return;
    if ((action === 'check-in' && guest.canCheckIn) || (action === 'cancel' && guest.canCancel)) {
      const attendance = guest.attendance;
      const mode = this.data.activity.companion_mode;
      const minimum = attendance?.anonymous_total || 0;
      this.setData({ form: action, ...defaultForm, error: '', attendanceDraft:
        action === 'check-in' && attendance?.reserved && ['anonymous', 'named'].includes(mode)
          ? { ...attendance, mode, choices: Array.from({ length: attendance.reserved - minimum + 1 }, (_, i) => minimum + i),
              index: 0, selected: [] } : null });

    }
  },

  async submitConfirmation() {
    const { form, guest, activity, busy } = this.data;
    const checkIn = form === 'check-in';
    if (busy || !guest || !this.data.consent || !['check-in', 'cancel'].includes(form)) return;
    const phase = eventAvailability(activity);
    if (checkIn ? !guest.canCheckIn || !phase.canCheckIn : !guest.canCancel || !phase.canCancel) {
      this.setData({ form: '' });
      await this.load();
      return;
    }
    this.setData({ busy: true, error: '' });
    this.guardDraft();
    try {
      if (checkIn && this.demoSession) this.demoSession.checkIn(this.eventId, this.guestId);
      else {
        const route = checkIn ? 'check-in/' : 'event-registration/cancel/';
        const draft = this.data.attendanceDraft;
        const selection = !draft ? {} : draft.mode === 'named' ? { named_indices: draft.selected } :
          { anonymous_total: draft.choices[draft.index] };
        const endpoint = checkIn && guest.invitation_id && guest.attendance
          ? 'ba/mini/events/' + this.eventId + '/participants/' + guest.invitation_id + '/check-in/'
          : 'ba/mini/customers/' + this.guestId + '/' + route;
        const result = await this.api(endpoint, { data: { event_id: this.eventId, ...selection } });
        if (result?.event !== this.eventId || result.status !== (checkIn ? 'attended' : 'declined')) {
          throw new Error('未收到有效的操作结果，请刷新名单后核对。');
        }
      }
      this.finish(checkIn ? '已签到' : '已取消报名');
    } catch (error) {
      this.setData({ error: error.message || '操作失败，请重试。' });
    } finally {
      this.setData({ busy: false });
      if (!this.left) this.guardDraft();
    }
  },

  finish(title) {
    if (this.left) return;
    this.setData({ busy: false, form: '', options: null, ...defaultForm });
    this.guardDraft();
    wx.showToast?.({ title, icon: 'success' });
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/events/index' }) });
  },
});
