/* 抽奖摇号器 · 数据层适配器
   两种实现：local（localStorage，前缀 studio-lottery-）/ remote（REST）
   统一方法：get / set / list / push / remove / clear，全部返回 Promise
   切换：window.STUDIO_STORE_MODE = 'local' | 'remote'（也可用 ?store=remote）
   remote 出错自动回退 local，并把状态通过 window 事件与 label() 暴露给界面 */
(function (global) {
  'use strict';

  var TOOL = 'lottery';
  var PREFIX = 'studio-lottery-';
  var API = String(global.STUDIO_API || '/api').replace(/\/+$/, '');
  var TIMEOUT = 5000;

  var mode = global.STUDIO_STORE_MODE === 'remote' ? 'remote' : 'local';
  try {
    var q = new URLSearchParams(location.search).get('store');
    if (q === 'remote' || q === 'local') mode = q;
  } catch (e) {}
  var degraded = false;

  /* ---------- 小工具 ---------- */
  function uid() {
    if (global.crypto && global.crypto.randomUUID) {
      try { return global.crypto.randomUUID(); } catch (e) {}
    }
    return 'id-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }
  function clone(v) {
    if (v === null || v === undefined) return v;
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }

  /* ---------- local 实现 ---------- */
  var local = {
    get: function (key) {
      try {
        var raw = localStorage.getItem(PREFIX + key);
        return raw === null ? null : JSON.parse(raw);
      } catch (e) { return null; }
    },
    set: function (key, val) {
      try {
        localStorage.setItem(PREFIX + key, JSON.stringify(val));
        return true;
      } catch (e) { return false; }
    },
    list: function (coll) {
      try {
        var raw = localStorage.getItem(PREFIX + 'records-' + coll);
        var arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch (e) { return []; }
    },
    write: function (coll, arr) {
      try { localStorage.setItem(PREFIX + 'records-' + coll, JSON.stringify(arr)); } catch (e) {}
    }
  };

  /* ---------- remote 实现 ---------- */
  function api(path, opts) {
    var o = opts || {};
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = null;
    if (ctrl) {
      timer = setTimeout(function () { ctrl.abort(); }, TIMEOUT);
      o.signal = ctrl.signal;
    }
    o.headers = Object.assign({ 'Content-Type': 'application/json' }, o.headers || {});
    return fetch(API + '/' + TOOL + path, o).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      if (res.status === 204) return null;
      return res.text().then(function (t) {
        if (!t) return null;
        try { return JSON.parse(t); } catch (e) { return null; }
      });
    }).then(function (json) {
      if (timer) clearTimeout(timer);
      return json;
    }, function (err) {
      if (timer) clearTimeout(timer);
      throw err;
    });
  }

  /* ---------- 状态播报 ---------- */
  function label() {
    if (mode === 'local') return degraded ? '本地模式（远端不可用）' : '本地模式';
    return degraded ? '本地模式（已回退）' : '已连接';
  }
  function announce() {
    var detail = { mode: degraded ? 'local' : mode, configured: mode, degraded: degraded, label: label() };
    try {
      global.dispatchEvent(new CustomEvent('studio-store-status', { detail: detail }));
    } catch (e) {}
  }
  function fail() {
    if (!degraded) { degraded = true; announce(); }
  }

  /* ---------- 对外方法 ---------- */
  function get(key) {
    if (mode === 'remote' && !degraded) {
      return api('/state?key=' + encodeURIComponent(key)).then(function (json) {
        if (json && typeof json === 'object' && 'value' in json) return json.value;
        if (json !== null && json !== undefined) return json;
        return local.get(key);
      }).catch(function () { fail(); return local.get(key); });
    }
    return Promise.resolve(local.get(key));
  }

  function set(key, val) {
    local.set(key, val);          // 本地始终留副本，断网也能继续用
    if (mode === 'remote' && !degraded) {
      return api('/state', {
        method: 'PUT',
        body: JSON.stringify({ key: key, value: val })
      }).then(function () { return true; }).catch(function () { fail(); return true; });
    }
    return Promise.resolve(true);
  }

  function list(coll) {
    if (mode === 'remote' && !degraded) {
      return api('/items?collection=' + encodeURIComponent(coll)).then(function (json) {
        var arr = Array.isArray(json) ? json : (json && Array.isArray(json.items) ? json.items : null);
        if (!arr) throw new Error('bad payload');
        local.write(coll, arr);
        return clone(arr);
      }).catch(function () { fail(); return clone(local.list(coll)); });
    }
    return Promise.resolve(clone(local.list(coll)));
  }

  function push(coll, item) {
    var rec = Object.assign({}, item, {
      id: (item && item.id) || uid(),
      createdAt: (item && item.createdAt) || new Date().toISOString()
    });
    var arr = local.list(coll);
    arr.unshift(rec);
    local.write(coll, arr);

    if (mode === 'remote' && !degraded) {
      var body = Object.assign({ collection: coll }, rec);
      return api('/items', { method: 'POST', body: JSON.stringify(body) })
        .then(function (json) {
          return json && typeof json === 'object' ? Object.assign({}, rec, json) : rec;
        })
        .catch(function () { fail(); return rec; });
    }
    return Promise.resolve(rec);
  }

  function remove(coll, id) {
    var arr = local.list(coll).filter(function (r) { return String(r.id) !== String(id); });
    local.write(coll, arr);
    if (mode === 'remote' && !degraded) {
      return api('/items/' + encodeURIComponent(id) + '?collection=' + encodeURIComponent(coll), { method: 'DELETE' })
        .then(function () { return true; }).catch(function () { fail(); return true; });
    }
    return Promise.resolve(true);
  }

  function clear(coll) {
    local.write(coll, []);
    if (mode === 'remote' && !degraded) {
      return api('/items?collection=' + encodeURIComponent(coll), { method: 'DELETE' })
        .then(function () { return true; }).catch(function () { fail(); return true; });
    }
    return Promise.resolve(true);
  }

  var listeners = [];
  function onStatus(cb) {
    if (typeof cb === 'function') listeners.push(cb);
    if (typeof cb === 'function') cb(status());
    return function () {
      var i = listeners.indexOf(cb);
      if (i >= 0) listeners.splice(i, 1);
    };
  }
  function status() {
    return { mode: degraded ? 'local' : mode, configured: mode, degraded: degraded, label: label() };
  }
  global.addEventListener('studio-store-status', function (e) {
    listeners.forEach(function (cb) { try { cb(e.detail); } catch (err) {} });
  });

  global.LotteryStore = {
    tool: TOOL,
    get: get,
    set: set,
    list: list,
    push: push,
    remove: remove,
    clear: clear,
    mode: function () { return degraded ? 'local' : mode; },
    label: label,
    status: status,
    onStatus: onStatus
  };
})(window);
