const { base, card, lifecycle, givingStatus, givingTitle, givingSheet, canPick, reservable } = require('../../lib/gift-tasks');
const { deliverable, operators, corrections } = require('../../lib/gift-manager');
const { customerRow, eventDate } = require('../../lib/presentation');

const filters = [
  { id: 'pending', title: '未发放' }, { id: 'sent', title: '已发放' }, { id: 'all', title: '全部' },
];
const outcomes = { converted: '已转化', observing: '观察中', not_converted: '未转化' };
const endedFilters = [filters[1], ...Object.keys(outcomes).map(id => ({ id, title: outcomes[id] }))];
const pageSize = 4;

const taskTypes = {
  open: 'SA 自选', staff: 'SA 自选', store: '按门店分配',
  segment: '人群包内选客', named: '总部指定',
};

function blocked(task, record) {
  if (task.state !== 'active') return task.state === 'scheduled' ? '未开始' : '已结束';
  if (record?.pending) return task.unshared != null ? '处理中' : '待复核';
  if (record) return record.reserved === false ? '待到货' : '';
  if (!canPick(task)) return '不可发放';
  if (!task.remaining) return '额度已用完';
  return task.stock?.available < 1 ? '库存不足' : '';
}

function isHistory(task) {
  return task?.state === 'ended';
}

function defaultFilter(task) {
  return isHistory(task) ? 'sent' : 'pending';
}

// Both remaining and stock.available already exclude reservations.
function availableToIssue(task) {
  const ready = task.givings.filter(row => row.state === 'chosen' && !blocked(task, row)).length;
  if (!canPick(task)) return ready;
  const free = task.stock?.available ?? (task.selection ? 0 : Infinity);
  return ready + Math.max(0, Math.min(task.remaining || 0, free));
}

function receiptTime(value, year = false) {
  const time = eventDate(value);
  if (time === '—') return time;
  return (year ? time.slice(0, 4) + ' 年 ' : '') + time.slice(5, 7) + ' 月 ' + time.slice(8, 10) + ' 日 ' + time.slice(11);
}

function receiptAmount(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const [amount, cents] = Number(value).toFixed(2).split('.');
  return '¥' + amount.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + cents;
}

function summary(task) {
  const date = /^\d{4}-(\d{2})-(\d{2})$/.exec(task.ends_on);
  return {
    ...card(task), history: isHistory(task),
    pickerLabel: task.name + ' · ' + task.gift + (isHistory(task) ? ' · 已结束' : ''),
    typeLabel: taskTypes[task.selection || task.mode] || '历史任务',
    endsLabel: date ? Number(date[1]) + ' 月 ' + Number(date[2]) + ' 日' : task.ends_on,
  };
}

