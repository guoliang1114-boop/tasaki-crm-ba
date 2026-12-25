const { base, card, lifecycle, givingStatus, givingTitle, givingSheet, canPick, reservable } = require('../../lib/gift-tasks');
const { customerRow } = require('../../lib/presentation');

const filters = [
  { id: 'all', label: '全部' }, { id: 'sent', label: '已送出' },
  { id: 'pending', label: '待送出' }, { id: 'available', label: '未派发' },
  { id: 'converted', label: '已转化' },
];
const pageSize = 4;

const taskTypes = {
  open: 'SA 自选', staff: 'SA 自选', store: '按门店分配',
  segment: '人群包内选客', named: '总部指定',
};

function summary(task) {
  const date = /^\d{4}-(\d{2})-(\d{2})$/.exec(task.ends_on);
  return {
    ...card(task),
    typeLabel: taskTypes[task.selection || task.mode] || '历史任务',
    endsLabel: date ? Number(date[1]) + ' 月 ' + Number(date[2]) + ' 日' : task.ends_on,
  };
}

Page({
  ...lifecycle,
  ...givingSheet,
  data: {
    tasks: [], task: null, taskIndex: 0, filter: 'all', filters: [],
    rows: [], more: false, candidateError: '', busy: false, error: '', message: '',
    giftSheet: null, sheetSubmitting: false,
  },
  onShow() {
    if (this.returningFromLog) {
      this.returningFromLog = false;
      return;
    }
    return lifecycle.onShow.call(this);
  },
  async load() {
    const { tasks } = await this.api(base);
    const cards = tasks.map(summary);
    const index = Math.max(0, cards.findIndex((task) => task.id === this.data.task?.id));
    const visible = cards[index]?.id === this.data.task?.id ? this.visible : pageSize;
    this.setData({ tasks: cards });
    await this.loadTask(index, visible);
  },
  refreshGivings() {
    return this.loadTask(this.data.taskIndex, this.visible);
  },
  async loadTask(taskIndex, visible = pageSize) {
    const task = this.data.tasks[taskIndex];
    const filter = this.data.task?.id === task?.id ? this.data.filter : 'all';
    this.givings = [];
    this.candidates = [];
    this.nextCandidatePage = 1;
    this.visible = visible;
    this.setData({
      task: task || null, taskIndex, filter, rows: [], filters: [], more: false,
      candidateError: '', detailReady: false,
    });
    if (!task) return;
    const detail = await this.api(base + task.id + '/');
    this.givings = detail.givings.map((row) => ({
      ...customerRow({ id: row.customer_id, name: row.customer_name }),
      record: row,
      pending: row.state === 'chosen',
      sent: Boolean(row.delivered_at) || ['delivered', 'observing', 'converted', 'not_converted'].includes(row.state),
      converted: row.state === 'converted',
      status: givingStatus(row),
      recordTitle: givingTitle(row),
    }));
    const converted = this.givings.filter((row) => row.converted).length;
    const progress = detail.quantity ? Math.round(1000 * detail.delivered / detail.quantity) / 10 : 0;
    this.setData({
      task: { ...summary(detail), converted, progress, canSelect: canPick(detail) && reservable(detail) > 0 },
      detailReady: true,
    });
    if (!canPick(detail)) this.nextCandidatePage = 0;
    if (filter === 'all' || filter === 'available') {
      do {
        await this.loadCandidates();
      } while (this.nextCandidatePage && !this.data.candidateError
        && this.candidates.length + (filter === 'all' ? this.givings.length : 0) < visible
        && visible > pageSize);
    }
    this.renderRoster();
  },
  async loadCandidates() {
    if (!this.nextCandidatePage) return;
    this.setData({ candidateError: '' });
    try {
      const { customers, has_more } = await this.api(base + this.data.task.id + '/customers/?page=' + this.nextCandidatePage);
      const used = new Set([...this.givings, ...this.candidates].map((row) => row.id));
      for (const row of customers) {
        if (row.chosen || used.has(row.id)) continue;
        this.candidates.push({ ...customerRow(row), status: '未派发', recordTitle: givingTitle() });
        used.add(row.id);
      }
      this.nextCandidatePage = has_more ? this.nextCandidatePage + 1 : 0;
    } catch (error) {
      this.setData({ candidateError: error.message || '候选客户加载失败。' });
    }
  },
  renderRoster() {
    const groups = {
      all: [...this.givings, ...this.candidates],
      sent: this.givings.filter((row) => row.sent),
      pending: this.givings.filter((row) => row.pending),
      available: this.candidates,
      converted: this.givings.filter((row) => row.converted),
    };
    const { filter } = this.data;
    const matching = groups[filter];
    this.matchingCount = matching.length;
    const moreCandidates = (filter === 'all' || filter === 'available') && Boolean(this.nextCandidatePage);
    this.setData({
      filters: filters.map((item) => ({
        ...item,
        title: this.nextCandidatePage && (item.id === 'all' || item.id === 'available')
          ? item.label : item.label + ' (' + groups[item.id].length + ')',
      })),
      rows: matching.slice(0, this.visible),
      more: matching.length > this.visible || moreCandidates,
      visibleCandidateError: moreCandidates ? this.data.candidateError : '',
    });
  },
  selectTask(event) {
    const index = Number(event.detail.value);
    if (!this.data.tasks[index] || index === this.data.taskIndex) return;
    return this.run(() => this.loadTask(index));
  },
  selectFilter(event) {
    const filter = event.currentTarget.dataset.id;
    if (filter === this.data.filter || !filters.some((item) => item.id === filter)) return;
    return this.run(async () => {
      this.visible = pageSize;
      this.setData({ filter });
      this.renderRoster();
      if ((filter === 'all' || filter === 'available') && this.nextCandidatePage === 1) {
        await this.loadCandidates();
        this.renderRoster();
      }
    });
  },
  nextPage() {
    return this.run(async () => {
      if (this.data.visibleCandidateError || this.matchingCount <= this.visible) await this.loadCandidates();
      if (!this.data.candidateError || this.matchingCount > this.visible) this.visible += pageSize;
      this.renderRoster();
    });
  },
  openLog() {
    if (this.data.busy || !this.data.detailReady || this.returningFromLog) return;
    this.returningFromLog = true;
    wx.navigateTo({
      url: '/pages/gift-log/index?id=' + this.data.task.id,
      fail: () => {
        this.returningFromLog = false;
        wx.showToast({ title: '无法打开操作日志，请重试', icon: 'none' });
      },
    });
  },
  openGiving(event) {
    const id = Number(event.currentTarget.dataset.id);
    const row = this.data.rows.find((item) => item.id === id);
    if (row) this.showGiving(this.data.task, row.name, id, row.record);
  },
});
