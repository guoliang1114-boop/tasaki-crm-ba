const { paging, resetPaging, appendRows } = require('../../lib/paging');
const { openWorkspace } = require('../../lib/crm');
const { eventDate, recordId } = require('../../lib/presentation');
const { readTaskApi } = require('../../lib/tasks');
const states = { creating: '正在创建', unknown: '结果待核实', partial: '部分送达', sent: '已发送', pending: '待发送', cancelled: '已取消', failed: '发送失败', not_friend: '未加好友', limited: '已达限额' };

Page({
  ...paging,
  data: { page: 1, index: 0, ids: [] },
  onLoad(query) {
    this.setData({ ids: (query.ids || '').split(',').map(recordId).filter(Boolean) });
  },
  markCustomerOpened() { this.returningFromCustomer = true; },
  onShow() {
    if (!openWorkspace(this) || this.demoSession) return;
    if (this.returningFromCustomer) {
      this.returningFromCustomer = false;
      return;
    }
    return this.load();
  },
  onPullDownRefresh() { return this.load().finally(() => wx.stopPullDownRefresh()); },
  change(e) {
    if (this.data.busy) return;
    this.setData({ index: Number(e.detail.value) });
    return this.load();
  },
  reloadList() { return this.load(); },
  nextBatch() { return this.readRecipients(this.data.page + 1); },
  async readRecipients(page) {
    const { ids, index } = this.data;
    const { result } = await readTaskApi(this.api, 'tasks/broadcasts/' + ids[index] + '/?page=' + page);
    const { results, ...detail } = result;
    const incoming = results.map(r => ({ ...r, label: states[r.status] || r.status, date: eventDate(r.sent_at) }));
    const rows = page === 1 ? incoming : appendRows(this.data.rows, incoming, 'customer_id');
    return { detail, rows, page, state: states[result.status], sync: eventDate(result.synced_at),
      more: page * result.page_size < result.count };
  },
  async load() {
    const { ids, index, busy } = this.data;
    if (busy || !this.api || this.demoSession) return;
    if (!ids[index]) return this.setData({ error: '无效的群发编号。' });
    resetPaging(this);
    this.setData({ busy: true, error: '', detail: null, rows: [] });
    try {
      this.setData(await this.readRecipients(1));
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
});
