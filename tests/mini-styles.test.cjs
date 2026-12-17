const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../miniprogram');
const read = file => readFileSync(path.join(root, file), 'utf8');
const { pages } = JSON.parse(read('app.json'));

// Ignore expressions (which can contain >) when checking static WXML classes.
for (const page of pages) {
  test(page + ' · 跳转箭头、卡片、按钮和分页复用公共样式', () => {
    const markup = read(page + '.wxml').replace(/<!--[\s\S]*?-->|{{[\s\S]*?}}/g, '');
    for (const [, tag, attrs, content] of markup.matchAll(/<([\w-]+)\b([^>]*)>([^<]*)/g)) {
      const classes = (attrs.match(/\bclass="([^"]*)"/)?.[1] || '').split(/\s+/);
      if (content.includes('›')) {
        assert.ok(classes.includes('text-link'), '跳转箭头应使用 text-link');
      }
      if (classes.includes('panel') || classes.includes('panel-full')) {
        assert.ok(!classes.includes('row'), 'row 会清除卡片的左右内边距');
      }
      if (tag === 'button' && (classes.includes('line-tab') || classes.includes('compact'))) {
        assert.match(attrs, /\bsize="mini"/, '避免原生按钮默认宽度撑开标签或行内操作');
      }
      if (classes.includes('pager')) {
        assert.match(read(page + '.wxss'), /@import\s+["'][^"']*styles\/pager\.wxss["']/);
      }
    }
  });
}
