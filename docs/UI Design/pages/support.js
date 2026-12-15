/*
 * TASAKI CRM UI Design — 本地预览运行时
 * 让导出的 .dc.html 页面无需设计画布即可在浏览器中直接打开。
 * 支持：{{hole}} 插值、<template data-for> 循环、<template data-if> 条件、
 *       onClick / onChange 事件、setState 重新渲染、<dc-import> 子组件。
 */
(function () {
  'use strict';

  var queued = false;
  function schedule() {
    if (queued) return;
    queued = true;
    Promise.resolve().then(function () { queued = false; renderRoot(); });
  }

  class DCLogic {
    constructor(props) { this.props = props || {}; this.state = {}; }
    setState(patch) {
      var p = typeof patch === 'function' ? patch(this.state, this.props) : patch;
      this.state = Object.assign({}, this.state, p);
      schedule();
    }
    forceUpdate() { schedule(); }
  }
  window.DCLogic = DCLogic;

  var HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  var WHOLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;

  function lookup(scope, path) {
    if (path === 'true') return true;
    if (path === 'false') return false;
    if (path === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(path)) return Number(path);
    if (/^(['"]).*\1$/.test(path)) return path.slice(1, -1);
    var cur = scope, keys = path.split('.');
    for (var i = 0; i < keys.length; i++) {
      if (cur == null) return undefined;
      cur = cur[keys[i]];
    }
    return cur;
  }
  function hasHole(str) { HOLE.lastIndex = 0; return HOLE.test(str); }
  function interp(str, scope) {
    return str.replace(HOLE, function (_, p) { var v = lookup(scope, p); return v == null ? '' : String(v); });
  }
  function resolve(str, scope) {
    var m = WHOLE.exec(str);
    return m ? lookup(scope, m[1]) : interp(str, scope);
  }

  function makeClass(code) {
    return new Function('DCLogic', code + '\n;return Component;')(DCLogic);
  }
  function defaults(json) {
    var out = {};
    try {
      var o = JSON.parse(json || '{}');
      Object.keys(o).forEach(function (k) {
        if (k.charAt(0) !== '$' && o[k] && typeof o[k] === 'object' && 'default' in o[k]) out[k] = o[k].default;
      });
    } catch (e) { /* ignore */ }
    return out;
  }
  function kids(el) { return el.content ? el.content.childNodes : el.childNodes; }

  var BOOL = { checked: 1, disabled: 1, selected: 1, readonly: 1, hidden: 1, open: 1, required: 1, multiple: 1 };
  var comps = {};
  function comp(name) {
    if (comps[name]) return comps[name];
    var tpl = document.getElementById('dc-comp-' + name);
    var sc = document.querySelector('script[data-comp="' + name + '"]');
    if (!tpl || !sc) return null;
    comps[name] = { tpl: tpl, cls: makeClass(sc.textContent), defaults: defaults(sc.getAttribute('data-props')) };
    return comps[name];
  }

  function renderList(nodes, scope, out) {
    for (var i = 0; i < nodes.length; i++) renderNode(nodes[i], scope, out);
  }

  function renderNode(n, scope, out) {
    if (n.nodeType === 3) { out.push(document.createTextNode(interp(n.nodeValue, scope))); return; }
    if (n.nodeType !== 1) return;
    var tag = n.localName;

    if (tag === 'template' && n.hasAttribute('data-for')) {
      var list = resolve(n.getAttribute('list') || '', scope) || [];
      var as = n.getAttribute('as') || 'item';
      Array.prototype.forEach.call(list, function (item, i) {
        var s = Object.create(scope);
        s[as] = item;
        s.$index = i;
        renderList(kids(n), s, out);
      });
      return;
    }
    if (tag === 'template' && n.hasAttribute('data-if')) {
      if (resolve(n.getAttribute('value') || '', scope)) renderList(kids(n), scope, out);
      return;
    }
    if (tag === 'dc-import') {
      var c = comp(n.getAttribute('name'));
      if (!c) return;
      var props = {};
      Array.prototype.forEach.call(n.attributes, function (a) {
        if (a.name === 'name' || a.name.indexOf('hint-') === 0) return;
        props[a.name.replace(/-([a-z])/g, function (_, ch) { return ch.toUpperCase(); })] = resolve(a.value, scope);
      });
      var inst = new c.cls(Object.assign({}, c.defaults, props));
      renderList(kids(c.tpl), inst.renderVals() || {}, out);
      return;
    }

    var ns = n.namespaceURI;
    var el = ns && ns !== 'http://www.w3.org/1999/xhtml' ? document.createElementNS(ns, n.localName) : document.createElement(tag);
    Array.prototype.forEach.call(n.attributes, function (a) {
      var name = a.name;
      if (name.indexOf('hint-') === 0) return;
      if (!hasHole(a.value)) { el.setAttribute(name, a.value); return; }
      var v = resolve(a.value, scope);
      if (name.indexOf('on') === 0) {
        if (typeof v === 'function') el.addEventListener(name.slice(2).toLowerCase(), function (e) { v(e); });
        return;
      }
      if (BOOL[name]) {
        if (v && v !== 'false') { el.setAttribute(name, ''); if (name === 'checked') el.checked = true; }
        return;
      }
      if (v === false || v == null || typeof v === 'function') return;
      el.setAttribute(name, String(v));
    });
    var out2 = [];
    renderList(kids(n), scope, out2);
    out2.forEach(function (k) { el.appendChild(k); });
    out.push(el);
  }

  var root, tpl, inst;
  function renderRoot() {
    var out = [];
    renderList(tpl.content.childNodes, inst.renderVals() || {}, out);
    root.replaceChildren.apply(root, out);
  }

  document.addEventListener('DOMContentLoaded', function () {
    tpl = document.getElementById('dc-tpl');
    root = document.getElementById('dc-root');
    var sc = document.getElementById('dc-logic');
    if (!tpl || !root || !sc) return;
    var Cls = makeClass(sc.textContent);
    inst = new Cls(defaults(sc.getAttribute('data-props')));
    renderRoot();
    if (typeof inst.componentDidMount === 'function') inst.componentDidMount();
  });
})();
