const { base, card, lifecycle } = require('../../lib/gift-tasks');
const { customerRow, eventDate } = require('../../lib/presentation');

const filters = [
  { id: 'all', label: '全部' }, { id: 'sent', label: '已送出' },
  { id: 'pending', label: '待送出' }, { id: 'available', label: '未派发' },
  { id: 'converted', label: '已转化' },
];
const pageSize = 20;

Page({
  ...lifecycle,
  data: {
    tasks: [], notices: [], task: null, taskIndex: 0, filter: 'all', filters: [],
    rows: [], more: false, candidateError: '', busy: false, error: '', message: '',
  },
  onShow() {
    if (this.returningFromLog) {
      this.returningFromLog = false;
      return;
    }
    return lifecycle.onShow.call(this);
  },
  async load() {
    const { tasks, conversion } = await this.api(base);
    const cards = tasks.map(card);
    const index = Math.max(0, cards.findIndex((task) => task.id === this.data.task?.id));
    this.setData({ tasks: cards, conversion: conversion || null });
    const [selected] = await Promise.allSettled([this.loadTask(index), this.loadNotices(cards)]);
    if (selected.status === 'rejected') throw selected.reason;
  },
  async loadNotices(tasks) {
    this.setData({ noticeError: '' });
    try {
      const { notices } = await this.api('ba/mini/notices/?kind=gift');
      const unread = notices.filter((row) => !row.read && tasks.some((task) => task.id === row.gift_task_id)).slice(0, 5);
      this.setData({ notices: unread });
      if (unread.length) await this.api('ba/mini/notices/read/', { data: { ids: unread.map((row) => row.id) } });
    } catch (error) {
      this.setData({ noticeError: error.message || '礼品通知加载失败。' });
    }
  },
  async loadTask(taskIndex) {
    const task = this.data.tasks[taskIndex];
    const filter = this.data.task?.id === task?.id ? this.data.filter : 'all';
    this.givings = [];
    this.candidates = [];
    this.nextCandidatePage = 1;
    this.visible = pageSize;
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
      status: ({ chosen: '待送出', converted: '已转化' })[row.state] || '已送出',
    }));
    const converted = this.givings.filter((row) => row.converted).length;
    const progress = detail.quantity ? Math.round(1000 * detail.delivered / detail.quantity) / 10 : 0;
    this.setData({
      task: { ...card(detail), converted, progress, canDispatch: detail.unshared == null },
      detailReady: true,
    });
    if (filter === 'all' || filter === 'available') await this.loadCandidates();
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
        this.candidates.push({ ...customerRow(row), status: '未派发' });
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
  openReceipt(event) {
    const id = Number(event.currentTarget.dataset.id);
    const row = this.givings.find((item) => item.record.id === id && item.sent);
    if (!row) return;
    return wx.showModal({
      title: '查看凭证',
      content: [
        row.name + ' · ' + this.data.task.gift + ' 1份',
        row.record.delivered_at && '送出时间 ' + eventDate(row.record.delivered_at),
        row.record.staff && '登记顾问 ' + row.record.staff,
      ].filter(Boolean).join('\n'),
      showCancel: false,
      confirmText: '关闭',
    });
  },
});
