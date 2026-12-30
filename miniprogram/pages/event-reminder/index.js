const { openWorkspace } = require('../../lib/crm');
const { requestId } = require('../../lib/request-id');
const { localDate } = require('../../lib/event-presentation');
const { preview, reasons, endpoint, taskUrl, reminderError } = require('../../lib/event-reminders');

Page({
  data: { loading: true, eligible: [], excluded: [], count: 0, error: '', submitting: false, confirm: false },
  onLoad() {
    this.getOpenerEventChannel?.()?.on?.('selection', payload => {
      this.source = payload;
      if (this.ready) this.start();
    });
  },
  onShow() {
    if (!openWorkspace(this) || this.demoSession) return;
    this.ready = true;
    if (this.source && !this.plan) this.start();
    else if (this.viewed) {
      this.viewed = false;
      return this.refresh();
    }
  },
  start() {
    const { name, term, plan } = this.source;
    this.setData({ name, term });
    this.applyPlan(plan, new Set(plan.eligible_ids));
    if (plan.expires_at && Date.parse(plan.expires_at) <= Date.now()) return this.refresh();
  },
  onUnload() { this.left = true; },
  onPullDownRefresh() { return this.refresh().finally(() => wx.stopPullDownRefresh()); },
  applyPlan(plan, keep) {
    this.plan = plan;
    if (plan.candidates) this.source.candidates = plan.candidates;
    this.submission = null;
    const excluded = new Map(plan.excluded.map(row => [row.customer_id, reasons[row.reason] || '暂不可提醒']));
    this.allowed = this.source.candidates.filter(row => !excluded.has(row.id));
    this.skipped = this.source.candidates.filter(row => excluded.has(row.id))
      .map(row => ({ ...row, reason: excluded.get(row.id) }));
    this.selected = new Set(this.allowed.filter(row => keep.has(row.id)).map(row => row.id));
    this.limit = 50;
    this.setData({ loading: false, confirm: false, interval: plan.interval_hours, content: plan.content,
      quiet: plan.quiet_until ? '免打扰时段至 ' + localDate(plan.quiet_until, this.source.zone) + '，请稍后刷新。' : '',
      eligibleCount: this.allowed.length, excludedCount: this.skipped.length });
    this.renderRows();
  },
  renderRows() {
    const eligible = this.allowed.slice(0, this.limit).map(row => ({
      ...row, initial: Array.from(row.name)[0], checked: this.selected.has(row.id),
    }));
    this.setData({ eligible, excluded: this.skipped.slice(0, this.limit),
      count: this.selected.size, all: this.selected.size === this.allowed.length });
  },
  onReachBottom() { this.loadMore(); },
  loadMore() {
    if (!this.allowed || this.data.confirm || this.data.loading || this.data.stale || this.data.done) return;
    if (this.limit >= Math.max(this.allowed.length, this.skipped.length)) return;
    this.limit += 50;
    this.renderRows();
  },
  async refresh(message = '', keep = this.selected) {
    if (!this.source || this.data.submitting || this.data.uncertain || this.refreshing || this.data.done) return;
    this.refreshing = true;
    this.setData({ loading: true, confirm: false, stale: true, error: '' });
    try {
      const { eventId, candidates } = this.source;
      const plan = await preview(this.api, eventId, this.source.filtered ? null : candidates, this.source.term);
      if (this.left) return;
      this.applyPlan(plan, keep);
      this.setData({ stale: false, error: typeof message === 'string' ? message : '' });
    } catch (e) {
      this.setData({ error: reminderError(e), loading: false });
    } finally { this.refreshing = false; }
  },
  change(e) {
    if (this.data.confirm || this.data.stale || this.data.submitting) return;
    const id = Number(e.currentTarget.dataset.id);
    if (!id) this.selected = new Set(this.data.all ? [] : this.allowed.map(row => row.id));
    else if (this.selected.has(id)) this.selected.delete(id);
    else this.selected.add(id);
    this.submission = null;
    this.renderRows();
    if (this.data.all) wx.disableAlertBeforeUnload?.();
    else wx.enableAlertBeforeUnload?.({ message: '离开后将放弃本次勾选。' });
  },
  openGuest(e) {
    this.viewed = true;
    wx.navigateTo({ url: '/pages/event-guest/index?eventId=' + this.source.eventId + '&guestId=' + e.currentTarget.dataset.id });
  },
  draft() {
    if (this.data.stale || !this.data.count || !this.plan?.plan_id || this.data.submitting) return;
    if (Date.parse(this.plan.expires_at) <= Date.now()) return this.refresh('预览已过期，请重新确认。');
    const chosen = this.allowed.filter(row => this.selected.has(row.id));
    this.setData({ confirm: true, names: chosen.map(row => row.name).join('、'), error: '' });
  },
  closeDraft() {
    if (!this.data.submitting && !this.data.uncertain) this.setData({ confirm: false, error: '' });
  },
  ignore() {},
  back() { wx.navigateBack(); },
  openTask() {
    wx.redirectTo({ url: taskUrl(this.task), fail: () => this.setData({ error: '任务已记录，请返回名单查看任务。' }) });
  },
  async submit() {
    if (!this.data.confirm || this.data.submitting || !this.data.count || this.task || this.demoSession) return;
    this.setData({ submitting: true, error: '' });
    wx.enableAlertBeforeUnload?.({ message: '正在核对企微任务，请勿重复创建。' });
    let recheck;
    try {
      if (!this.submission) {
        this.submission = { plan_id: this.plan.plan_id, customer_ids: [...this.selected], request_id: await requestId('提醒') };
      }
      if (this.left) return;
      const result = await this.api(endpoint(this.source.eventId), { data: this.submission });
      if (result.event_id !== this.source.eventId || result.request_id !== this.submission.request_id ||
          !result.broadcast_ids?.length) throw new Error('任务返回异常');
      this.task = result;
      this.setData({ confirm: false, done: true, uncertain: false });
      wx.disableAlertBeforeUnload?.();
      if (!this.left) this.openTask();
    } catch (e) {
      if (['plan_changed', 'plan_expired', 'selection_changed', 'quiet_hours'].includes(e.code)) {
        const keep = e.remainingIds ? new Set(e.remainingIds.filter(id => this.selected.has(id))) : this.selected;
        recheck = { message: reminderError(e) + ' 请重新核对名单和内容。', keep };
        this.setData({ uncertain: false });
      } else if ([400, 403, 404].includes(e.status) || e.code === 'request_conflict') {
        this.setData({ confirm: false, stale: true, error: reminderError(e), uncertain: false });
      } else {
        // A lost response may already have created a task. Replay only the identical request.
        const uncertain = !!this.submission && !['template_unavailable', 'wecom_unavailable'].includes(e.code);
        this.setData({ uncertain, error: uncertain ? '结果待核实，请查询原请求。不要另建任务。' : reminderError(e) });
      }
    } finally {
      this.setData({ submitting: false });
      if (!this.data.uncertain && !this.left) wx.disableAlertBeforeUnload?.();
    }
    if (recheck && !this.left) await this.refresh(recheck.message, recheck.keep);
  },
});
