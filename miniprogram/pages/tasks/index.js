const { paging, resetPaging, appendRows, shortList } = require('../../lib/paging');
const { openCustomerConversation } = require('../../lib/wecom');
const { openWorkspace } = require('../../lib/crm');
const { recordId } = require('../../lib/presentation');
const { board, taskRow, kinds, statuses, managerKinds } = require('../../lib/tasks');
const confirmations = { confirmed: '确认到店', unreachable: '未接通', change_requested: '申请改期' };

Page({
  ...paging,
  ...shortList,
  openCustomerConversation,
  data: {
    role: '', roles: [{ key: '', label: '全部任务' }, { key: 'manager', label: '店长任务' }, { key: 'advisor', label: 'SA 任务' }],
    scope: 'day', status: '', kind: '', page: 1, rows: [], hasRows: false, groups: [], busy: false, message: '', error: '',
    labels: ['全部类型'], states: Object.entries(statuses).map(([key,label]) => ({ key, label })),
    options: Object.entries(confirmations).map(([key,label]) => ({ key, label })),
  },
  onLoad(query) {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(query.date) ? query.date : '';
    this.requestedDate = day;
    this.entryScope = query.scope === 'open' ? 'open' : 'day';
    let taskKey = query.task_key || '';
    try { taskKey = decodeURIComponent(taskKey); } catch { taskKey = ''; }
    this.setData({
      scope: this.entryScope,
      status: query.scope === 'open' && taskKey && ['pending', 'overdue', 'failed'].includes(query.status) ? query.status : '',
      kind: Object.keys(kinds).includes(query.kind) ? query.kind : '',
      taskKey,
      role: ['advisor', 'manager'].includes(query.role) ? query.role : '', appointment: recordId(query.appointment),
    });
  },
  markTaskOpened() { this.returnPage = this.data.page; },
  async onShow() {
    if (!openWorkspace(this) || this.demoSession || this.data.editing || this.data.busy) return;
    resetPaging(this);
    this.setData({ busy: true });
    try {
      const { user } = await this.api('ba/mini/auth/session/');
      const manager = user.role === 'manager';
      wx.setNavigationBarTitle?.({ title: manager ? (this.entryScope === 'open' ? '全部待办' : '任务中心') : '我的待办' });
      this.manager = manager;
      const role = manager ? this.data.role : '';
      const staff = manager && role !== 'manager' ? this.data.staff || 0 : 0;
      this.setKinds(role, staff);
      this.setData({ manager, role, staff,
        kind: this.keys.includes(this.data.kind) ? this.data.kind : '' });
      const depth = this.returnPage || 1;
      this.returnPage = null;
      await this.load(depth);
    } catch (e) { this.setData({ error: e.message, rows: [], hasRows: false, groups: [], summary: null, busy: false }); }
  },
  onPullDownRefresh() { return this.onShow().finally(() => wx.stopPullDownRefresh()); },
  setKinds(role, staff) {
    const scope = !this.manager || staff ? 'advisor' : role;
    this.keys = ['', ...Object.keys(kinds).filter(k => !scope || managerKinds.includes(k) === (scope === 'manager'))];
    this.setData({ labels: this.keys.map(k => kinds[k] || '全部类型') });
  },
  reloadList() { return this.load(); },
  nextBatch() { return this.readTasks(this.data.page + 1); },
  async readTasks(page, previous = this.data.rows) {
    const { scope, status, kind, role, staff, manager, appointment, taskKey } = this.data;
    const result = await board(this.api, { scope, status, kind, page, page_size: 10,
      date: scope === 'day' && this.requestedDate, task_key: scope === 'day' && taskKey,
      role, staff_id: staff, appointment_id: appointment });
    const groups = result.groups || [];
    const people = Object.fromEntries(groups.map(group => [group.staff_id, group.name]));
    const incoming = result.results.filter(row => !appointment || row.target?.appointment_id === appointment)
      .map(row => taskRow(row, manager, people));
    const rows = page === 1 ? incoming : appendRows(previous, incoming, 'key');
    return { rows, page, hasRows: rows.length > 0, summary: result.summary, groups, count: result.count,
      date: result.date || '', more: page * result.page_size < result.count, mini: result.mini };
  },
  async load(depth = 1) {
    resetPaging(this);
    this.setData({ busy: true, error: '', editing: '',
      ...(depth === 1 && { rows: [], hasRows: false, groups: [], summary: null }),
      kindIndex: this.keys.indexOf(this.data.kind) });
    try {
      let result = await this.readTasks(1);
      // Returning from a task can change its status and move later rows forward.
      while (result.more && result.page < depth) {
        result = await this.readTasks(result.page + 1, result.rows);
      }
      this.mini = result.mini;
      this.setData(result, () => {
        const { scope, taskKey, rows } = this.data;
        const index = scope === 'open' && taskKey ? rows.findIndex(row => row.key === taskKey) : -1;
        if (index >= 0) wx.pageScrollTo?.({ selector: '#task-row-' + index, duration: 0 });
      });
    } catch (e) { this.setData({ error: e.message, rows: [], hasRows: false, groups: [], summary: null }); }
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
    next.appointment = null;
    next.taskKey = '';
    if (filter === 'status') next.status = this.data.status === value ? '' : value;
    if (filter === 'kind') next.kind = this.keys[event.detail.value];
    if (filter === 'staff') Object.assign(next, { staff: recordId(value) || 0, kind: '' });
    if (filter === 'role') Object.assign(next, { role: value || '', staff: 0, kind: '' });
    if (filter === 'staff' || filter === 'role') this.setKinds(next.role ?? this.data.role, next.staff);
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
