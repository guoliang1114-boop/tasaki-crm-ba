const { openWorkspace } = require('../../lib/crm');
const { base } = require('../../lib/gift-tasks');
const { eventDate, recordId } = require('../../lib/presentation');

const { labels } = require('../../lib/gift-ledger');
const pageSize = 30;

Page({
  data: { name: '', rows: [], loading: true, error: '', unavailable: false },

  onLoad(query) { this.id = recordId(query.id); },
  onShow() { if (openWorkspace(this)) return this.load(); },
  onPullDownRefresh() { this.load().finally(() => wx.stopPullDownRefresh()); },

  async load() {
    if (this.loadingRequest || !this.api) return;
    if (!this.id) return this.setData({ loading: false, unavailable: true, error: '礼品已不可见。' });
    this.loadingRequest = true;
    this.setData({ loading: true, error: '', unavailable: false });
    try {
      const task = await this.api(base + this.id + '/');
      const manager = task.unshared != null;
      if (manager && task.selection) {
        const { actions } = await this.api(base + this.id + '/stock/');
        const names = new Map(task.givings.map(row => [row.customer_id, row.customer_name]));
        this.entries = actions.filter(action => ['delivery', 'delivery_undo', 'correct', 'wrong', 'return', 'replace'].includes(action.kind))
          .map(action => {
            const id = action.before?.customer_id || action.after?.customer_id;
            const target = action.kind === 'correct' ? ' → #' + action.after.customer_id : '';
            return {
              id: action.id, date: eventDate(action.created_at), operator: action.actor?.trim() || '未记录',
              title: labels[action.kind] + (id ? ' · ' + (names.get(id) || '') + ' #' + id : '') + target +
                (action.after?.quota_source === 'store' ? ' · 门店公共额度' : ''),
            };
          });
      } else this.entries = task.givings.filter((row) => row.delivered_at)
        .sort((first, second) => Date.parse(second.delivered_at) - Date.parse(first.delivered_at))
        .map((row) => ({
          id: row.id,
          date: eventDate(row.delivered_at),
          title: manager ? row.customer_name + ' · 已发放 ' + task.gift + ' 1份' + (row.quota_source === 'store' ? ' · 门店公共额度' : '')
            : '向' + row.customer_name + '发放' + task.gift + ' 1 份',
          operator: row.actor_name?.trim() || '未记录',
        }));
      this.setData({ manager, name: task.name, rows: this.entries.slice(0, pageSize), more: this.entries.length > pageSize });
    } catch (error) {
      const unavailable = [403, 404].includes(error.status);
      this.setData({ unavailable, error: unavailable ? '礼品已不可见。' : '暂时无法读取操作日志。' });
    } finally {
      this.loadingRequest = false;
      this.setData({ loading: false });
    }
  },

  onReachBottom() { this.loadMore(); },
  loadMore() {
    const { rows, loading, error } = this.data;
    if (loading || error || rows.length >= (this.entries?.length ?? 0)) return;
    const limit = rows.length + pageSize;
    this.setData({ rows: this.entries.slice(0, limit), more: limit < this.entries.length });
  },

  backToTasks() {
    wx.navigateBack({ fail: () => wx.switchTab({ url: '/pages/gift-tasks/index' }) });
  },
});
