const { openWorkspace } = require('../../lib/crm');
const { base } = require('../../lib/gift-tasks');
const { eventDate, recordId } = require('../../lib/presentation');

const pageSize = 30;

Page({
  data: { name: '', rows: [], loading: true, error: '', unavailable: false },

  onLoad(query) { this.id = recordId(query.id); },
  onShow() { if (openWorkspace(this)) return this.load(); },
  onPullDownRefresh() { this.load().finally(() => wx.stopPullDownRefresh()); },

  async load() {
    if (this.loadingRequest || !this.api) return;
    if (!this.id) return this.setData({ loading: false, unavailable: true, error: '礼品任务已不可见。' });
    this.loadingRequest = true;
    this.setData({ loading: true, error: '', unavailable: false });
    try {
      const task = await this.api(base + this.id + '/');
      this.entries = task.givings.filter((row) => row.delivered_at)
        .sort((first, second) => Date.parse(second.delivered_at) - Date.parse(first.delivered_at))
        .map((row) => ({
          id: row.id,
          date: eventDate(row.delivered_at),
          title: row.customer_name + ' · 已送出 ' + task.gift + ' 1份',
          operator: row.staff,
        }));
      this.setData({ managerTask: task.unshared != null && task.selection ? task.id : null, name: task.name, rows: this.entries.slice(0, pageSize) });
    } catch (error) {
      const unavailable = [403, 404].includes(error.status);
      this.setData({ unavailable, error: unavailable ? '礼品任务已不可见。' : '暂时无法读取操作日志。' });
    } finally {
      this.loadingRequest = false;
      this.setData({ loading: false });
    }
  },

  onReachBottom() {
    const { rows, loading, error } = this.data;
    if (loading || error || rows.length >= (this.entries?.length ?? 0)) return;
    this.setData({ rows: this.entries.slice(0, rows.length + pageSize) });
  },

  backToTasks() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/gift-tasks/index' }) });
  },
});
