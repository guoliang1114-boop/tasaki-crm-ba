const { shortList } = require('../../lib/paging');
const { openWorkspace } = require('../../lib/crm');
const { sections, switchSection } = require('../../lib/section-tabs');
const { recordId } = require('../../lib/presentation');

const empty = () => ({ rows: [], photos: {}, failed: {}, expanded: null, detail: null, detailError: '', pending: false });

// Earlier CRM releases return summaries without pagination or a photo flag.
function pageOf(list, requested) {
  if (!Array.isArray(list)) return list;
  const stack = getCurrentPages();
  const name = stack[stack.length - 2]?.data.customer?.name || '';
  const pages = Math.max(1, Math.ceil(list.length / 5));
  const page = Math.min(requested, pages);
  return { name, pages, page, count: list.length, results: list.slice((page - 1) * 5, page * 5) };
}

Page({
  ...shortList,
  switchSection,
  data: { sections, ...empty(), page: 1, pages: 1, loading: true, error: '' },

  onLoad(query) {
    const id = recordId(query.id);
    if (id) this.path = 'ba/mini/customers/' + id + '/journal/?';
  },
  onShow() {
    this.removePreview();
    this.visible = true;
    if (!openWorkspace(this)) return;
    return this.load({ depth: this.resume ? this.data.page : 1 });
  },
  onHide() {
    this.visible = false;
    this.session = null;
    this.resume = this.data.expanded;
    this.setData({ ...empty(), loading: true });
  },
  onUnload() {
    this.visible = false;
    this.session = null;
    this.removePreview();
  },
  onPullDownRefresh() { return this.load().finally(() => wx.stopPullDownRefresh()); },

  onReachBottom() {
    if (!this.data.moreError) return this.loadMore();
  },
  loadMore() {
    const { more, loading, loadingMore } = this.data;
    if (this.visible && more && !loading && !loadingMore) return this.load({ append: true });
  },
  async load({ deniedId, append = false, depth = 1 } = {}) {
    if (!this.path || this.demoSession) return this.setData({ loading: false, error: '无法查看该客户的笔记。' });
    const requested = append ? this.data.page + 1 : 1;
    const session = append ? this.session : (this.session = { deniedId });
    if (append) this.setData({ loadingMore: true, moreError: '' });
    else this.setData({ ...empty(), loading: true, loadingMore: false, more: false, moreError: '', error: '' });
    try {
      const result = await this.api(this.path + 'page=' + requested);
      if (session !== this.session) return;
      let { name, results, page, pages, count } = pageOf(result, requested);
      // Recheck sharing before reopening a later note after photo preview.
      while (page < depth && page < pages && !results.some(row => row.id === this.resume)) {
        const response = Array.isArray(result) ? result : await this.api(this.path + 'page=' + (page + 1));
        if (session !== this.session) return;
        const next = pageOf(response, page + 1);
        if (next.page !== page + 1 || next.count !== count) return this.load();
        results = results.concat(next.results);
        page = next.page;
      }
      if (!Array.isArray(results)) throw Error('暂时无法加载授权笔记。');
      // A shorter journal can mean the customer withdrew access to previous notes.
      if (append && (page !== requested || count < this.data.count)) return this.load();
      const previous = append ? this.data.rows : [];
      const ids = new Set(previous.map(row => row.id));
      const incoming = results.filter(row => !ids.has(row.id));
      const rows = previous.concat(incoming);
      const expanded = append ? this.data.expanded : rows.find(row => row.id === this.resume)?.id ?? null;
      this.resume = null;
      const revoked = !count && this.data.count > 0;
      this.setData({ name, rows, page, pages, more: page < pages, count, expanded, revoked, loading: false, loadingMore: false });
      if (!append && expanded) this.retry(true);
      for (const row of incoming) {
        if (row.id !== expanded && row.has_photo !== false) this.loadPhoto(row.id);
      }
    } catch (error) {
      if (session !== this.session) return;
      if (append && ![401, 403, 404].includes(error.status)) {
        this.setData({ loadingMore: false, moreError: error.message || '加载失败' });
      } else {
        this.session = null;
        this.setData({ ...empty(), loading: false, loadingMore: false, more: false, error: error.message });
      }
    }
  },

  async read(id) {
    const session = this.session;
    if (!session || !this.data.rows.some(row => row.id === id)) return;
    try {
      const note = await this.api(this.path + 'note=' + id);
      if (session !== this.session) return;
      if (note.id === id && note.shared) return note;
    } catch (error) {
      if (session !== this.session) return;
      if (![403, 404].includes(error.status)) throw error;
    }
    // Stop if a stale list keeps advertising the same inaccessible note.
    if (session.deniedId === id) {
      this.session = null;
      this.setData({ ...empty(), more: false, loadingMore: false, error: '授权已变更，暂时无法查看。' });
      return;
    }
    wx.showToast({ title: '授权已变更，正在刷新', icon: 'none' });
    this.load({ deniedId: id });
  },
  async loadPhoto(id) {
    try {
      const note = await this.read(id);
      if (!note?.photo) return;
      // One image per update keeps the bridge payload below the WeChat size limit.
      this.setData({ ['photos.' + id]: note.photo, ['failed.' + id]: false });
    } catch {
      this.setData({ ['failed.' + id]: true });
    }
  },
  photoError(event) {
    const id = event.currentTarget.dataset.id;
    this.setData({ ['photos.' + id]: '', ['failed.' + id]: true });
  },
  retryPhoto(event) { return this.loadPhoto(event.currentTarget.dataset.id); },
  toggle(event) {
    const id = event.currentTarget.dataset.id;
    if (this.data.expanded === id) return this.setData({ expanded: null, detail: null });
    this.setData({ expanded: id });
    return this.retry(true);
  },
  async retry(scroll) {
    const id = this.data.expanded;
    this.setData({ pending: true, detail: null, detailError: '' });
    try {
      const note = await this.read(id);
      if (!note || id !== this.data.expanded) return;
      if (note.photo && !this.data.photos[id]) {
        this.setData({ ['photos.' + id]: note.photo, ['failed.' + id]: false });
      }
      this.setData({ pending: false, detail: { text: note.text, topic: note.topic } });
      if (scroll) {
        const target = this.data.rows[0]?.id === id ? { scrollTop: 0 } : { selector: '#note-' + id, offsetTop: -12 };
        wx.pageScrollTo({ ...target, duration: 150 });
      }
    } catch (error) {
      if (id === this.data.expanded) this.setData({ pending: false, detailError: error.message });
    }
  },

  removePreview() {
    if (!this.file) return;
    wx.getFileSystemManager().unlink({ filePath: this.file, fail() {} });
    this.file = '';
  },
  async preview(event) {
    if (this.previewing) return;
    this.removePreview();
    this.previewing = true;
    const session = this.session;
    try {
      const note = await this.read(event.currentTarget.dataset.id);
      if (!note) return;
      const prefix = /^data:image\/(jpeg|png);base64,/.exec(note.photo);
      if (!prefix) throw Error('图片不可用');
      const filePath = wx.env.USER_DATA_PATH + '/shared-note-' + Date.now() + '.' + prefix[1];
      await new Promise((success, fail) => wx.getFileSystemManager().writeFile({
        filePath, data: note.photo.slice(prefix[0].length), encoding: 'base64', success, fail,
      }));
      this.file = filePath;
      if (this.session !== session) return this.removePreview();
      // The viewer may signal success before it reads the file. Remove it on return.
      await new Promise((success, fail) => wx.previewImage({
        urls: [filePath], current: filePath, showmenu: false, success, fail,
      }));
    } catch {
      this.removePreview();
      if (this.visible) wx.showToast({ title: '暂时无法预览图片，请重试', icon: 'none' });
    } finally {
      this.previewing = false;
    }
  },
});
