const { openWorkspace } = require('./crm');
const base = 'ba/mini/gifts/';
const labels = {
  active: '进行中',
  scheduled: '未开始',
  ended: '已结束',
  chosen: '待送出',
  observing: '已送出 · 观察中',
  converted: '已转化',
  not_converted: '未转化',
};
function card(row) {
  return {
    ...row,
    label: labels[row.state],
    percent: row.quantity ? Math.round((100 * row.delivered) / row.quantity) : 0,
  };
}

const lifecycle = {
  onShow() {
    if (openWorkspace(this)) return this.run(() => this.load());
  },
  onPullDownRefresh() {
    this.run(() => this.load()).finally(() => wx.stopPullDownRefresh());
  },
  async run(action) {
    if (this.data.busy) return;
    this.setData({ busy: true, error: '', message: '' });
    try {
      await action();
    } catch (error) {
      this.setData({ error: error.message || '操作失败，请刷新后重试。' });
    } finally {
      this.setData({ busy: false });
    }
  },
};

module.exports = { base, labels, card, lifecycle };
