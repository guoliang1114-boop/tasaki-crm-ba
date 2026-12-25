const sso = require('./lib/sso');

App({
  onShow() { return sso.foreground(); },
  onHide() { sso.background(); },
});
