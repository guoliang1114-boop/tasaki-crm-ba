const { openWorkspace } = require('../../lib/crm');
const { recordId } = require('../../lib/presentation');
const { takeEventSelection } = require('../../lib/event-navigation');
const { eventAvailability, localDate, storeZone, defaultIndex, roster, guestRow } = require('../../lib/event-presentation');
const { preview, schedule, taskLabels, reminderError, taskUrl } = require('../../lib/event-reminders');

const pageSize = 10;
const rosterStatus = tab => ({ waiting: 'confirmed', confirmed: 'confirmed_or_attended' })[tab] || tab;
const statusParam = tab => tab === 'all' ? '' : '&status=' + encodeURIComponent(rosterStatus(tab));
function scan() {
  return new Promise((resolve, reject) => wx.scanCode({ onlyFromCamera: true, scanType: ['qrCode'], success: resolve, fail: reject }));
}

Page({
  data: { activityChoices: [], selected: null, operations: '', index: 0, tabs: [], tabCounts: {}, tab: 'all', term: '',
    searchDraft: '', visible: [], scanning: false, loading: true, error: '', notice: '' },

  onLoad(query = {}) { this.requestedId = query.eventId ? recordId(query.eventId) || -1 : null; },
  onHide() { this.cancelPreview(); },
  onUnload() { this.cancelPreview(); this.rosterKey = null; this.inviteCounts = null; clearTimeout(this.rosterTimer); },
  onShow() { if (openWorkspace(this) && !this.data.scanning) return this.load(); },
  onPullDownRefresh() {
    if (this.data.scanning) wx.stopPullDownRefresh();
    else this.load().finally(() => wx.stopPullDownRefresh());
  },
  onReachBottom() {
    if (!this.data.rosterError) return this.loadMore();
  },
  loadMore() {
    if (this.data.loading || this.data.scanning || this.data.operations || this.data.attendanceDraft) return;
    if (this.data.selected?.paged) {
      if (this.rosterNext && !this.data.rosterLoading) return this.loadRoster(this.rosterPage + 1);
      return;
    }
    if (this.data.visible.length < this.data.total) this.renderRows(this.data.visible.length + pageSize);
  },
  renderRows(limit) {
    const { selected } = this.data;
    this.setData({ rosterMore: limit < this.matches.length, visible: this.matches.slice(0, limit).map(row => guestRow(row, selected.phase)) });
  },
  selectEvent(event) {
    const index = Number(event.detail.value);
    if (this.data.scanning || this.data.loading) return;
    if (!Number.isInteger(index) || index < 0 || index >= this.activities.length) return;
    if (index === this.data.index && this.data.selected) return;
    this.setData({ tab: 'all', term: '', searchDraft: '', notice: '', error: '' });
    this.showEvent(index);
    wx.pageScrollTo?.({ scrollTop: 0, duration: 0 });
  },
  selectTab(event) {
    const tab = event.currentTarget.dataset.id;
    if (tab === this.data.tab || this.data.scanning || this.data.loading) return;
    if (tab === 'rate') return this.showOperations('rate');
    this.setData({ tab });
    return this.showEvent(this.data.index);
  },
  editSearch(e) { this.setData({ searchDraft: e.detail.value }); },
  search(e) {
    if (this.data.scanning || this.data.loading) return;
    const term = (e?.detail?.value ?? this.data.searchDraft).trim();
    this.setData({ term, searchDraft: term });
    return this.showEvent(this.data.index, false, true);
  },
  showEvent(index, preserve = false, typing = false) {
    this.cancelPreview();
    clearTimeout(this.rosterTimer);
    this.rosterKey = null;
    const event = this.activities[index];
    if (!event) {
      this.matches = [];
      this.inviteCounts = null;
      this.setData({ index: -1, selected: null, total: 0, visible: [], operations: '' });
      return;
    }
    const { matches, tab, tabs, ...state } = roster(event, this.data.tab, this.data.term);
    this.matches = matches;
    const { guests, ...info } = event;
    const managedRoster = Boolean(event.companion_mode && event.companion_mode !== 'legacy');
    const paged = !Array.isArray(guests);
    const selected = { ...info, ...state, managedRoster, paged };
    const query = this.data.term.trim();
    const remoteCounts = state.phase === 'invite' && paged &&
      (managedRoster || query || !event.counts || event.guest_count == null);
    if (!remoteCounts) this.inviteCounts = null;
    else if (this.inviteCounts?.event !== event || this.inviteCounts.query !== query) {
      this.inviteCounts = { event, query };
    }
    const task = event.reminder?.latest_task;
    const remind = tab === 'invited' && state.canRemind && matches.length > 0 && !this.demoSession;
    const limit = preserve ? Math.max(pageSize, this.data.visible.length) : pageSize;
    this.setData({ index, selected, tab, tabs, total: matches.length, remind, planError: '', planReady: false,
      tabCounts: remoteCounts ? this.inviteCounts.values || {} : Object.fromEntries(tabs.map(item => [item.id, item.count])),
      tabCountError: Boolean(this.inviteCounts?.error),
      taskText: task ? (taskLabels[task.status] || '待核实') + ' · ' + task.total + ' 人' : '',
      nextTime: schedule(event.reminder, event.zone), quiet: '', eligible: 0 });
    if (paged) {
      const depth = preserve ? this.returnRosterPage || 1 : 1;
      this.returnRosterPage = null;
      this.remoteMatches = [];
      this.rosterNext = false;
      this.setData({ ...(depth === 1 && { visible: [], total: 0 }), rosterLoading: true, rosterError: '', ...(!preserve && !typing && { rosterKind: 'registration' }) });
      if (typing) this.rosterTimer = setTimeout(() => this.loadRoster(), 250);
      else return this.loadRoster(1, depth);
    } else this.renderRows(limit);
    if (remind) this.timer = setTimeout(() => this.loadPlan(), typing ? 320 : 0);
  },
  changeRosterKind(event) {
    clearTimeout(this.rosterTimer);
    this.cancelPreview();
    this.rosterNext = false;
    this.remoteMatches = [];
    this.setData({ rosterKind: event.currentTarget.dataset.kind, visible: [], total: 0, rosterLoading: true,
      remind: false, planReady: false });
    return this.loadRoster();
  },
  async loadRoster(page = 1, depth = 1) {
    const { selected, rosterKind, tab, term } = this.data;
    if (!selected?.paged) return;
    const kind = selected.managedRoster && rosterKind === 'walk_in' ? 'walk_in' : 'registration';
    const key = this.rosterKey = Symbol();
    const filter = kind === 'registration' ? statusParam(tab) : '';
    this.setData({ rosterLoading: true, rosterError: '' });
    try {
      const path = selected.managedRoster
        ? 'ba/mini/events/' + selected.id + '/participants/?kind=' + kind
        : 'campaigns/advisor-events/?event_id=' + selected.id;
      const first = page === 1;
      const fetchPage = number => this.api(path + '&page=' + number + '&page_size=' + pageSize +
        '&q=' + encodeURIComponent(term.trim()) + filter);
      let result = await fetchPage(page);
      if (key !== this.rosterKey) return;
      let rows = result.results;
      while (page < depth && (result.has_next ?? result.next)) {
        page += 1;
        result = await fetchPage(page);
        if (key !== this.rosterKey) return;
        rows = rows.concat(result.results);
      }
      if (kind === 'walk_in') {
        rows = rows.map(row => ({ ...row, name: row.name || (row.host ? '临时携伴' : '现场访客'),
          label: (row.origin === 'exception' ? '例外到场' : '临时到场') + ' · ' + row.count + ' 人',
          initial: '到', quick: '' }));
      } else if (selected.managedRoster) {
        rows = rows.map(row => ({ ...row, id: row.customer_id, brought_by: row.host, reserved: row.remaining_reserved }));
      }
      const seen = new Set(first ? [] : this.remoteMatches.map(row => row.id));
      rows = rows.filter(row => {
        if (seen.has(row.id)) return false;
        seen.add(row.id);
        return true;
      });
      const offset = first ? 0 : this.remoteMatches.length;
      this.remoteMatches = first ? rows : this.remoteMatches.concat(rows);
      this.rosterPage = page;
      this.rosterNext = result.has_next ?? Boolean(result.next);
      const changes = { rosterMore: this.rosterNext, total: result.count, 'selected.remaining': result.remaining };
      if (selected.managedRoster) {
        changes['selected.attended'] = result.attended;
        changes['selected.can_walk_in'] = result.can_walk_in;
      }
      const visible = kind === 'walk_in' ? rows : rows.map(row => guestRow(row, selected.phase));
      if (first) changes.visible = visible;
      else visible.forEach((row, index) => { changes['visible[' + (offset + index) + ']'] = row; });
      this.setData(changes);
      if (first && kind === 'registration' && this.inviteCounts) {
        const counts = this.inviteCounts;
        counts.path = path;
        counts.current = { tab, count: result.count };
        this.loadInviteCounts();
      }
      if (first && kind === 'registration' && tab === 'invited' && selected.canRemind &&
          result.count > 0 && !this.demoSession) {
        this.setData({ remind: true });
        return this.loadPlan();
      }
    } catch (error) {
      if (key !== this.rosterKey) return;
      if (depth > 1 || [401, 403].includes(error.status)) {
        this.remoteMatches = [];
        this.rosterNext = false;
        this.setData({ visible: [], total: 0, rosterMore: false });
      }
      this.setData({ rosterError: error.message || '加载名单失败，请重试。' });
    } finally {
      if (key === this.rosterKey) this.setData({ rosterLoading: false });
    }
  },
  retryRoster() { if (!this.data.rosterLoading) return this.loadRoster(); },
  async loadInviteCounts() {
    const scope = this.inviteCounts;
    if (!scope?.path || scope.loading || scope.values) return;
    scope.loading = true;
    scope.error = false;
    this.setData({ tabCountError: false });
    const { tab, count } = scope.current;
    const path = scope.path + '&page=1&page_size=1&q=' + encodeURIComponent(scope.query);
    try {
      const totals = await Promise.all(this.data.tabs.map(async ({ id }) => {
        const total = id === tab ? count : (await this.api(path + statusParam(id))).count;
        if (!Number.isSafeInteger(total) || total < 0) throw new Error('Invalid roster count');
        return [id, total];
      }));
      if (this.inviteCounts !== scope) return;
      scope.values = Object.fromEntries(totals);
      this.setData({ tabCounts: scope.values });
    } catch {
      if (this.inviteCounts !== scope) return;
      scope.error = true;
      this.setData({ tabCountError: true });
    } finally {
      scope.loading = false;
    }
  },
  cancelPreview() {
    clearTimeout(this.timer);
    this.previewKey = null;
    this.plan = null;
  },
  async loadPlan() {
    if (!this.data.remind || !this.data.selected) return;
    this.cancelPreview();
    const key = this.previewKey = Symbol();
    this.setData({ planError: '', planReady: false });
    try {
      const { selected, term } = this.data;
      const plan = await preview(this.api, selected.id, selected.paged ? null : this.matches, term);
      if (this.previewKey !== key) return;
      this.plan = plan;
      this.setData({ planReady: true, reminderCount: plan.candidate_count, eligible: plan.eligible_count, nextTime: schedule(plan, this.zone),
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
      filtered: selected.paged, candidates: this.plan.candidates || this.matches.map(({ id, name }) => ({ id, name })) };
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
    clearTimeout(this.rosterTimer);
    this.rosterKey = null;
    this.inviteCounts = null;
    this.cancelPreview();
    const selectedId = this.data.selected?.id;
    this.setData({ loading: true, error: '' });
    try {
      const [rows, zone] = await Promise.all([this.api(this.demoSession ? 'campaigns/advisor-events/' : 'campaigns/advisor-events/?roster=summary'), storeZone(this)]);
      this.activities = rows.map(event => ({ ...event, zone, date: localDate(event.starts_at, zone),
        cutoff: event.reply_by ? localDate(event.reply_by, zone) : '' }));
      const activityChoices = this.activities.map(event => event.name + ' · ' + event.date.slice(5));
      const previousExists = this.activities.some(event => event.id === selectedId);
      const id = this.requestedId || (previousExists ? selectedId : null);
      const index = id ? this.activities.findIndex(event => event.id === id) : defaultIndex(this.activities);
      const preserve = !this.requestedId && previousExists && index >= 0;
      this.requestedId = null;
      this.setData({ activityChoices, ...(preserve ? {} : { tab: 'all', term: '', searchDraft: '', operations: '',
        notice: id && index < 0 ? '该活动当前不可查看。请重新选择活动。' : '' }) });
      await this.showEvent(index, preserve);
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
    if (selected?.managedRoster && this.data.rosterKind === 'walk_in') return;
    const found = selected?.paged ? this.remoteMatches : this.matches;
    const guest = found?.find(row => row.id === Number(event.currentTarget.dataset.id));
    if (!guest || !selected || loading || scanning) return;
    const quick = event.currentTarget.dataset.quick;
    const mode = quick && guestRow(guest, selected.phase).quick === quick ? '&action=' + quick : '';
    wx.navigateTo({
      success: () => { this.returnRosterPage = this.rosterPage; },
      url: '/pages/event-guest/index?eventId=' + selected.id + '&guestId=' + guest.id + mode,
      fail: () => this.setData({ error: '暂时无法打开参与详情，请重试。' }),
    });
  },

  showOperations(mode) {
    if (this.data.scanning || this.data.loading) return;
    if (mode === 'current' && (!this.data.selected || !eventAvailability(this.data.selected).canCheckIn)) return;
    if (this.activities && !this.data.selected?.paged) this.showEvent(this.data.index);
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
    const managed = scope?.companion_mode && scope.companion_mode !== 'legacy';
    if (walk && managed && !scope.can_walk_in) {
      this.closeOperations();
      this.setData({ notice: '请联系本场活动负责人办理现场登记。' });
      return;
    }
    const mode = walk ? managed ? 'lead-walk' : 'walk' : 'register';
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
      this.setData({ tab: 'attended', notice: '已确认的示例客户均已签到。' });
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
      if (!/cancel/i.test(error.errMsg || '')) this.setData({ error: error.message || '无法选择示例客户，请重试。' });
    } finally {
      this.setData({ scanning: false });
    }
  },

  closeAttendance() {
    if (!this.data.scanning) this.setData({ attendanceDraft: null });
  },
  chooseAttendanceCount(event) {
    this.setData({ 'attendanceDraft.index': Number(event.detail.value) });
  },
  chooseAttendanceNames(event) {
    this.setData({ 'attendanceDraft.selected': event.detail.value.map(Number) });
  },
  async confirmAttendance() {
    const draft = this.data.attendanceDraft;
    if (!draft || this.data.scanning) return;
    this.setData({ scanning: true, error: '', attendanceError: '' });
    try {
      const selection = draft.mode === 'named' && draft.reserved ? { named_indices: draft.selected } :
        draft.mode === 'anonymous' && draft.reserved ? { anonymous_total: draft.choices[draft.index] } : {};
      const result = await this.api('customer/check-in/redeem/', { data: {
        token: draft.token, event_id: draft.eventId, confirm: true, ...selection,
      } });
      if (result.event !== draft.eventId || result.status !== 'attended') throw new Error('未收到有效的签到结果。');
      this.setData({ attendanceDraft: null, notice: '签到成功。' });
      await this.load();
    } catch (error) { this.setData({ attendanceError: error.message || '签到失败，请重试。' }); }
    finally { this.setData({ scanning: false }); }
  },

  async scanAndRedeem() {
    const { selected, scanning, loading } = this.data;
    if (!selected || scanning || loading || this.data.attendanceDraft) return;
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
      if (selected.companion_mode && selected.companion_mode !== 'legacy') {
        const preview = await this.api('customer/check-in/redeem/', { data: { token, event_id: selected.id, confirm: false } });
        if (preview.event !== selected.id || !preview.attendance) throw new Error('未收到有效的签到信息。');
        const minimum = preview.attendance.anonymous_total || 0;
        this.setData({ attendanceDraft: { ...preview.attendance, eventId: selected.id, token, mode: preview.companion_mode,
          index: 0, selected: [], choices: Array.from({ length: preview.attendance.reserved - minimum + 1 }, (_, i) => minimum + i) } });
        return;
      }
      const result = await this.api('customer/check-in/redeem/', { data: { token, event_id: selected.id } });
      if (result.event !== selected.id || result.status !== 'attended') throw new Error('未收到有效的签到结果。');
      this.setData({ tab: 'attended', term: '', searchDraft: '', notice: '签到成功。' });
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
