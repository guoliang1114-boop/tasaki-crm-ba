const { openWorkspace } = require('../../lib/crm');
const { customerRow, eventDate, inviteLabels, recordId } = require('../../lib/presentation');
const { registrationOptions, repliesClosed, seatConflict } = require('../../lib/activity-seats');

const activityPaths = { register: 'event-registration/', walk: 'walk-in/' };

Page({
  data: {
    activityMode: 'register', customer: null, term: '', page: 1, pages: 1,
    rows: [], previous: false, next: false, loading: true, searchError: '',
    activityBusy: false, events: null, chosenEvent: null, eventConsent: false,
    eventCount: 0, eventReason: '', eventError: '', eventMessage: '',
  },

  onLoad(query = {}) {
    if (!openWorkspace(this, () => this.onLoad(query))) return;
    const walk = query.mode === 'walk';
    this.eventId = recordId(query.eventId);
    this.invalidEvent = Boolean(query.eventId && !this.eventId);
    if (this.invalidEvent) {
      this.setData({ searchError: '当前场次无效，请返回活动页重试。', loading: false });
      return;
    }
    let eventName = query.eventName || '';
    try { eventName = decodeURIComponent(eventName); } catch {}
    this.setData({ activityMode: walk ? 'walk' : 'register', eventName });
    wx.setNavigationBarTitle({ title: walk ? '现场登记签到' : '代客报名' });
    const customerId = recordId(query.customerId);
    if (customerId && this.eventId && walk) return this.loadNamedCustomer(customerId);
    return this.loadCustomers();
  },
  async loadNamedCustomer(id) {
    try {
      const customer = await this.api('customers/' + id + '/');
      this.setData({ customer: customerRow(customer), loading: false, fixed: true });
      await this.loadActivityOptions();
    } catch (e) { this.setData({ searchError: e.message, loading: false }); }
  },

  onUnload() {
    clearTimeout(this.searchTimer);
    this.searchRequest = null;
  },

  search(event) {
    clearTimeout(this.searchTimer);
    this.searchRequest = null;
    this.setData({ term: event.detail.value, page: 1, loading: true, searchError: '' });
    this.searchTimer = setTimeout(() => this.loadCustomers(), 250);
  },

  turnPage(event) {
    if (this.data.loading) return;
    this.setData({ page: this.data.page + Number(event.currentTarget.dataset.delta) });
    return this.loadCustomers();
  },

  async loadCustomers() {
    if (!this.api || this.invalidEvent) return;
    clearTimeout(this.searchTimer);
    const request = this.searchRequest = Symbol();
    const { page, term } = this.data;
    this.setData({ loading: true, searchError: '' });
    try {
      const result = await this.api('customers/?lookup=name_or_tail&page=' + page + '&q=' + encodeURIComponent(term.trim()));
      if (request !== this.searchRequest) return;
      this.setData({
        rows: result.results.map(customerRow), pages: result.pages,
        previous: Boolean(result.previous), next: Boolean(result.next),
      });
    } catch (error) {
      if (request === this.searchRequest) this.setData({ searchError: error.message, rows: [], previous: false, next: false });
    } finally {
      if (request === this.searchRequest) this.setData({ loading: false });
    }
  },

  selectCustomer(event) {
    if (this.data.loading || this.data.customer) return;
    const customer = this.data.rows.find(row => row.id === Number(event.currentTarget.dataset.id));
    if (!customer) return;
    this.setData({ customer, eventMessage: '' });
    return this.loadActivityOptions();
  },

  hasDraft() {
    const { chosenEvent, eventCount, eventConsent, eventReason } = this.data;
    return Boolean(chosenEvent && (eventCount || eventConsent || eventReason.trim()));
  },

  guardDraft() {
    if (this.hasDraft() || this.submitting) wx.enableAlertBeforeUnload?.({ message: '当前活动操作尚未确认完成。' });
    else wx.disableAlertBeforeUnload?.();
  },

  async changeCustomer() {
    if (!this.data.customer || this.data.activityBusy) return;
    if (this.hasDraft()) {
      const answer = await wx.showModal({
        title: '放弃未提交的更改？', content: '更换客户会清空当前填写的内容。', confirmText: '更换客户',
      });
      if (!answer.confirm || this.data.activityBusy) return;
    }
    this.setData({
      customer: null, events: null, chosenEvent: null, eventCount: 0,
      eventConsent: false, eventReason: '', eventError: '', eventMessage: '',
    });
    this.guardDraft();
    return this.loadCustomers();
  },

  activityPath() { return 'ba/mini/customers/' + this.data.customer.id + '/' + activityPaths[this.data.activityMode]; },

  async loadActivityOptions() {
    if (this.data.activityBusy || !this.data.customer) return;
    this.setData({ activityBusy: true, eventError: '' });
    try {
      await this.refreshActivityOptions();
    } catch (error) {
      this.setData({ eventError: error.message });
    } finally {
      this.setData({ activityBusy: false });
      this.guardDraft();
    }
  },

  async refreshActivityOptions() {
    const walk = this.data.activityMode === 'walk';
    const results = await this.api(this.activityPath());
    const rows = this.eventId ? results.filter(row => row.id === this.eventId) : results;
    const confirmed = walk && rows.some(row => row.status === 'confirmed');
    const activities = confirmed ? await this.api('campaigns/advisor-events/').catch(() => []) : [];
    const events = rows.map(row => ({
      ...row, date: eventDate(row.starts_at), late: !walk && repliesClosed(row),
      reserved: activities.find(activity => activity.id === row.id)?.guests
        .find(guest => guest.id === this.data.customer.id)?.reserved ?? null,
      statusLabel: walk ? inviteLabels[row.status] || '' : '',
      disabled: (walk && row.status !== 'confirmed' && row.can_walk_in !== true && !this.demoSession) || row.status === 'attended' || (!row.remaining && row.status !== 'confirmed'),
      countOptions: !walk && repliesClosed(row) ? ['0 位'] : registrationOptions(row),
    }));
    const chosen = events.find(row => row.id === (this.data.chosenEvent?.id || this.eventId));
    this.setData({ events });
    if (this.data.chosenEvent) {
      if (!chosen || chosen.disabled) {
        this.setData({ chosenEvent: null, eventConsent: false, eventCount: 0 });
      } else if (this.data.eventCount >= chosen.countOptions.length || chosen.status !== this.data.chosenEvent.status) {
        this.setData({ chosenEvent: chosen, eventConsent: false, eventCount: 0 });
      } else this.setData({ chosenEvent: chosen });
    } else if (this.eventId && chosen && !chosen.disabled) {
      this.setData({ chosenEvent: chosen, eventCount: 0, eventConsent: false });
    }
  },

  async pickEvent(e) {
    const chosenEvent = this.data.events?.find(row => row.id === Number(e.currentTarget.dataset.id));
    if (!chosenEvent || chosenEvent.disabled || this.data.activityBusy ||
        chosenEvent.id === this.data.chosenEvent?.id) return;
    if (this.hasDraft()) {
      const answer = await wx.showModal({
        title: '放弃未提交的更改？', content: '切换场次会清空当前填写的内容。', confirmText: '切换场次',
      });
      if (!answer.confirm || this.data.activityBusy) return;
    }
    this.setData({ chosenEvent, eventConsent: false, eventCount: 0, eventReason: '', eventError: '', eventMessage: '' });
    this.guardDraft();
  },

  pickEventCount(e) { this.setData({ eventCount: Number(e.detail.value) }); this.guardDraft(); },
  editEventReason(e) { this.setData({ eventReason: e.detail.value }); this.guardDraft(); },
  consentEvent(e) { this.setData({ eventConsent: e.detail.value.length > 0 }); this.guardDraft(); },

  async registerEvent() {
    const { chosenEvent: event, activityMode, activityBusy, eventConsent, eventCount, customer } = this.data;
    if (!event || event.disabled || !eventConsent || activityBusy ||
        !Number.isInteger(eventCount) || !event.countOptions[eventCount]) return;
    const walk = activityMode === 'walk';
    const reason = this.data.eventReason.trim();
    const late = !walk && repliesClosed(event);
    const changedMind = !walk && event.status === 'declined';
    if ((late || changedMind) && !reason) {
      this.setData({ chosenEvent: { ...event, late },
        eventError: changedMind ? '请填写客户改意的原因。' : '已过回复截止时间，请填写补报名原因。' });
      return;
    }
    this.submitting = true;
    this.guardDraft();
    this.setData({ activityBusy: true, eventError: '', eventMessage: '' });
    try {
      if (!walk && !changedMind) {
        const available = await this.api(this.activityPath());
        const current = available.find(row => row.id === event.id);
        if (current?.status === 'declined') {
          this.setData({ chosenEvent: { ...event, ...current, late: repliesClosed(current),
              countOptions: registrationOptions(current), disabled: !current.remaining },
            eventConsent: false, eventCount: 0, eventError: '来宾已婉拒，请重新确认客户意愿并填写原因。' });
          return;
        }
      }
      const result = await this.api(this.activityPath(), {
        data: { event_id: event.id, consent: true, companion_count: eventCount, ...((late || changedMind) && { reason }) },
      });
      if (result?.event !== event.id || result.status !== (walk ? 'attended' : 'confirmed')) {
        throw new Error('未收到有效的操作结果，请刷新活动后核对。');
      }
      const action = walk ? (result.registered ? '已完成现场登记签到' : '已完成代客签到')
        : (result.created ? (result.late || late ? '补报名成功' : '代客报名成功') : '报名已确认');
      this.setData({
        events: null, chosenEvent: null, eventConsent: false, eventCount: 0, eventReason: '',
        eventMessage: action + ' · ' + customer.name + (result.companion_count ? ' · 携伴 ' + result.companion_count + ' 位' : ''),
      });
      try {
        await this.refreshActivityOptions();
      } catch (error) {
        this.setData({ eventError: error.message });
      }
    } catch (error) {
      if (error.status === 404 || error.status === 403) {
        this.setData({ events: null, chosenEvent: null, eventConsent: false, eventCount: 0, eventReason: '',
          eventError: '当前客户或活动已不可见，请重新选择客户核对。' });
      } else if (error.code === 'late_reason_required') {
        this.setData({ chosenEvent: { ...event, late: true }, eventError: '已过回复截止时间，请填写补报名原因。' });
      } else if (seatConflict(error) || ['reserve_closed','already_checked_in', 'registration_closed', 'walk_in_unavailable', 'rsvp_locked'].includes(error.code)) {
        try {
          await this.refreshActivityOptions();
          this.setData({ eventConsent: false, eventError: seatConflict(error) ? '席位已变化，已刷新可用名额。请核对人数后重试。' : error.message });
        } catch {
          this.setData({ eventError: error.message + ' 暂时无法刷新场次，请重新加载。', events: null, chosenEvent: null });
        }
      } else this.setData({ eventError: error.message || '提交失败，请重试。' });
    } finally {
      this.submitting = false;
      this.setData({ activityBusy: false });
      this.guardDraft();
    }
  },
});
