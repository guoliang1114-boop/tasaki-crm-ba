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
  switchSection,
  data: { sections, ...empty(), page: 1, pages: 1, loading: true, error: '' },

  onLoad(query) {
    const id = recordId(query.id);
    if (id) this.path = 'ba/mini/customers/' + id + '/journal/?';
  },
  onShow() {
    this.removePreview();
    this.visible = true;
    if (openWorkspace(this)) return this.load();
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

  async load({ deniedId } = {}) {
    if (!this.path || this.demoSession) return this.setData({ loading: false, error: '无法查看该客户的笔记。' });
    const session = this.session = { deniedId };
    this.setData({ ...empty(), loading: true, error: '' });
    try {
      const result = await this.api(this.path + 'page=' + this.data.page);
      if (session !== this.session) return;
      const { name, results: rows, page, pages, count } = pageOf(result, this.data.page);
      if (!Array.isArray(rows)) throw Error('暂时无法加载授权笔记。');
      const expanded = rows.some(row => row.id === this.resume) ? this.resume : null;
      this.resume = null;
      const revoked = !count && this.data.count > 0;
      this.setData({ name, rows, page, pages, count, expanded, revoked, loading: false });
      if (expanded) this.retry(true);
      for (const row of rows) {
        if (row.id !== expanded && row.has_photo !== false) this.loadPhoto(row.id);
      }
    } catch (error) {
      if (session === this.session) this.setData({ loading: false, error: error.message });
    }
  },
  flip(event) {
    const page = this.data.page + Number(event.currentTarget.dataset.step);
    if (this.data.loading || page < 1 || page > this.data.pages) return;
    this.setData({ page });
    wx.pageScrollTo({ scrollTop: 0, duration: 0 });
    return this.load();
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
      this.setData({ ...empty(), error: '授权已变更，暂时无法查看。' });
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
