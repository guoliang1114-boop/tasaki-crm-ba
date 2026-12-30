const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { compileFunction } = require('node:vm');

const tick = () => new Promise(resolve => setImmediate(resolve));
const event = id => ({ currentTarget: { dataset: { id } } });
const list = { name: '陈女士', page: 1, pages: 1, count: 1, results: [{ id: 8, has_photo: true }] };
const note = { id: 8, shared: true, text: '试戴记录', photo: 'data:image/png;base64,abcd' };

function setup(api) {
  let page;
  const files = new Set();
  const previews = [];
  const wx = {
    env: { USER_DATA_PATH: 'wxfile://usr' },
    getFileSystemManager: () => ({
      writeFile({ filePath, success }) {
        files.add(filePath);
        success();
      },
      unlink({ filePath }) { files.delete(filePath); },
    }),
    previewImage({ current, success }) { previews.push(current); success(); },
    showToast() {}, pageScrollTo() {},
  };
  const source = readFileSync(join(__dirname, '../miniprogram/pages/shared-notes/index.js'), 'utf8');
  compileFunction(source, ['Page', 'wx', 'require', 'getCurrentPages'])(
    config => { page = config; }, wx, () => ({ openWorkspace: () => true, recordId: Number }), () => [],
  );
  page.api = api;
  page.setData = patch => {
    for (const [key, value] of Object.entries(patch)) {
      const [field, id] = key.split('.');
      if (id) page.data[field][id] = value;
      else page.data[field] = value;
    }
  };
  page.onLoad({ id: '42' });
  return { page, files, previews };
}

test('legacy journal paginates locally and reads only the visible notes for photos', async () => {
  const rows = Array.from({ length: 6 }, (_, i) => ({ id: i + 1, shared: true }));
  const reads = [];
  const { page } = setup(async path => {
    if (path.includes('?page=')) return rows;
    const id = Number(path.split('=')[1]);
    reads.push(id);
    return { ...note, id, photo: id === 6 ? note.photo : '' };
  });
  await page.onShow();
  assert.deepEqual(reads, [1, 2, 3, 4, 5]);
  await page.onReachBottom();
  await tick();
  assert.equal(page.data.photos[6], note.photo);
  assert.equal(page.data.rows.length, 6);
  assert.deepEqual(reads, [1, 2, 3, 4, 5, 6]);
  await page.toggle(event(6));
  page.onHide();
  await page.onShow();
  await tick();
  assert.equal(page.data.expanded, 6);
  assert.equal(page.data.rows.length, 6);
  assert.equal(Object.values(page.data.failed).some(Boolean), false);
});

test('a late photo cannot repopulate the page after leaving it', async () => {
  let finish;
  const { page } = setup(path => path.includes('?page=') ? list : new Promise(resolve => { finish = resolve; }));
  await page.onShow();
  page.onHide();
  finish(note);
  await tick();
  assert.deepEqual(page.data.photos, {});
  assert.deepEqual(page.data.rows, []);
});

test('keep preview alive until return, then revalidate the open note and revoke access', async () => {
  let allowed = true;
  const { page, files, previews } = setup(async path => {
    if (path.includes('?page=')) return allowed ? list : { ...list, count: 0, results: [] };
    if (!allowed) throw Object.assign(new Error(), { status: 404 });
    return note;
  });
  await page.onShow();
  await page.toggle(event(8));
  await page.preview(event(8));
  page.onHide();
  assert.ok(files.has(previews[0]));
  await page.onShow();
  await tick();
  assert.equal(files.size, 0);
  assert.equal(page.data.detail.text, note.text);
  allowed = false;
  await page.preview(event(8));
  await tick();
  assert.equal(page.data.revoked, true);
  assert.equal(previews.length, 1);
  assert.equal(page.data.detail, null);
  assert.deepEqual(page.data.photos, {});
});

test('retry image without reloading the list and exclude notes without photos', async () => {
  let tries = 0;
  const { page } = setup(async path => {
    if (path.includes('?page=')) return { ...list, results: [...list.results, { id: 9, has_photo: false }] };
    if (++tries === 1) throw Error('offline');
    return note;
  });
  await page.onShow();
  await tick();
  assert.equal(tries, 1);
  assert.equal(page.data.failed[8], true);
  await page.retryPhoto(event(8));
  assert.equal(page.data.photos[8], note.photo);
  assert.equal(page.data.failed[8], false);
});