Page({
  ...lifecycle,
  openGivingContact: givingSheet.openGivingContact,
  ignoreSheetTouch: givingSheet.ignoreSheetTouch,
  data: {
    tasks: [], task: null, taskIndex: 0, filter: 'pending', filters, query: '', draft: '', issuing: null,
    rows: [], more: false, candidateError: '', busy: false, error: '', message: '',
    giftSheet: null, staffIndex: 0, people: [], corrections, fixing: false,
  },
  onShow() {
    if (this.data.manager) this.setData({ contact: null, fixing: false });
    if (this.returningFromLog) {
      this.returningFromLog = false;
      return;
    }
    if (!this.returningFromGivingChat && !this.data.openingGivingChat && !this.data.manager && !this.data.busy) {
      this.setData({ filter: defaultFilter(this.data.task), query: '', draft: '', contact: null });
      this.visible = pageSize;
    }
    return lifecycle.onShow.call(this);
  },
  async load() {
    const { tasks } = await this.api(base);
    const cards = tasks.map(summary);
    const index = Math.max(0, cards.findIndex((task) => task.id === this.data.task?.id));
    const visible = cards[index]?.id === this.data.task?.id ? this.visible : pageSize;
    this.setData({ tasks: cards, contact: null, fixing: false });
    await this.loadTask(index, visible);
  },
  refreshGivings() {
    return this.loadTask(this.data.taskIndex, this.visible);
  },
  async loadTask(taskIndex, visible = pageSize) {
    const task = this.data.tasks[taskIndex];
    const manager = task?.unshared != null;
    const same = task && this.data.task?.id === task.id && this.data.task.history === task.history &&
      this.data.manager === manager;
    const filter = same ? this.data.filter : defaultFilter(task);
    if (!same) this.failure = null;
    this.setData({
      staffIndex: same ? this.data.staffIndex : 0, task: task || null, taskIndex, filter, manager, rows: [], more: false, issued: '',
      query: same ? this.data.query : '', draft: same ? this.data.draft : '',
      candidateError: '', detailReady: false,
    });
    if (!task) return;
    await this.applyDetail(await this.api(base + task.id + '/'), visible);
  },
  async applyDetail(detail, visible) {
    const history = isHistory(detail);
    if (history !== this.data.task.history) {
      this.failure = null;
      visible = pageSize;
      this.setData({ filter: defaultFilter(detail), query: '', draft: '', contact: null });
    }
    this.givings = detail.givings.map((row) => ({
      ...customerRow({ id: row.customer_id, name: row.customer_name }),
      record: row, time: row.delivered_at ? eventDate(row.delivered_at) : '',
      pending: row.state === 'chosen',
      sent: Boolean(row.delivered_at) || ['delivered', 'observing', 'converted', 'not_converted'].includes(row.state),
      converted: row.state === 'converted',
      status: detail.unshared == null ? givingStatus(row) : '',
      recordTitle: givingTitle(row),
    }));
    const converted = this.givings.filter((row) => row.converted).length;
    const observing = this.givings.filter(row => row.record.state === 'observing').length;
    const manager = detail.unshared != null;
    const available = manager ? deliverable(detail) : availableToIssue(detail);
    const current = this.data.people[this.data.staffIndex]?.id;
    const people = [{ id: 0, name: '全部 SA' }];
    if (manager) {
      const staff = new Map(detail.givings.map(row => [row.staff_id, row.staff]));
      for (const [id, name] of staff) people.push({ id, name });
    }
    const staffIndex = Math.max(0, people.findIndex(person => person.id === current));
    const progress = detail.quantity ? Math.round(1000 * detail.delivered / detail.quantity) / 10 : 0;
    const { givings, ...task } = detail;
    this.setData({
      task: { ...summary(task), converted, observing, available, progress, canSelect: canPick(task) && reservable(task) > 0 },
      manager, people, staffIndex, detailReady: true,
    });
    await this.resetRoster(visible);
  },
  async resetRoster(visible = pageSize) {
    this.visible = visible;
    this.candidates = [];
    this.matches = new Set();
    const { query, manager, task } = this.data;
    const lookup = query && (!manager || /^\d+$/.test(query));
    this.nextCandidatePage = lookup || canPick(task) ? 1 : 0;
    this.setData({ candidateError: '' });
    if (this.data.query) await this.loadCandidates();
    await this.fillRoster();
  },
  async fillRoster() {
    this.renderRoster();
    const pages = Math.ceil(this.visible / pageSize);
    while (this.data.more && !this.data.candidateError && this.matchingCount < this.visible && this.nextCandidatePage <= pages) {
      await this.loadCandidates();
      this.renderRoster();
    }
  },
  async loadCandidates() {
    if (!this.nextCandidatePage) return;
    const { task, query } = this.data;
    this.setData({ candidateError: '' });
    try {
      const path = base + task.id + '/customers/?page=' + this.nextCandidatePage;
      const { customers, has_more } = await this.api(path + (query ? '&q=' + encodeURIComponent(query) : ''));
      const used = new Set(this.givings.map(row => row.id));
      for (const row of customers) {
        if (this.matches.has(row.id)) continue;
        this.matches.add(row.id);
        if (!canPick(task) || row.chosen || used.has(row.id)) continue;
        this.candidates.push(customerRow(row));
      }
      this.nextCandidatePage = has_more ? this.nextCandidatePage + 1 : 0;
    } catch (error) {
      this.setData({ candidateError: error.message || '候选客户加载失败。' });
    }
  },
  renderRoster() {
    const { filter, query, manager, task } = this.data;
    // Phone lookups may match candidates. Only join hits to existing store records.
    const staff = manager && this.data.people[this.data.staffIndex]?.id;
    const records = this.givings.filter(row => (!staff || row.record.staff_id === staff) &&
      (!query || row.name.includes(query) || this.matches.has(row.id)));
    const sent = records.filter(row => row.sent);
    const pending = records.filter(row => row.pending);
    const groups = {
      all: [...records, ...this.candidates], sent,
      pending: manager ? pending : [...pending, ...this.candidates],
      converted: sent.filter(row => row.converted),
      observing: sent.filter(row => row.record.state === 'observing'),
      not_converted: sent.filter(row => row.record.state === 'not_converted'),
    };
    const matching = groups[filter];
    this.matchingCount = matching.length;
    const moreCandidates = Boolean(this.nextCandidatePage && (query || filter === 'all' || filter === 'pending'));
    const issued = query && filter === 'pending' && sent.length
      ? sent.length === 1 ? '该客户已发放（' + sent[0].name + '）' : '有 ' + sent.length + ' 位匹配客户已发放' : '';
    this.setData({
      filters: task.history ? endedFilters : filters,
      rows: matching.slice(0, this.visible).map(row => {
        if (task.history) return { ...row, status: outcomes[row.record.state] || '已发放' };
        const reason = row.sent ? '' : blocked(task, row.record);
        const failure = !row.sent && this.failure?.id === row.id ? this.failure.message : '';
        return { ...row, reason, failure, status: row.sent ? '已发放' : '未发放' + (reason ? ' · ' + reason : '') };
      }),
      issued, more: matching.length > this.visible || moreCandidates,
      visibleCandidateError: moreCandidates ? this.data.candidateError : '',
    });
  },
  selectStaff(event) {
    return this.run(async () => {
      this.setData({ staffIndex: Number(event.detail.value) });
      this.visible = pageSize;
      await this.fillRoster();
    });
  },
  editQuery(event) { this.setData({ draft: event.detail.value }); },
  search() {
    return this.run(async () => {
      const query = this.data.draft.trim();
      this.setData({ query, draft: query });
      await this.resetRoster();
    });
  },
  clearSearch() {
    this.setData({ draft: '' });
    return this.search();
  },
  selectTask(event) {
    const index = Number(event.detail.value);
    if (!this.data.tasks[index] || index === this.data.taskIndex) return;
    return this.run(() => this.loadTask(index));
  },
  selectFilter(event) {
    const filter = event.currentTarget.dataset.id;
    if (filter === this.data.filter || !this.data.filters.some(item => item.id === filter)) return;
    return this.run(async () => {
      this.visible = pageSize;
      this.setData({ filter });
      await this.fillRoster();
    });
  },
  nextPage() {
    return this.run(async () => {
      if (this.data.visibleCandidateError || this.matchingCount <= this.visible) await this.loadCandidates();
      if (!this.data.candidateError || this.matchingCount > this.visible) this.visible += pageSize;
      this.renderRoster();
    });
  },
  issue(event) {
    const id = Number(event.currentTarget.dataset.id);
    const { rows, manager, task, detailReady, openingGivingChat } = this.data;
    const row = rows.find(item => item.id === id);
    if (!detailReady || (manager && !row?.record) || task.state !== 'active' || !row || row.sent || row.reason || openingGivingChat) return;
    return this.run(async () => {
      this.setData({ issuing: id });
      try {
        await this.issueOne(task, row);
      } finally {
        this.setData({ issuing: null });
      }
    });
  },
  async issueOne(task, row) {
    const path = base + task.id + '/';
    const find = detail => detail.givings.find(item => item.customer_id === row.id);
    let record = row.record;
    if (task.unshared != null && (!record || record.state !== 'chosen')) return;
    let delivered = false;
    let failure;
    try {
      if (row.failure) {
        const current = await this.api(path);
        record = find(current);
        if ((record && record.state !== 'chosen') || blocked(current, record) || record?.id !== row.record?.id) {
          this.failure = null;
          await this.applyDetail(current, this.visible);
          wx.showToast({ title: record?.delivered_at ? '该客户已发放' : '记录已更新，请核对', icon: 'none' });
          return;
        }
      }
      if (!record && task.unshared == null) {
        await this.api(path + 'givings/', { data: { customer_ids: [row.id] } });
        const current = await this.api(path);
        record = find(current);
        if (!record || record.state !== 'chosen' || blocked(current, record)) {
          throw new Error('预留状态已变化，请核对。');
        }
      }
      await this.api(path + 'givings/' + record.id + '/delivered/', { data: {} });
      delivered = true;
    } catch (error) {
      failure = error;
    }
    // A lost response may still mean the write succeeded. Reconcile before allowing another tap.
    let detail;
    try {
      detail = await this.api(path);
    } catch (error) {
      this.setData({ detailReady: false, rows: [] });
      throw new Error(delivered ? '已发放，名单刷新失败，请刷新。' : '发放结果暂未确认，请刷新核对。');
    }
    const latest = find(detail);
    const sent = delivered || latest?.delivered_at || ['delivered', 'observing', 'converted', 'not_converted'].includes(latest?.state);
    this.failure = sent ? null : {
      id: row.id,
      message: task.unshared != null ? '发放登记失败，请重试。' : latest ? '登记失败，礼品已预留。请重试，无需再次预留。' : failure?.message || '发放失败，请重试。',
    };
    await this.applyDetail(detail, this.visible);
    if (sent) wx.showToast({ title: delivered ? (task.unshared != null ? '已为' + row.name + '代发 1 份' : '已向' + row.name + '发放 1 份') : '该客户已发放', icon: 'none' });
    else if (!this.data.rows.some(item => item.id === row.id)) wx.showToast({ title: this.failure.message, icon: 'none' });
  },
  closeContact() { this.setData({ contact: null, fixing: false }); },
  showCorrections() { this.setData({ fixing: true }); },
  startCorrection(event) {
    const { task, contact } = this.data;
    if (!contact || !this.data.manager || contact.record.pending) return;
    wx.navigateTo({
      url: '/pages/gift-admin/index?id=' + task.id + '&tab=sent&case=' + contact.record.id + '&kind=' + event.currentTarget.dataset.kind,
      fail: () => wx.showToast({ title: '无法打开发放纠错', icon: 'none' }),
    });
  },
  contactCustomer(event) {
    this.closeContact();
    return this.openGivingContact(event);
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
    if (!row?.sent || this.data.busy) return;
    const contact = this.data.task?.history ? {
      ...row, time: receiptTime(row.record.delivered_at),
      endsAt: receiptTime(row.record.window_ends_at, true),
      firstPurchase: receiptTime(row.record.first_purchase_at),
      sales: receiptAmount(row.record.sales),
    } : row;
    if (!this.data.manager) return this.setData({ contact });
    const task = this.data.task;
    this.setData({ contact: { ...contact, actor: task.selection ? '加载中…' : '未记录' } });
    if (!task.selection) return;
    return this.api(base + task.id + '/stock/').then(({ actions }) => {
      if (this.data.contact?.record.id === row.record.id) {
        this.setData({ contact: { ...contact, actor: operators(actions).get(row.record.id) || '未记录' } });
      }
    }).catch(() => {
      if (this.data.contact?.record.id === row.record.id) {
        this.setData({ contact: { ...contact, actor: '加载失败，请重新打开' } });
      }
    });
  },
});
