const { openWorkspace } = require('../../lib/crm');
const { eventDate, recordId } = require('../../lib/presentation');
const { readTaskApi } = require('../../lib/tasks');
const states = { creating: '正在创建', unknown: '结果待核实', partial: '部分送达', sent: '已发送', pending: '待发送', cancelled: '已取消', failed: '发送失败', not_friend: '未加好友', limited: '已达限额' };

Page({
  data: { page: 1, index: 0, ids: [] },
  onLoad(query) {
    this.setData({ ids: (query.ids || '').split(',').map(recordId).filter(Boolean) });
  },
  onShow() { if (openWorkspace(this) && !this.demoSession) return this.load(); },
  onPullDownRefresh() { return this.load().finally(() => wx.stopPullDownRefresh()); },
  change(e) {
    if (this.data.busy) return;
    const step = Number(e.currentTarget.dataset.step);
    this.setData(step ? { page: Math.max(1, this.data.page + step) } : { index: Number(e.detail.value), page: 1 });
    return this.load();
  },
  async load() {
    const { page, ids, index, busy } = this.data;
    if (busy || !this.api || this.demoSession) return;
    if (!ids[index]) return this.setData({ error: '无效的群发编号。' });
    this.setData({ busy: true, error: '', detail: null });
    try {
      const { result } = await readTaskApi(this.api, 'tasks/broadcasts/' + ids[index] + '/?page=' + page);
      const rows = result.results.map(r => ({ ...r, label: states[r.status] || r.status, date: eventDate(r.sent_at) }));
      this.setData({ detail: result, rows, state: states[result.status], sync: eventDate(result.synced_at),
        more: page * result.page_size < result.count });
    } catch (e) { this.setData({ error: e.message }); }
    finally { this.setData({ busy: false }); }
  },
});
