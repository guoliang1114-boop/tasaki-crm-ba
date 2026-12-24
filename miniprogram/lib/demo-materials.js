// Offline fixtures only. The demo never writes to the clipboard or opens a chat.
function demoMaterials(list, customers) {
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
  const tasks = [];
  const demoRecipient = row => ({ id: row.id, name: row.name, phone: '•••• ' + row.phone.slice(-4) });
  let n = 0;
  return (route, query, data) => {
    if (route === 'recipients/') {
      const result = list(query);
      return { ...result, results: result.results.map(row => ({ ...row, wecom_linked: row.id !== 2 })) };
    }
    if (route) {
      const row = rows.find(r => r.id === Number(route.split('/')[0]));
      if (!row) throw new Error('素材已停用，请返回素材库重新选择。');
      const [, action, batch] = route.split('/');
      if (action === 'broadcasts') {
        if (batch === 'plan') {
          const recipients = customers.filter(customer => data.customer_ids.includes(customer.id)).map(demoRecipient);
          return {
            request_id: '00000000-0000-4000-8000-' + String(++n).padStart(12, '0'),
            eligible: recipients.filter(customer => customer.id !== 2),
            skipped: recipients.filter(customer => customer.id === 2).map(customer => ({ ...customer, reason: 'no_wecom' })),
          };
        }
        if (batch) {
          const task = tasks.find(task => task.id === row.id && task.batch === batch);
          if (!task) throw new Error('群发任务不存在。');
          if (task.status === 'pending') {
            task.status = 'sent';
            task.counts.sent = task.recipients.filter(customer => customer.status !== 'skipped').length;
            task.recipients = task.recipients.map(customer => customer.status === 'skipped' ? customer : { ...customer, status: 'sent' });
            row.sent += task.counts.sent;
          }
          return { ...task, material: { ...row } };
        }
        if (!data) return { rows: tasks.filter(task => task.id === row.id), page: 1, pages: 1, material: { ...row } };
        const existing = tasks.find(task => task.id === row.id && task.batch === data.request_id);
        if (existing) return existing;
        const task = { id: row.id, batch: data.request_id, status: 'pending', created_at: new Date().toISOString(),
          counts: { sent: 0 }, recipients: customers.filter(customer => data.customer_ids.includes(customer.id)).map(customer => ({
            ...demoRecipient(customer), status: customer.id === 2 ? 'skipped' : 'pending', reason: customer.id === 2 ? 'no_wecom' : '',
          })),
        };
        tasks.unshift(task);
        return task;
      }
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
