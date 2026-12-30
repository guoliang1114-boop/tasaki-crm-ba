const { shortList } = require('../../lib/paging');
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

function supportsDirectIssue(task) {
  return ['open', 'segment'].includes(task.selection) ||
    (!task.selection && ['staff', 'store', 'segment'].includes(task.mode));
}

const issueReasons = {
  store_quota_unavailable: '所属 SA 和门店公共额度均已用完',
  not_enough_left: '额度已用完', insufficient_stock: '库存不足',
  review_pending: '待复核', giving_restricted: '已有受限记录',
  already_chosen: '已有赠礼记录', already_delivered: '已发放',
  staff_unavailable: '所属 SA 不可用', customer_not_available: '客户不符合发放条件',
  staff_changed: '客户归属已变更，请核对后再发放。',
  request_conflict: '请先核对该次发放结果。',
};

function issueRequestId() {
  return new Promise((resolve, reject) => {
    const random = typeof wx.getUserCryptoManager === 'function' ? wx.getUserCryptoManager() : wx;
    const fail = () => reject(new Error('无法生成发放凭证，请更新客户端后重试。'));
    if (typeof random?.getRandomValues !== 'function') return fail();
    random.getRandomValues({
      length: 16,
      success({ randomValues }) {
        const bytes = new Uint8Array(randomValues);
        if (bytes.length !== 16) return fail();
        bytes[6] = (bytes[6] & 15) | 64;
        bytes[8] = (bytes[8] & 63) | 128;
        const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
        resolve([hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-'));
      },
      fail,
    });
  });
}

function blocked(task, record, candidate) {
  if (task.state !== 'active') return task.state === 'scheduled' ? '未开始' : '已结束';
  if (record?.pending) return task.unshared != null ? '处理中' : '待复核';
  if (record) return record.reserved === false ? '待到货' : '';
  if (supportsDirectIssue(task)) {
    return candidate?.can_issue === true && Number.isSafeInteger(candidate.staff_id) && candidate.staff_id > 0
      ? '' : issueReasons[candidate?.issue_reason] || '不可发放';
  }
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

module.exports = {
  ...shortList,
  ...lifecycle,
  openGivingContact: givingSheet.openGivingContact,
  ignoreSheetTouch: givingSheet.ignoreSheetTouch,
  data: {
    tasks: [], task: null, taskIndex: 0, filter: 'pending', filters, query: '', draft: '', issuing: null,
    rows: [], more: false, candidateError: '', busy: false, error: '', message: '',
    giftSheet: null, staffIndex: 0, people: [], corrections, fixing: false,
  },
  onLoad(query = {}) {
    this.requestedTaskId = Number(query.id) || 0;
  },
  onUnload() {
    this.candidateLoad = null;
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
  onPullDownRefresh() {
    if (!this.data.busy && !this.data.contact && !this.data.giftSheet) this.visible = pageSize;
    return lifecycle.onPullDownRefresh.call(this);
  },
  async load() {
    const { tasks } = await this.api(base);
    const cards = tasks.map(summary);
    const requestedTaskId = this.requestedTaskId;
    const index = cards.findIndex(task => task.id === (requestedTaskId || this.data.task?.id));
    if (requestedTaskId && index < 0) throw new Error('该礼品任务不存在或不在您的发放范围内。');
    if (requestedTaskId && !cards[index].selection && !supportsDirectIssue(cards[index])) {
      await new Promise((resolve, reject) => wx.redirectTo({
        url: '/pages/gifts/index?id=' + requestedTaskId,
        success: resolve,
        fail: () => reject(new Error('无法打开历史礼品任务，请重试。')),
      }));
      return;
    }
    this.requestedTaskId = 0;
    const taskIndex = Math.max(0, index);
    const visible = cards[taskIndex]?.id === this.data.task?.id ? this.visible : pageSize;
    this.setData({ tasks: cards, contact: null, fixing: false });
    await this.loadTask(taskIndex, visible);
  },
  refreshGivings() {
    return this.loadTask(this.data.taskIndex, this.visible);
  },
  async loadTask(taskIndex, visible = pageSize) {
    this.candidateLoad = null;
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
    let available = manager ? deliverable(detail) : availableToIssue(detail);
    let quotaNote = '';
    const current = this.data.people[this.data.staffIndex]?.id;
    const people = [{ id: 0, name: '全部 SA' }];
    if (manager) {
      const staff = new Map(detail.givings.map(row => [row.staff_id, row.staff]));
      if (supportsDirectIssue(detail) && detail.state === 'active') {
        try {
          const balances = await this.api(base + detail.id + '/allocations/');
          for (const member of balances.staff) staff.set(member.id, member.name);
          available = deliverable(detail, balances);
          if (detail.mode === 'store' && balances.store_quota_used != null) {
            quotaNote = '门店公共额度剩余 ' + balances.unshared + ' 份，优先使用所属 SA 额度。';
          }
          if (detail.stock?.available === 0) quotaNote += '暂无可直发实物，请核对到货和预留。';
        } catch {
          available = '—';
          quotaNote = '额度读取失败，请刷新核对。';
        }
      }
      for (const [id, name] of staff) people.push({ id, name });
    }
    const staffIndex = Math.max(0, people.findIndex(person => person.id === current));
    const progress = detail.quantity ? Math.round(1000 * detail.delivered / detail.quantity) / 10 : 0;
    const { givings, ...task } = detail;
    this.setData({
      task: { ...summary(task), converted, observing, available, quotaNote, progress, canSelect: canPick(task) && reservable(task) > 0 },
      manager, people, staffIndex, detailReady: true,
    });
    await this.resetRoster(visible);
  },
  async resetRoster(visible = pageSize) {
    const load = this.candidateLoad = {};
    this.visible = visible;
    this.candidates = [];
    this.candidateTotal = null;
    this.matches = new Set();
    const { query, manager, task } = this.data;
    const lookup = query && (!manager || /^\d+$/.test(query));
    const direct = supportsDirectIssue(task) && task.state === 'active';
    this.nextCandidatePage = lookup || direct || canPick(task) ? 1 : 0;
    this.setData({ candidateError: '' });
    if (this.data.query) await this.loadCandidates();
    if (this.candidateLoad === load) await this.fillRoster();
  },
  async fillRoster() {
    const load = this.candidateLoad;
    this.renderRoster();
    // A full API page may contain only other advisors or customers with existing orders.
    while (this.data.more && !this.data.candidateError && this.matchingCount < this.visible && this.nextCandidatePage) {
      await this.loadCandidates();
      if (this.candidateLoad !== load) return;
      this.renderRoster();
    }
    if (!this.data.candidateError) this.loadCounts();
  },
  loadCandidates() {
    const load = this.candidateLoad;
    if (!load || !this.nextCandidatePage) return;
    if (!load.request) {
      load.request = this.fetchCandidates(load, this.nextCandidatePage).finally(() => { load.request = null; });
    }
    return load.request;
  },
  async loadCounts() {
    const load = this.candidateLoad;
    if (!load || load.counting || !this.nextCandidatePage || this.data.task.history) return;
    load.counting = true;
    try {
      do {
        await this.loadCandidates();
        if (this.candidateLoad !== load) return;
      } while (this.nextCandidatePage && !this.data.candidateError);
      this.renderRoster();
    } finally {
      load.counting = false;
    }
  },
  async fetchCandidates(load, page) {
    const { task, query } = this.data;
    this.setData({ candidateError: '' });
    try {
      if (page > 10000) throw new Error('候选客户过多，请缩小搜索范围。');
      const path = base + task.id + '/customers/?page=' + page;
      const { customers, has_more, total } = await this.api(path + (query ? '&q=' + encodeURIComponent(query) : ''));
      if (this.candidateLoad !== load) return;
      if (total != null) this.candidateTotal = total;
      const used = new Map(this.givings.map(row => [row.record.id, row.id]));
      const customersWithRecords = new Set(this.givings.map(row => row.id));
      const direct = supportsDirectIssue(task) && task.state === 'active';
      for (const row of customers) {
        if (this.matches.has(row.id)) continue;
        this.matches.add(row.id);
        if (used.has(row.giving_id)) this.matches.add(used.get(row.giving_id));
        if (row.chosen || row.giving_id || customersWithRecords.has(row.id)) continue;
        if (direct && (row.staff_id || row.name)) {
          this.candidates.push({ ...customerRow(row), candidate: row });
        } else if (!direct && !task.selection && canPick(task)) {
          this.candidates.push(customerRow(row));
        }
      }
      this.nextCandidatePage = has_more ? page + 1 : 0;
    } catch (error) {
      if (this.candidateLoad === load) this.setData({ candidateError: error.message || '候选客户加载失败。' });
    }
  },
  renderRoster() {
    const { filter, query, manager, task } = this.data;
    const staff = manager && this.data.people[this.data.staffIndex]?.id;
    const candidates = this.candidates.filter(row => !staff || row.candidate?.staff_id === staff);
    const records = this.givings.filter(row => (!staff || row.record.staff_id === staff) &&
      (!query || row.name.includes(query) || this.matches.has(row.id)));
    const sent = records.filter(row => row.sent);
    const pending = records.filter(row => row.pending);
    const groups = {
      all: [...records, ...candidates], sent,
      pending: [...pending, ...candidates],
      converted: sent.filter(row => row.converted),
      observing: sent.filter(row => row.record.state === 'observing'),
      not_converted: sent.filter(row => row.record.state === 'not_converted'),
    };
    const matching = groups[filter];
    this.matchingCount = matching.length;
    const moreCandidates = Boolean(this.nextCandidatePage && (query || filter === 'all' || filter === 'pending'));
    const issued = query && filter === 'pending' && sent.length
      ? sent.length === 1 ? '该客户已发放（' + sent[0].name + '）' : '有 ' + sent.length + ' 位匹配客户已发放' : '';
    let emptyMessage = query ? '未找到符合条件的客户' : '暂无符合此状态的客户';
    if (manager && !query && filter === 'pending' && supportsDirectIssue(task) && task.state === 'active') {
      if (staff) emptyMessage = '该 SA 暂无未发放客户，请切换至全部 SA 核对。';
      else if (this.candidateTotal === 0) {
        const scope = task.selection === 'segment' || task.mode === 'segment' ? '人群包内' : '本店';
        emptyMessage = scope + '暂无符合条件的客户，请核对客户是否归属本店在职 SA。';
      } else if (sent.length) emptyMessage = '暂无未发放客户，可切换至已发放查看记录。';
    }
    this.setData({
      emptyMessage,
      filters: task.history ? endedFilters : filters.map(item => ({
        ...item, title: this.nextCandidatePage ? item.title : item.title + '(' + groups[item.id].length + ')',
      })),
      countError: !task.history && !moreCandidates && Boolean(this.nextCandidatePage && this.data.candidateError),
      rows: matching.slice(0, this.visible).map(row => {
        if (task.history) return { ...row, status: outcomes[row.record.state] || '已发放' };
        const reason = row.sent ? '' : blocked(task, row.record, row.candidate);
        const failure = !row.sent && this.failure?.id === row.id ? this.failure.message : '';
        const status = row.sent ? '已发放' : '未发放' + (reason ? ' · ' + reason : '');
        return { ...row, reason, failure, publicQuota: (row.record || row.candidate)?.quota_source === 'store', status };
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
  onReachBottom() {
    if (!this.data.visibleCandidateError) return this.loadMore();
  },
  loadMore() {
    const { detailReady, more, contact, giftSheet, busy } = this.data;
    if (detailReady && more && !busy && !contact && !giftSheet) return this.nextPage();
  },
  nextPage() {
    return this.run(async () => {
      if (this.data.visibleCandidateError) await this.loadCandidates();
      if (!this.data.candidateError) this.visible += pageSize;
      await this.fillRoster();
    });
  },
  issue(event) {
    const id = Number(event.currentTarget.dataset.id);
    const { rows, task, detailReady, openingGivingChat } = this.data;
    const row = rows.find(item => item.id === id);
    if (!detailReady || task.state !== 'active' || !row || row.sent || row.reason || openingGivingChat) return;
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
    const direct = !record && supportsDirectIssue(task);
    const issueKey = [this.ssoGeneration, task.id, row.id].join('/');
    if (!direct && task.unshared != null && (!record || record.state !== 'chosen')) return;
    let delivered = false;
    let failure;
    try {
      if (row.failure && !direct) {
        const current = await this.api(path);
        record = find(current);
        if ((record && record.state !== 'chosen') || blocked(current, record) || record?.id !== row.record?.id) {
          this.failure = null;
          await this.applyDetail(current, this.visible);
          wx.showToast({ title: record?.delivered_at ? '该客户已发放' : '记录已更新，请核对', icon: 'none' });
          return;
        }
      }
      if (direct) {
        const submissions = this.issueSubmissions ||= new Map();
        let data = submissions.get(issueKey);
        if (data && data.expected_staff_id !== row.candidate.staff_id) {
          submissions.delete(issueKey);
          throw new Error(issueReasons.staff_changed);
        }
        if (!data) {
          data = { customer_id: row.id, expected_staff_id: row.candidate.staff_id, request_id: await issueRequestId() };
          submissions.set(issueKey, data);
        }
        await this.api(path + 'issue/', { data });
        submissions.delete(issueKey);
      } else {
        if (!record) {
          await this.api(path + 'givings/', { data: { customer_ids: [row.id] } });
          const current = await this.api(path);
          record = find(current);
          if (!record || record.state !== 'chosen' || blocked(current, record)) {
            throw new Error('预留状态已变化，请核对。');
          }
        }
        await this.api(path + 'givings/' + record.id + '/delivered/', { data: {} });
      }
      delivered = true;
    } catch (error) {
      failure = error;
      if (direct && error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) {
        this.issueSubmissions?.delete(issueKey);
      }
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
    if (sent) this.issueSubmissions?.delete(issueKey);
    this.failure = sent ? null : {
      id: row.id,
      message: direct ? issueReasons[failure?.code] || failure?.message || '发放失败，请重试。'
        : task.unshared != null ? '发放登记失败，请重试。'
        : latest ? '登记失败，礼品已预留。请重试，无需再次预留。' : failure?.message || '发放失败，请重试。',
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
    if (row.record.actor_name) return this.setData({ contact: { ...contact, actor: row.record.actor_name } });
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
};
