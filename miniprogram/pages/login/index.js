const { api, getToken, isDemo, startDemo, workbench } = require('../../lib/crm');

Page({
  data: { checking: true, error: '' },

  startDemo,

  async onLoad(query = {}) {
    if (isDemo()) return wx.switchTab({ url: workbench });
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
