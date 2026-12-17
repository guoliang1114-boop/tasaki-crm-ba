// Offline fixtures only. The demo never writes to the clipboard or opens a chat.
function demoMaterials(list) {
  const rows = [
    ['珍珠入门图册', 'product', 'album', '六张图认识珍珠的种类与系列', 'akoya-necklace'],
    ['手链保养', 'event', 'card', '12月11日 09:00 · 上海恒隆广场', 'events'],
    ['balance 系列', 'story', 'h5', '珍珠与几何', 'balance-story'],
    ['珍珠养护指南', 'story', 'pdf', '日常清洁与收纳', 'pearl-care'],
    ['南洋金珠耳饰', 'product', 'card', '南洋金珠 · 温暖的金色', 'south-sea-earrings'],
    ['珠宝鉴赏会', 'event', 'card', '12月22日 15:30 · 上海恒隆广场', 'events'],
    ['danger 系列', 'story', 'h5', '对比之美', 'danger-story'],
    ['黑蝶珍珠戒指', 'product', 'card', '黑蝶珍珠 · 深邃的伴色', 'tahitian-ring'],
  ].map(([title, kind, format, summary, image], i) => ({
    id: i+1, title, kind, format, summary, image_url: '/assets/materials/' + image + '.png',
    view_url: 'https://example.com/' + ['notebook/album','events/01','balance','notebook/care','south-sea','events/02','danger','ring'][i],
    sent: 0, version: 'demo',
  }));
  rows[0].pages = [0,4,7,null,2,6].map(i => ({ url: i === null ? '/assets/materials/baroque-pearls.png' : rows[i].image_url }));
  rows[0].page_count = rows[0].pages.length;
  const sent = new Set();
  let n = 0;
  return (route, query, data) => {
    if (route === 'recipients/') return list(query);
    if (route) {
      const row = rows.find(r => r.id === Number(route.split('/')[0]));
      if (!row) throw new Error('素材已停用，请返回素材库重新选择。');
      if (route.endsWith('/sent/') && !sent.has(data.request_id)) {
        sent.add(data.request_id);
        row.sent++;
      }
      return { ...row, request_id: 'demo-' + ++n };
    }
    const params = {};
    query.split('&').forEach(pair => {
      const [k, v] = pair.split('=');
      params[k] = decodeURIComponent(v || '');
    });
    const results = rows.filter(row => (!params.kind || params.kind === row.kind)
      && (!params.material_format || params.material_format === row.format)
      && (row.title + row.summary).toLowerCase().includes((params.q || '').toLowerCase()));
    const page = Number(params.page || 1);
    return { page, pages: Math.ceil(results.length / 4), count: results.length, materials: results.slice(page*4-4, page*4) };
  };
}
module.exports = { demoMaterials };
