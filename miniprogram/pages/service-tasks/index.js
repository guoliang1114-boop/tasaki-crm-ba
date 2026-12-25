const { openCustomerConversation } = require('../../lib/wecom');
const { openWorkspace } = require('../../lib/crm');
const { eventDate, recordId } = require('../../lib/presentation');
const { readTaskApi } = require('../../lib/tasks');

const modes = { upcoming: '近期预约', due: '待登记', past: '历史预约', contact: '到期联系', review: '年度复核' };
const labels = { confirmed: '已预约', no_show: '未到店', completed: '已完成', cancelled: '已取消' };
const actions = { complete: '已到店', 'no-show': '未到店', keep: '保留原等级一年' };

Page({
  openCustomerConversation,
  data: { page: 1, rows: [], modes: Object.keys(modes).slice(0, 3).map(key => ({ key, label: modes[key] })) },
  onLoad(query) {
    const mode = Object.keys(modes).includes(query.mode) ? query.mode : 'upcoming';
    this.setData({ mode, appointment: recordId(query.appointment), year: recordId(query.year) });
    wx.setNavigationBarTitle({ title: modes[mode] });
  },
  onShow() {
    if (openWorkspace(this) && !this.demoSession && !this.data.editing && !this.data.busy) return this.load();
  },
  onPullDownRefresh() { return Promise.resolve(this.onShow()).finally(() => wx.stopPullDownRefresh()); },
  filter(e) {
    if (this.data.busy || this.data.editing) return;
    const { mode, step } = e.currentTarget.dataset;
    if (mode) wx.setNavigationBarTitle({ title: modes[mode] });
    this.setData(mode ? { mode, page: 1 } : { page: Math.max(1, this.data.page + Number(step)) });
    return this.load();
  },
  async load() {
    const { mode, page, appointment, year } = this.data;
    this.setData({ busy: true, error: '', rows: [], more: false });
    try {
      let rows, more;
      if (mode === 'contact') {
        const result = await this.api('ba/mini/contacts-due/?page=' + page);
        rows = result.results.map(customer => ({ id: customer.id, customer, last: eventDate(customer.last_contact) }));
        more = !!result.next;
      } else if (mode === 'review') {
        const { result, mini } = await readTaskApi(this.api, 'tiers/reviews/?status=pending&page=' + page);
        this.mini = mini;
        rows = result.results.filter(r => !year || r.year === year);
        more = !!result.next;
      } else {
        const result = await this.api('ba/mini/appointments/?when=' + mode + '&page=' + page);
        rows = result.appointments.filter(r => !appointment || r.id === appointment)
          .map(r => ({ ...r, date: eventDate(r.starts_at), label: labels[r.status] }));
        more = result.has_more;
      }
      this.setData({ rows, more });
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
