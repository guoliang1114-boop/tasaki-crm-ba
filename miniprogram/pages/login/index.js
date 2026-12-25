const sso = require('../../lib/sso');
const { api, getToken, isDemo, startDemo, workbench } = require('../../lib/crm');

Page({
  data: { checking: true, error: '' },

  startDemo,

  async retry() {
    if (this.data.checking) return;
    this.setData({ checking: true, error: '' });
    await sso.verify(true);
    return this.onLoad();
  },

  async onLoad(query = {}) {
    if (isDemo()) return wx.switchTab({ url: workbench });
    await sso.ready();
    const info = sso.status();
    if (info.state === 'active') return wx.switchTab({ url: workbench });
    if (info.state !== 'legacy') {
      this.setData({ checking: false, wecom: true, error: info.message });
      return;
    }
    this.setData({ wecom: false });
    if (query.from === 'demo' || !getToken()) {
      this.setData({ checking: false });
      return;
    }
    try {
      await api('ba/mini/auth/session/', { silentExpiry: true });
      wx.switchTab({ url: workbench });
    } catch (error) {
      if (getToken()) this.setData({ error: error.message });
    } finally {
      this.setData({ checking: false });
    }
  },
});
