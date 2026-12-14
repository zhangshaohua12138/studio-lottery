/* 抽奖摇号器
   名单（姓名,单位）去重 → 排除名单 → 多奖项滚动抽取（逐个 / 一次抽完）
   → 每次抽取经 store.push('winners') 落一条记录（奖项/姓名/单位/时间/种子）
   → 中奖名单一律从 store.list('winners') 渲染，本地与多设备共用同一套逻辑 */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var store = window.LotteryStore;

  var poolEl = $('#ltPool');
  var exclEl = $('#ltExcl');
  var prizeListEl = $('#ltPrizeList');
  var modeEl = $('#ltMode');
  var nameEl = $('#lotName');
  var unitEl = $('#lotUnit');
  var kickerEl = $('#lotKicker');
  var statusEl = $('#ltStatus');
  var poolCountEl = $('#ltPoolCount');
  var resultsEl = $('#lotResults');
  var auditBody = $('#lotAuditTable tbody');
  var drawBtn = $('#lotDraw');
  var printMeta = $('#printMeta');
  var printBody = $('#printBody');
  var storeFlag = $('#storeStatus');

  var DEMO = '张建国,区政府办公室\n李海涛,区发改委\n王丽娟,区教育局\n赵志强,区卫健委\n' +
    '孙晓梅,区财政局\n周国庆,区住建局\n吴文博,区市场监管局\n郑小燕,区文旅局\n' +
    '冯立军,区人社局\n陈慧敏,区民政局\n褚明远,区生态环境局\n卫思彤,区税务局';

  var S = {
    pool: DEMO,
    excl: '',
    prizes: [
      { name: '三等奖', count: 3 },
      { name: '二等奖', count: 2 },
      { name: '一等奖', count: 1 }
    ],
    mode: 'seq',
    winners: []       // store.list('winners') 的镜像
  };
  var ready = false;
  var rolling = false;
  var busy = false;
  var rollStop = false;

  /* ---------- 工具 ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(ts) {
    var t = new Date(typeof ts === 'number' ? ts : (ts || Date.now()));
    if (isNaN(t.getTime())) t = new Date();
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return t.getFullYear() + '-' + p(t.getMonth() + 1) + '-' + p(t.getDate()) + ' ' +
      p(t.getHours()) + ':' + p(t.getMinutes()) + ':' + p(t.getSeconds());
  }
  function secureSeed() {
    if (window.crypto && window.crypto.getRandomValues) {
      var a = new Uint32Array(1);
      window.crypto.getRandomValues(a);
      return a[0];
    }
    return Math.floor(Math.random() * 4294967296);
  }
  /* 种子取模定位；落在余数死区（不能整除的部分）就重取，保证每个位置等概率 */
  function pickIndex(n, seed) {
    if (n <= 1) return { index: 0, seed: seed };
    var max = Math.floor(4294967296 / n) * n;
    var s = seed;
    var guard = 0;
    while (s >= max && guard++ < 64) s = secureSeed();
    return { index: s % n, seed: s };
  }
  function rndDisplay(n) {
    return Math.floor((secureSeed() / 4294967296) * n);
  }
  function reduced() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function nextSeq() {
    return S.winners.reduce(function (m, w) { return Math.max(m, Number(w.seq) || 0); }, 0) + 1;
  }

  /* ---------- 名单 ---------- */
  var HEADER_RE = /^(序号|编号|姓名|名字|name|单位|部门)$/i;

  function parsePeople(text) {
    var seen = {};
    var out = [];
    String(text || '').split(/\r?\n/).forEach(function (line) {
      line = line.trim();
      if (!line) return;
      var parts = line.split(/[,\t，;；]+/);
      var name = (parts[0] || '').trim();
      var unit = (parts[1] || '').trim();
      if (!name || HEADER_RE.test(name)) return;
      if (seen[name]) return;          // 重名只算一次
      seen[name] = 1;
      out.push({ name: name, unit: unit });
    });
    return out;
  }
  function people() { return parsePeople(poolEl.value); }
  function excludedNames() {
    var set = {};
    String(exclEl.value || '').split(/[\r\n,，;；\t]+/).forEach(function (s) {
      s = s.trim();
      if (s) set[s] = 1;
    });
    return set;
  }
  function winnersOf(prizeName) {
    return S.winners.filter(function (w) { return w.prize === prizeName; })
      .sort(function (a, b) { return (Number(a.seq) || 0) - (Number(b.seq) || 0); });
  }
  function remainingPeople() {
    var excl = excludedNames();
    var won = {};
    S.winners.forEach(function (w) { won[w.name] = 1; });
    return people().filter(function (p) { return !excl[p.name] && !won[p.name]; });
  }
  function nextPrize() {
    for (var i = 0; i < S.prizes.length; i++) {
      if (winnersOf(S.prizes[i].name).length < S.prizes[i].count) return S.prizes[i];
    }
    return null;
  }

  /* ---------- 渲染 ---------- */
  function renderPrizes() {
    if (!S.prizes.length) {
      prizeListEl.innerHTML = '<p class="hint">还没有奖项，先在上面加一个。</p>';
      return;
    }
    prizeListEl.innerHTML = S.prizes.map(function (p, i) {
      var n = winnersOf(p.name).length;
      var done = n >= p.count;
      return '<div class="lot-prize"><b>' + esc(p.name) + '</b>' +
        '<span' + (done ? ' style="color:var(--accent)"' : '') + '>' + n + ' / ' + p.count + '</span>' +
        '<button type="button" data-i="' + i + '" aria-label="移除 ' + esc(p.name) + '">×</button></div>';
    }).join('');
  }

  function renderResults() {
    var groups = S.prizes.filter(function (p) { return winnersOf(p.name).length; });
    if (!groups.length) { resultsEl.innerHTML = ''; return; }
    resultsEl.innerHTML = groups.map(function (p) {
      var list = winnersOf(p.name);
      return '<div class="lot-group"><h4>' + esc(p.name) + ' · ' + list.length + ' 人</h4><p>' +
        list.map(function (w) {
          return '<span>' + esc(w.name) + (w.dept ? '<i>' + esc(w.dept) + '</i>' : '') + '</span>';
        }).join('') + '</p></div>';
    }).join('');
  }

  function renderAudit() {
    var rows = S.winners.slice().sort(function (a, b) { return (Number(b.seq) || 0) - (Number(a.seq) || 0); });
    if (!rows.length) {
      auditBody.innerHTML = '<tr><td colspan="5" class="seed">还没有抽取记录。</td></tr>';
      return;
    }
    auditBody.innerHTML = rows.slice(0, 40).map(function (r, i) {
      return '<tr><td class="seed">' + (rows.length - i) + '</td><td>' + esc(r.prize) + '</td><td>' + esc(r.name) +
        '</td><td class="seed">' + esc(fmt(r.ts)) + '</td><td class="seed">' + esc(r.seed) + '</td></tr>';
    }).join('');
  }

  function renderPrint() {
    var rows = [];
    var n = 0;
    S.prizes.forEach(function (p) {
      winnersOf(p.name).forEach(function (w) {
        n++;
        rows.push('<tr><td class="num">' + n + '</td><td>' + esc(p.name) + '</td><td>' + esc(w.name) +
          '</td><td>' + esc(w.dept || '—') + '</td><td>' + esc(fmt(w.ts)) + '</td></tr>');
      });
    });
    /* 配置里已删除、但记录还留着的奖项也补进纸面，免得漏人 */
    S.winners.forEach(function (w) {
      if (!S.prizes.some(function (p) { return p.name === w.prize; })) {
        n++;
        rows.push('<tr><td class="num">' + n + '</td><td>' + esc(w.prize) + '</td><td>' + esc(w.name) +
          '</td><td>' + esc(w.dept || '—') + '</td><td>' + esc(fmt(w.ts)) + '</td></tr>');
      }
    });
    printBody.innerHTML = rows.join('') || '<tr class="empty-row"><td colspan="5"></td></tr>';
    printMeta.textContent = '参与 ' + people().length + ' 人 · 中奖 ' + n + ' 人 · 生成于 ' + fmt();
  }

  function paintButton() {
    if (!ready) { drawBtn.textContent = '加载中…'; return; }
    if (rolling) { drawBtn.textContent = '停下'; return; }
    if (busy) { drawBtn.textContent = '抽取中…'; return; }
    if (!nextPrize()) { drawBtn.textContent = '全部抽完'; return; }
    drawBtn.textContent = S.mode === 'all' ? '一次性抽完' : '开始抽奖';
  }

  function updateStatus() {
    var left = remainingPeople().length;
    poolCountEl.innerHTML = '池内 <b>' + left + '</b> 人 / 共 ' + people().length;
    if (rolling) return;
    var p = nextPrize();
    if (!S.prizes.length) {
      statusEl.textContent = '还没有奖项';
      kickerEl.textContent = '先加一个奖项';
    } else if (!p) {
      statusEl.textContent = '全部奖项已抽完';
      kickerEl.textContent = '全部抽完 · 共 ' + S.winners.length + ' 人';
    } else {
      statusEl.textContent = '下一个：' + p.name + '（' + winnersOf(p.name).length + '/' + p.count + '）';
      kickerEl.textContent = '下一个：' + p.name + '（剩 ' + (p.count - winnersOf(p.name).length) + ' 个名额）';
    }
  }

  function render() {
    renderPrizes();
    renderResults();
    renderAudit();
    renderPrint();
    updateStatus();
    paintButton();
  }

  /* ---------- 滚动动画（requestAnimationFrame 驱动，不叠加定时器） ---------- */
  function roll(duration) {
    return new Promise(function (resolve) {
      var settled = false;
      var guard = null;
      function finish() {
        if (settled) return;
        settled = true;
        if (guard) clearTimeout(guard);
        resolve();
      }
      /* 切到后台时 rAF 会暂停，用定时器兜底，避免一直卡在「滚动中」 */
      guard = setTimeout(finish, duration + 800);
      var t0 = performance.now();
      var lastPaint = 0;
      function frame(now) {
        var remain = remainingPeople();
        if (!remain.length) { finish(); return; }
        if (now - lastPaint > 52) {
          lastPaint = now;
          var p = remain[rndDisplay(remain.length)];
          nameEl.textContent = p.name;
          unitEl.textContent = p.unit || '';
        }
        if ((now - t0) / duration < 1 && !rollStop) {
          requestAnimationFrame(frame);
        } else {
          finish();
        }
      }
      requestAnimationFrame(frame);
    });
  }

  /* ---------- 抽取 ---------- */
  function drawOne(duration) {
    var prize = nextPrize();
    if (!prize) { statusEl.textContent = '全部奖项已抽完'; return Promise.resolve(false); }
    if (!remainingPeople().length) {
      statusEl.textContent = '池内没有人可抽（检查排除名单）';
      nameEl.textContent = '名单抽空';
      unitEl.textContent = '';
      return Promise.resolve(false);
    }

    rolling = true;
    rollStop = false;
    paintButton();
    kickerEl.textContent = '正在抽：' + prize.name + '（' + (winnersOf(prize.name).length + 1) + '/' + prize.count + '）';
    statusEl.textContent = '滚动中…';
    nameEl.classList.add('rolling');

    return roll(duration).then(function () {
      rolling = false;
      nameEl.classList.remove('rolling');

      var remain = remainingPeople();
      if (!remain.length) {
        nameEl.textContent = '名单抽空';
        unitEl.textContent = '';
        render();
        return false;
      }
      var seed = secureSeed();
      var pick = pickIndex(remain.length, seed);
      var person = remain[pick.index];
      var rec = {
        prize: prize.name,
        name: person.name,
        dept: person.unit || '',
        ts: Date.now(),
        seed: pick.seed,
        seq: nextSeq()
      };

      nameEl.textContent = person.name;
      unitEl.textContent = person.unit || '';

      return store.push('winners', rec).then(function (saved) {
        S.winners.unshift(saved);
        render();
        return true;
      });
    });
  }

  function drawAll() {
    busy = true;
    drawBtn.disabled = true;
    paintButton();
    var step = reduced() ? 260 : 560;
    var run = function () {
      if (!nextPrize() || !remainingPeople().length) return Promise.resolve();
      return drawOne(step).then(function (ok) {
        if (!ok) return;
        return sleep(180).then(run);
      });
    };
    return run().then(function () {
      busy = false;
      drawBtn.disabled = false;
      render();
      var p = nextPrize();
      statusEl.textContent = p ? '还剩：' + p.name : '全部奖项已抽完';
    });
  }

  /* ---------- 交互 ---------- */
  drawBtn.addEventListener('click', function () {
    if (!ready || busy) return;
    if (rolling) { rollStop = true; return; }
    if (!nextPrize()) { statusEl.textContent = '全部奖项已抽完，可清空结果重来'; return; }
    if (!remainingPeople().length) { statusEl.textContent = '池内没有人可抽'; return; }
    if (S.mode === 'all') drawAll();
    else drawOne(reduced() ? 320 : 1300);
  });

  var poolTimer = null;
  poolEl.addEventListener('input', function () {
    if (!ready) return;
    window.clearTimeout(poolTimer);
    poolTimer = window.setTimeout(function () {
      S.pool = poolEl.value;
      store.set('pool', S.pool);
      if (!rolling && !busy) render();
    }, 250);
  });
  var exclTimer = null;
  exclEl.addEventListener('input', function () {
    if (!ready) return;
    window.clearTimeout(exclTimer);
    exclTimer = window.setTimeout(function () {
      S.excl = exclEl.value;
      store.set('exclude', S.excl);
      if (!rolling && !busy) render();
    }, 250);
  });

  modeEl.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-mode]');
    if (!btn) return;
    S.mode = btn.getAttribute('data-mode');
    Array.prototype.forEach.call(modeEl.querySelectorAll('button'), function (b) {
      b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
    });
    store.set('mode', S.mode);
    paintButton();
  });

  $('#ltAddPrize').addEventListener('click', function () {
    if (!ready || rolling || busy) return;
    var name = $('#ltPrizeName').value.trim();
    var count = parseInt($('#ltPrizeCount').value, 10);
    if (!name) { window.alert('先写奖项名。'); return; }
    if (!count || count < 1) { window.alert('数量至少 1。'); return; }
    S.prizes.push({ name: name, count: Math.min(count, 50) });
    $('#ltPrizeName').value = '';
    $('#ltPrizeCount').value = '1';
    store.set('prizes', S.prizes);
    render();
  });

  $('#ltClearPrizes').addEventListener('click', function () {
    if (!ready || rolling || busy) return;
    if (S.prizes.length && !window.confirm('清空所有奖项和中奖结果？')) return;
    S.prizes = [];
    store.set('prizes', S.prizes);
    store.clear('winners').then(function () {
      S.winners = [];
      nameEl.textContent = '准备开始';
      unitEl.textContent = '';
      render();
    });
  });

  prizeListEl.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-i]');
    if (!btn || rolling || busy) return;
    var i = parseInt(btn.getAttribute('data-i'), 10);
    var p = S.prizes[i];
    if (!p) return;
    if (winnersOf(p.name).length && !window.confirm('「' + p.name + '」已有中奖结果，只删奖项、保留记录？')) return;
    S.prizes.splice(i, 1);
    store.set('prizes', S.prizes);
    render();
  });

  $('#ltDemo').addEventListener('click', function () {
    if (!ready || rolling || busy) return;
    if (poolEl.value.trim() && !window.confirm('用演示名单覆盖当前名单？')) return;
    poolEl.value = DEMO;
    S.pool = DEMO;
    store.set('pool', DEMO);
    render();
  });

  $('#lotReset').addEventListener('click', function () {
    if (!ready || rolling || busy) return;
    if (!S.winners.length) { window.alert('还没有中奖结果。'); return; }
    if (!window.confirm('清空中奖结果（名单和奖项保留）？')) return;
    store.clear('winners').then(function () {
      S.winners = [];
      nameEl.textContent = '准备开始';
      unitEl.textContent = '';
      render();
    });
  });

  $('#lotCsv').addEventListener('click', function () {
    var rows = [['奖项', '序号', '姓名', '单位', '抽取时间', '随机种子']];
    S.prizes.forEach(function (p) {
      winnersOf(p.name).forEach(function (w, i) {
        rows.push([p.name, i + 1, w.name, w.dept || '', fmt(w.ts), w.seed == null ? '' : w.seed]);
      });
    });
    if (rows.length === 1) { window.alert('还没有中奖结果。'); return; }
    var csv = rows.map(function (r) {
      return r.map(function (v) { return '"' + String(v).replace(/"/g, '""') + '"'; }).join(',');
    }).join('\r\n');
    var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '中奖名单_' + fmt().replace(/[: ]/g, '-') + '.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  });

  /* 打印前刷新纸面内容（main.js 已统一接管 data-print） */
  $('#lotPrint').addEventListener('click', function () { renderPrint(); });

  /* ---------- 数据层状态 ---------- */
  if (store && typeof store.onStatus === 'function') {
    store.onStatus(function (st) {
      storeFlag.textContent = st.label;
      storeFlag.setAttribute('data-mode', st.mode);
      storeFlag.title = st.mode === 'local'
        ? '数据存在本机浏览器；要现场多设备共用，把 window.STUDIO_STORE_MODE 设为 remote'
        : '已连接远端接口，记录在多台设备间共享';
    });
  }

  /* ---------- 启动 ---------- */
  if (!store) {
    statusEl.textContent = '数据层未加载（store-lottery.js 缺失）';
    return;
  }

  Promise.all([
    store.get('pool'),
    store.get('exclude'),
    store.get('prizes'),
    store.get('mode'),
    store.list('winners')
  ]).then(function (r) {
    if (typeof r[0] === 'string') S.pool = r[0];
    if (typeof r[1] === 'string') S.excl = r[1];
    if (Array.isArray(r[2]) && r[2].length) {
      S.prizes = r[2].filter(function (p) { return p && p.name; }).map(function (p) {
        return { name: String(p.name), count: Math.max(1, parseInt(p.count, 10) || 1) };
      });
    }
    if (r[3] === 'all' || r[3] === 'seq') S.mode = r[3];
    if (Array.isArray(r[4])) S.winners = r[4];

    poolEl.value = S.pool;
    exclEl.value = S.excl;
    Array.prototype.forEach.call(modeEl.querySelectorAll('button'), function (b) {
      b.setAttribute('aria-pressed', b.getAttribute('data-mode') === S.mode ? 'true' : 'false');
    });

    var lastWinner = S.winners.slice().sort(function (a, b) { return (Number(a.seq) || 0) - (Number(b.seq) || 0); }).pop();
    if (lastWinner) {
      nameEl.textContent = lastWinner.name;
      unitEl.textContent = lastWinner.dept || '';
    }

    ready = true;
    render();
  }).catch(function () {
    ready = true;
    statusEl.textContent = '数据读取失败，已用默认演示数据';
    render();
  });

  /* 多设备场景：切回页面时拉一次最新记录 */
  var lastRefresh = 0;
  function refreshWinners() {
    if (!ready || rolling || busy) return;
    if (Date.now() - lastRefresh < 2000) return;
    lastRefresh = Date.now();
    store.list('winners').then(function (rows) {
      if (!Array.isArray(rows)) return;
      S.winners = rows;
      render();
    });
  }
  window.addEventListener('focus', refreshWinners);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) refreshWinners(); });
})();
