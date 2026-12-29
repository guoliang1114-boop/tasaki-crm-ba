const sso = require('../../lib/sso');
const { getToken, startDemo, isDemo, workbench } = require('../../lib/crm');

Page({
  data: { wecom: false, agreed: false, checking: false, error: '' },

  startDemo,

  changeConsent(event) {
    this.setData({ agreed: event.detail.value.includes('accepted') });
  },

  openPasswordLogin() {
    if (this.data.checking || sso.isWeCom()) return;
    const target = '/pages/employee-login/index';
    wx.navigateTo({ url: target + (this.fromMaterials ? '?from=material-toolbar' : '') });
  },

  async retry() {
    if (this.data.checking || !sso.isWeCom() || !this.data.agreed) return;
    this.setData({ checking: true, error: '' });
    await sso.verify();
    if (!this.enterWorkspace()) {
      this.setData({ checking: false, error: sso.status().message });
    }
  },

  async onLoad(query = {}) {
    this.fromMaterials = query.from === 'material-toolbar';
    this.setData({ wecom: sso.isWeCom() });
    await sso.ready();
    this.enterWorkspace();
  },

  enterWorkspace() {
    if (isDemo()) {
      wx.switchTab({ url: workbench });
      return true;
    }
    if (!getToken()) return false;
    if (this.fromMaterials) wx.reLaunch({ url: '/pages/materials/index?entry=toolbar' });
    else wx.switchTab({ url: workbench });
    return true;
  },
});
