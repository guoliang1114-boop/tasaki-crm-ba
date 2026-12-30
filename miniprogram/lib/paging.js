// A new search or refresh supersedes any in-flight continuation.
function resetPaging(page) {
  page.continuation = null;
  page.setData({ loadingMore: false, moreError: '', more: false });
}

function appendRows(current, incoming, field = 'id') {
  const seen = new Set(current.map(row => row[field]));
  const rows = current.slice();
  for (const row of incoming) {
    const key = row[field];
    if (key != null && seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }
  return rows;
}

// A short first batch may leave the page with no native scroll range.
const shortList = {
  startListSwipe(event) {
    this.listTouch = event.touches.length === 1 && this.data.more ? event.touches[0] : null;
  },
  endListSwipe(event) {
    const start = this.listTouch;
    this.listTouch = null;
    const end = event.changedTouches[0];
    if (!start || !end || !this.data.more || !wx.getWindowInfo) return;
    const distance = start.clientY - end.clientY;
    if (distance < 32 || distance <= Math.abs(start.clientX - end.clientX)) return;
    const query = wx.createSelectorQuery().in(this);
    query.selectViewport().scrollOffset();
    query.select('.customer-load-footer').boundingClientRect();
    query.exec(([viewport, footer]) => {
      if (viewport?.scrollTop === 0 && footer && footer.bottom <= wx.getWindowInfo().windowHeight) {
        this.onReachBottom();
      }
    });
  },
};

const paging = {
  onReachBottom() {
    if (!this.data.moreError) return this.loadMore();
  },
  async loadMore() {
    const { more, loadingMore, busy, loading, editing } = this.data;
    if (!more || loadingMore || busy || loading || editing || this.closed) return;
    if (this.canLoadMore && !this.canLoadMore()) return;
    const ticket = this.continuation = Symbol();
    this.setData({ loadingMore: true, moreError: '' });
    try {
      const patch = await this.nextBatch();
      if (this.continuation === ticket && !this.closed) this.setData(patch);
    } catch (error) {
      if (this.continuation !== ticket || this.closed) return;
      if ([401, 403].includes(error.status)) {
        resetPaging(this);
        return this.reloadList();
      }
      this.setData({ moreError: error.message || '加载失败' });
    } finally {
      if (this.continuation === ticket && !this.closed) this.setData({ loadingMore: false });
    }
  },
};

module.exports = { paging, resetPaging, appendRows, shortList };
