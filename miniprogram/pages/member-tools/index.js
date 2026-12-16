const { openWorkspace } = require('../../lib/crm');
const { recordId, eventDate } = require('../../lib/presentation');
const periods = ['month', 'quarter', 'year'];
const kinds = ['', 'ownership', 'level', 'booking', 'gift', 'system'];
Page({
  data: { view: '', index: 0, page: 1, error: '', busy: false },
  onLoad(q) {
    const view = ['performance', 'notices'].includes(q.view) ? q.view : 'points';
    const title = { performance: '经营情况', notices: '通知中心', points: '积分与礼遇' }[view];
    wx.setNavigationBarTitle({ title });
    this.setData({
      view,
      id: recordId(q.id),
      title,
      tabs: view === 'performance' ? ['本月', '本季', '本年'] : ['全部', '归属', '等级', '预约', '礼品', '系统'],
    });
  },
  onShow() {
    if (openWorkspace(this) && !this.demoSession) return this.load();
  },
  async onPullDownRefresh() {
    try {
      await this.load();
    } finally {
      wx.stopPullDownRefresh();
    }
  },
  pick(e) {
    this.setData({ index: Number(e.currentTarget.dataset.i), page: 1 });
    this.load();
  },
  flip(e) {
    this.setData({ page: this.data.page + Number(e.currentTarget.dataset.step) });
    this.load();
  },
  retry() {
    return this.load();
  },
  async load(payload) {
    if (this.demoSession || !this.api || this.data.busy) return;
    const { view, index, id, page } = this.data;
    this.setData({ busy: true, error: '' });
    try {
      let result;
      if (view === 'performance') result = await this.api('ba/mini/performance/?period=' + periods[index]);
      if (view === 'notices') {
        if (payload) await this.api('ba/mini/notices/read/', { data: payload });
        result = await this.api('ba/mini/notices/?page=' + page + (index ? '&kind=' + kinds[index] : ''));
        result.notices = result.notices.map((t) => ({ ...t, date: eventDate(t.created_at) }));
      }
      if (view === 'points' && id) {
        result = await this.api('ba/mini/points/?id=' + id, payload ? { data: payload } : {});
        result.vouchers = result.tickets.filter((t) => ['礼遇', '积分兑换'].includes(t.kind));
      }
      this.setData({ result });
    } catch (error) {
      this.setData({ error: error.message, result: null });
    } finally {
      this.setData({ busy: false });
    }
  },
  read(e) {
    const id = e.currentTarget.dataset.id;
    return this.load(id ? { ids: [id] } : {});
  },
  verify(e) {
    const { item } = e.currentTarget.dataset;
    const undo = item.state === '已使用';
    const revision = this.data.result.revision;
    wx.showModal({
      title: (undo ? '撤销核销 · ' : '确认核销 · ') + item.name,
      editable: true,
      placeholderText: undo ? '请输入撤销原因' : '请输入顾客出示的凭证码',
      success: (res) => {
        if (!res.confirm || !res.content?.trim()) return;
        this.load({
          id: item.id,
          revision,
          op: undo ? 'undo' : 'use',
          reason: res.content.trim(),
          code: res.content.trim().toUpperCase(),
        });
      },
    });
  },
});
