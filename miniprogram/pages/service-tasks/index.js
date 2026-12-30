const { paging, resetPaging, appendRows, shortList } = require('../../lib/paging');
const { openWorkspace } = require('../../lib/crm');
const { eventDate, recordId } = require('../../lib/presentation');
const { readTaskApi } = require('../../lib/tasks');

const modes = { upcoming: '近期预约', due: '待登记', past: '历史预约', review: '年度复核' };
const labels = { confirmed: '已预约', no_show: '未到店', completed: '已完成', cancelled: '已取消' };
const actions = { complete: '已到店', 'no-show': '未到店', keep: '保留原等级一年' };

Page({
  ...paging,
  ...shortList,
  data: { page: 1, rows: [], hasRows: false, modes: Object.keys(modes).slice(0, 3).map(key => ({ key, label: modes[key] })) },
  onLoad(query) {
    if (query.mode === 'contact') {
      this.redirecting = true;
      wx.redirectTo({ url: '/pages/tasks/index?scope=open&kind=contact' });
      return;
    }
    const mode = Object.keys(modes).includes(query.mode) ? query.mode : 'upcoming';
    this.setData({ mode, appointment: recordId(query.appointment), year: recordId(query.year) });
    wx.setNavigationBarTitle({ title: mode === 'review' ? modes[mode] : '预约管理' });
  },
  markCustomerOpened() { this.returningFromCustomer = true; },
  onShow() {
    if (this.redirecting || !openWorkspace(this) || this.data.editing || this.data.busy) return;
    if (this.returningFromCustomer) {
      this.returningFromCustomer = false;
      return;
    }
    return this.load();
  },
  onPullDownRefresh() { return Promise.resolve(this.onShow()).finally(() => wx.stopPullDownRefresh()); },
  filter(e) {
    if (this.data.busy || this.data.editing) return;
    const { mode } = e.currentTarget.dataset;
    this.setData({ mode, appointment: null, message: '' });
    return this.load();
  },
  reloadList() { return this.load(); },
  nextBatch() { return this.readServicePage(this.data.page + 1); },
  async readServicePage(page) {
    const { mode, appointment, year } = this.data;
    let incoming, more, mini;
    if (mode === 'review') {
      const response = await readTaskApi(this.api, 'tiers/reviews/?status=pending&page=' + page);
      mini = response.mini;
      incoming = response.result.results.filter(r => !year || r.year === year);
      more = !!response.result.next;
    } else {
      const result = await this.api('ba/mini/appointments/?when=' + mode + '&page=' + page
        + (appointment ? '&appointment_id=' + appointment : ''));
      incoming = result.appointments.filter(r => !appointment || r.id === appointment)
        .map(r => ({ ...r, date: eventDate(r.starts_at), label: labels[r.status] }));
      more = result.has_more;
    }
    const rows = page === 1 ? incoming : appendRows(this.data.rows, incoming);
    return { rows, hasRows: rows.length > 0, more, page, mini: !!mini };
  },
  async load() {
    resetPaging(this);
    this.setData({ error: '', rows: [], hasRows: false });
    if (this.demoSession) return;
    this.setData({ busy: true });
    try {
      const result = await this.readServicePage(1);
      this.mini = result.mini;
      this.setData(result);
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
  reset() {
    if (this.data.busy || this.data.editing) return;
    this.setData({ appointment: null, year: null, page: 1 });
    return this.load();
  },
  edit(e) {
    if (this.data.busy) return;
    const { id, action } = e.currentTarget.dataset;
    this.setData({ editing: recordId(id), action: action || '', label: actions[action] || '', message: '', error: '' });
  },
  async submit(e) {
    const { busy, editing, rows, action, mode } = this.data;
    const row = rows.find(r => r.id === editing);
    const keep = action === 'keep' && mode === 'review' && row?.status === 'pending';
    const complete = action === 'complete' && row?.can_complete;
    if (busy || !(keep || complete || (action === 'no-show' && row?.can_no_show))) return;
    const form = e.detail.value;
    const reason = (form.reason || '').trim();
    if (keep && !reason) return this.setData({ error: '请填写保级理由。' });
    const path = keep ? (this.mini ? 'ba/mini/' : '') + 'tiers/reviews/' + row.id + '/keep/'
      : 'ba/mini/appointments/' + row.id + '/' + action + '/';
    const data = keep ? { reason } : complete && row.service !== 'visit'
      ? { finished: !form.leave, item_name: (form.item || '').trim() } : {};
    this.setData({ busy: true, error: '' });
    try {
      const ok = await wx.showModal({ title: actions[action], content: row.customer.name + ' · ' + (keep ? reason : row.date + ' ' + row.service_name) });
      if (!ok.confirm) return;
      await this.api(path, { data });
      this.setData({ editing: null, message: '已登记 · ' + actions[action], page: 1 });
      await this.load();
    } catch (err) { this.setData({ error: err.message }); }
    finally { this.setData({ busy: false }); }
  },
});
