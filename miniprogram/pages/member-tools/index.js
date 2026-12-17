const { sections, switchSection } = require('../../lib/section-tabs');
const { openWorkspace } = require('../../lib/crm');
const { recordId, eventDate, money, pointsLabel } = require('../../lib/presentation');
const periods = ['month', 'quarter', 'year'];
const { growthSummary } = require('../../lib/member-summary');
const { kinds, labels, openNotice, noticeLabel } = require('../../lib/notice-tabs');
function ledgerRows(rows = []) {
  return rows.map(row => ({ ...row, change: (row.delta > 0 ? '+' : '') + pointsLabel(row.delta) }));
}

function periodFigures(figures) {
  return {
    amount: money(figures.sales?.amount),
    sales: { orders: figures.sales?.orders ?? 0 },
    created: { count: figures.created?.count ?? 0 },
    events: { attended: figures.events?.attended ?? 0, converted: figures.events?.converted ?? 0 },
    top_customers: (figures.top_customers || []).map(row => ({
      ...row, initial: Array.from(row.name || '')[0] || '客', total: money(row.amount),
    })),
  };
}

Page({
  switchSection,
  openNotice,
  data: { sections, view: '', index: 0, page: 1, error: '', busy: false },
  onLoad(q) {
    const view = ['performance', 'notices'].includes(q.view) ? q.view : 'points';
    const title = { performance: '经营情况', notices: '通知中心', points: '礼遇核销' }[view];
    wx.setNavigationBarTitle({ title });
    this.setData({
      view,
      id: recordId(q.id),
      index: view === 'notices' ? Math.max(0, kinds.indexOf(q.kind)) : 0,
      ledgerFirst: q.focus === 'ledger',
      title,
      tabs: view === 'performance' ? ['本月', '本季', '本年'] : labels,
    });
  },
  onHide() {
    this.periodRequest = null;
    if (this.scanning) this.returningFromCamera = true;
  },
  onUnload() { this.periodRequest = null; },
  onShow() {
    if (!openWorkspace(this) || this.demoSession) return;
    if (this.returningFromCamera || this.scanning) {
      this.returningFromCamera = false;
      return;
    }
    // The tapped notice was already marked read. Keep its page and scroll position on return.
    if (this.data.view === 'notices' && this.data.result && this.returningFromNotice) {
      this.returningFromNotice = false;
      return;
    }
    return this.load();
  },
  async onPullDownRefresh() {
    try {
      await this.load();
    } finally {
      wx.stopPullDownRefresh();
    }
  },
  pick(e) {
    if (this.data.busy || this.openingNotice) return;
    const index = Number(e.currentTarget.dataset.i);
    if (this.data.view === 'performance') return this.switchPeriod(index);
    this.setData({ index, page: 1 });
    return this.load();
  },
  async switchPeriod(index) {
    if (!periods[index] || !this.data.result || this.periodRequest?.index === index) return;
    // 点回当前周期也要作废在途请求，避免旧响应覆盖最后一次选择。
    if (index === this.data.index) {
      this.periodRequest = null;
      return;
    }
    const request = this.periodRequest = { index };
    try {
      const figures = await this.api('ba/mini/performance/?period=' + periods[index]);
      if (this.periodRequest !== request) return;
      const patch = { index };
      for (const [key, value] of Object.entries(periodFigures(figures))) {
        if (JSON.stringify(this.data.result[key]) !== JSON.stringify(value)) patch['result.' + key] = value;
      }
      this.setData(patch);
    } catch (error) {
      if (this.periodRequest === request) wx.showToast({ title: '业绩更新失败，请重试', icon: 'none' });
    } finally {
      if (this.periodRequest === request) this.periodRequest = null;
    }
  },
  flip(e) {
    if (this.data.busy || this.openingNotice) return;
    this.setData({ page: this.data.page + Number(e.currentTarget.dataset.step) });
    this.load();
  },
  viewProfile() {
    const stack = getCurrentPages();
    const previous = stack[stack.length - 2];
    if (previous?.route === 'pages/customer/index' && previous.data.id === this.data.id) return wx.navigateBack();
    wx.navigateTo({ url: '/pages/customer/index?id=' + this.data.id });
  },
  retry() {
    return this.load();
  },
  async more() {
    const { result, id, busy, loadingMore } = this.data;
    if (busy || loadingMore || !result?.has_more || !result.entries.length) return;
    const before = result.entries[result.entries.length - 1].id;
    this.setData({ loadingMore: true, moreError: '' });
    try {
      const next = await this.api('ba/mini/points/?id=' + id + '&before=' + before);
      this.setData({ result: { ...result, entries: result.entries.concat(ledgerRows(next.entries)), has_more: next.has_more } });
    } catch (error) {
      this.setData({ moreError: error.message || '积分明细加载失败' });
    } finally {
      this.setData({ loadingMore: false });
    }
  },
  async load(payload) {
    if (this.demoSession || !this.api || this.data.busy || this.data.loadingMore || this.openingNotice) return;
    const { view, index, id, page } = this.data;
    if (view === 'performance') this.periodRequest = null;
    this.setData({ busy: true, submitting: view === 'points' && !!payload, error: '' });
    try {
      let result;
      if (view === 'performance') {
        const [session, figures] = await Promise.all([
          this.session || this.api('ba/mini/auth/session/'),
          this.api('ba/mini/performance/?period=' + periods[index]),
        ]);
        this.session = session;
        const manager = session.user?.role === 'manager';
        const title = manager ? '门店业绩' : '我的业绩';
        wx.setNavigationBarTitle({ title });
        this.setData({ title });
        result = { ...periodFigures(figures), portrait: figures.portrait, scope: manager ? '本店客户' : '名下客户' };
      }
      if (view === 'notices') {
        if (payload) await this.api('ba/mini/notices/read/', { data: payload });
        result = await this.api('ba/mini/notices/?page=' + page + (index ? '&kind=' + kinds[index] : ''));
        this.setData({ page: result.page || page });
        result.notices = result.notices.map((t) => ({ ...t, category: noticeLabel(t), date: eventDate(t.created_at) }));
      }
      if (view === 'points') {
        if (!id) throw Error('客户档案不存在。');
        result = await this.api('ba/mini/points/?id=' + id, payload ? { data: payload } : {});
        const title = result.points_enabled ? '积分与礼遇' : '礼遇核销';
        if (this.data.title !== title) {
          this.setData({ title });
          wx.setNavigationBarTitle({ title });
        }
        result.balanceLabel = pointsLabel(result.balance);
        result.frozenLabel = pointsLabel(result.frozen);
        result.dueLabel = pointsLabel(result.due);
        result.growth = growthSummary(result.growth);
        result.entries = ledgerRows(result.entries);
        result.vouchers = result.tickets.filter(t => ['礼遇', '积分兑换', '服务凭证', '礼品凭证'].includes(t.kind)).map(t => ({
          ...t, pointsLabel: pointsLabel(t.points),
          status: t.kind === '礼遇' ? ({ 待使用: '待核销', 已使用: '已核销' }[t.state] || t.state) : t.state,
          used: [t.verified_by, t.verified_at && eventDate(t.verified_at), t.verified_store].filter(Boolean).join(' · '),
        }));
      }
      this.setData({ result, moreError: '' });
      if (view === 'points') this.cancelVerify();
    } catch (error) {
      if (payload && view === 'points') {
        const inline = !this.data.undo && this.data.current?.kind === '礼遇';
        this.setData({ verifyError: error.message, dialog: !inline });
      }
      else this.setData({ error: error.message, result: null });
    } finally {
      this.setData({ busy: false, submitting: false });
    }
  },
  read(e) {
    const id = e.currentTarget.dataset.id;
    return this.load(id ? { ids: [id] } : {});
  },
  verify(e) {
    const { item } = e.currentTarget.dataset;
    if (!item || item.blocked || this.data.busy || this.data.loadingMore) return;
    const undo = item.state === '已使用';
    if (undo ? !item.can_undo : item.state !== '待使用') return;
    const inline = !undo && item.kind === '礼遇';
    const input = inline && this.data.verifying === item.id ? this.data.input : '';
    this.setData({ verifying: item.id, undo, input, verifyError: '', current: item });
    if (inline && !this.checkCode(item, input)) return;
    this.setData({ dialog: true });
  },
  cancelVerify() {
    this.setData({ verifying: null, input: '', verifyError: '', dialog: false, current: null, undo: false });
  },
  closeDialog() {
    if (this.data.submitting) return;
    if (!this.data.undo && this.data.current.kind === '礼遇') this.setData({ dialog: false });
    else this.cancelVerify();
  },
  editInput(e) {
    const id = e.currentTarget?.dataset.id || this.data.verifying;
    this.setData({ verifying: id, input: e.detail.value, verifyError: '' });
  },
  checkCode(item, text) {
    const code = text.replace(/\s/g, '');
    if (item.kind === '礼遇' && !item.legacy_code && !/^\d{6}$/.test(code)) {
      this.setData({ verifyError: '请输入 6 位核销码。' });
      return false;
    }
    if (!code) {
      this.setData({ verifyError: '请输入顾客出示的凭证码。' });
      return false;
    }
    return true;
  },
  scanBenefit(e) {
    const { item } = e.currentTarget.dataset;
    if (this.scanning || this.data.busy || item.blocked || item.state !== '待使用') return;
    this.scanning = true;
    const error = verifyError => this.setData({ verifying: item.id, verifyError, input: '' });
    wx.scanCode({
      onlyFromCamera: true, scanType: ['qrCode'],
      success: ({ result }) => {
        const match = /^TASAKI:BENEFIT:(\d+):([A-F0-9]{6,16})$/.exec(result);
        if (!match || Number(match[1]) !== item.id) return error('请扫描当前礼遇的核销二维码。');
        this.setData({ verifying: item.id, input: match[2], verifyError: '' });
      },
      fail: err => { if (!/cancel/i.test(err.errMsg)) error('扫码失败，请重试或手动输入。'); },
      complete: () => { this.scanning = false; },
    });
  },
  confirmVerify() {
    const { current, undo, input, result, verifying, busy, dialog } = this.data;
    if (!dialog || busy || this.data.loadingMore || !current || current.id !== verifying) return;
    if (undo && !input.trim()) return this.setData({ verifyError: '请填写撤销原因。' });
    if (!undo && !this.checkCode(current, input)) return;
    return this.load({ id: verifying, revision: result.revision, op: undo ? 'undo' : 'use',
      ...(undo ? { reason: input.trim() } : { code: input.replace(/\s/g, '').toUpperCase() }) });
  },
});
