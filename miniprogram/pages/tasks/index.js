const { openCustomerConversation } = require('../../lib/wecom');
const { openWorkspace } = require('../../lib/crm');
const { recordId } = require('../../lib/presentation');
const { board, taskRow, kinds, statuses, managerKinds } = require('../../lib/tasks');
const confirmations = { confirmed: '确认到店', unreachable: '未接通', change_requested: '申请改期' };

Page({
  openCustomerConversation,
  data: {
    scope: 'day', status: '', kind: '', page: 1, rows: [], groups: [], busy: false, message: '', error: '',
    labels: ['全部类型'], states: Object.entries(statuses).map(([key,label]) => ({ key, label })),
    options: Object.entries(confirmations).map(([key,label]) => ({ key, label })),
  },
  onLoad(query) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(query.date) ? query.date : '';
    this.requestedDate = day;
    let taskKey = query.task_key || '';
    try { taskKey = decodeURIComponent(taskKey); } catch { taskKey = ''; }
    this.setData({
      scope: query.scope === 'open' ? 'open' : 'day',
      kind: Object.keys(kinds).includes(query.kind) ? query.kind : '',
      taskKey,
      team: query.role === 'advisor', appointment: recordId(query.appointment),
    });
  },
  async onShow() {
    if (!openWorkspace(this) || this.demoSession || this.data.editing || this.data.busy) return;
    this.setData({ busy: true });
    try {
      const { user } = await this.api('ba/mini/auth/session/');
      const manager = user.role === 'manager';
      this.manager = manager;
      this.setKinds(manager && this.data.team, manager && this.data.staff);
      this.setData({ manager, team: manager && this.data.team, staff: manager ? this.data.staff || 0 : 0,
        kind: this.keys.includes(this.data.kind) ? this.data.kind : '' });
      await this.load();
    } catch (e) { this.setData({ error: e.message, rows: [], groups: [], summary: null, busy: false }); }
  },
  onPullDownRefresh() { return this.onShow().finally(() => wx.stopPullDownRefresh()); },
  setKinds(team, staff) {
    const all = this.manager && !team && !staff;
    this.keys = ['', ...Object.keys(kinds).filter(k => all || !managerKinds.includes(k))];
    this.setData({ labels: this.keys.map(k => kinds[k] || '全部类型') });
  },
  async load() {
    const { scope, status, kind, page, team, staff, manager, appointment, taskKey } = this.data;
    this.setData({ busy: true, error: '', editing: '', rows: [], groups: [], summary: null, more: false, kindIndex: this.keys.indexOf(kind) });
    try {
      const result = await board(this.api, { scope, status, kind, page, page_size: 20,
        date: scope === 'day' && this.requestedDate, task_key: taskKey, role: team && 'advisor', staff_id: staff });
      this.mini = result.mini;
      const groups = result.groups || [];
      const people = {};
      for (const group of groups) people[group.staff_id] = group.name;
      const rows = result.results.filter(row => !appointment || row.target?.appointment_id === appointment)
        .map(row => taskRow(row, manager, people));
      this.setData({ rows, summary: result.summary, groups, count: result.count,
        date: result.date || '', more: page * result.page_size < result.count });
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  change(event) {
    if (!this.keys || this.data.busy || this.data.editing) return;
    const { filter, value } = event.currentTarget.dataset;
    const next = { page: 1, message: '' };
    if (filter === 'scope') {
      this.requestedDate = '';
      Object.assign(next, { scope: value, status: '', date: '' });
    }
    if (filter !== 'page') {
      next.appointment = null;
      next.taskKey = '';
    }
    if (filter === 'status') next.status = this.data.status === value ? '' : value;
    if (filter === 'kind') next.kind = this.keys[event.detail.value];
    if (filter === 'page') next.page = Math.max(1, this.data.page + Number(value));
    if (filter === 'staff') Object.assign(next, { staff: recordId(value) || 0, kind: '' });
    if (filter === 'team') Object.assign(next, { team: !this.data.team, staff: 0, kind: '' });
    if (filter === 'staff' || filter === 'team') this.setKinds(next.team ?? this.data.team, next.staff);
    this.setData(next);
    return this.load();
  },
  edit(event) {
    if (this.data.busy) return;
    const { key } = event.currentTarget.dataset;
    this.setData({ editing: key || '', note: '', result: '', error: '', message: '' });
  },
  note(e) { this.setData({ note: e.detail.value }); },
  choose(e) { this.setData({ result: e.currentTarget.dataset.result }); },
  async submit() {
    const { rows, editing, busy, result, note } = this.data;
    const row = rows.find(item => item.key === editing);
    if (busy || !row || !(row.canConfirm || row.canReview)) return;
    const review = row.canReview;
    if (review ? !note.trim() : !confirmations[result]) {
      return this.setData({ error: review ? '请填写保级理由。' : '请选择联系结果。' });
    }
    const path = review ? 'tiers/reviews/' + row.target.review_id + '/keep/'
      : (this.mini ? '' : 'bookings/') + 'appointments/' + row.target.appointment_id + '/confirm-contact/';
    const data = review ? { reason: note.trim() } : { slot_id: row.target.slot_id, result, note: note.trim() };
    this.setData({ busy: true, error: '' });
    try {
      const ok = await wx.showModal({ title: review ? '保留原等级一年' : '保存到店确认', content: row.title + ' · ' + (review ? data.reason : confirmations[result]) });
      if (!ok.confirm) return;
      await this.api((this.mini ? 'ba/mini/' : '') + path, { data });
      this.setData({ message: review ? '已保留原等级。' : '已记录到店确认。', editing: '' });
      await this.load();
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
});
