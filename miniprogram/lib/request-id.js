function requestId(purpose = '跟进') {
  return new Promise((resolve, reject) => {
    const random = typeof wx.getUserCryptoManager === 'function' ? wx.getUserCryptoManager() : wx;
    if (typeof random.getRandomValues !== 'function') return reject(new Error('请更新企业微信后再提交' + purpose + '。'));
    random.getRandomValues({
      length: 16,
      success({ randomValues }) {
        const bytes = new Uint8Array(randomValues);
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const key = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
        resolve(`${key.slice(0, 8)}-${key.slice(8, 12)}-${key.slice(12, 16)}-${key.slice(16, 20)}-${key.slice(20)}`);
      },
      fail() { reject(new Error('无法创建' + purpose + '凭证，请重试。')); },
    });
  });
}

module.exports = { requestId };
