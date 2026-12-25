Page({
  data: { notice: null },

  onLoad() {
    this.getOpenerEventChannel()?.once('notice', notice => this.setData({ notice }));
  },
});
