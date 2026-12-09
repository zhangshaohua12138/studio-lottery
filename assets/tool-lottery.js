/* 抽奖摇号器：名单去重 -> 多奖项滚动抽取 -> 中奖名单 */
(function () {
  'use strict';

  var $ = function (s) { return document.querySelector(s); };
  var poolEl = $('#ltPool');
  var prizeListEl = $('#ltPrizeList');
  var nameEl = $('#lotName');
  var kickerEl = $('#lotKicker');
  var statusEl = $('#ltStatus');
  var poolCountEl = $('#ltPoolCount');
  var resultsEl = $('#lotResults');
  var drawBtn = $('#lotDraw');

  var prizes = [
    { name: '三等奖', count: 3, winners: [] },
    { name: '二等奖', count: 2, winners: [] },
    { name: '一等奖', count: 1, winners: [] }
  ];
  var rolling = false;
  var timer = null;
  var current = null;

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pool() {
    var seen = {};
    return poolEl.value.split(/\r?\n/).map(function (s) { return s.trim(); }).filter(function (s) {
      if (!s || seen[s]) return false;
      seen[s] = 1;
      return true;
    });
  }
  function won() {
    var all = [];
    prizes.forEach(function (p) { all = all.concat(p.winners); });
    return all;
  }
  function remaining() {
    var w = won();
    return pool().filter(function (n) { return w.indexOf(n) === -1; });
  }
  function rnd(n) {
    if (window.crypto && window.crypto.getRandomValues && n > 0) {
      var a = new Uint32Array(1);
      var max = Math.floor(4294967296 / n) * n;
      do { window.crypto.getRandomValues(a); } while (a[0] >= max);
      return a[0] % n;
    }
    return Math.floor(Math.random() * n);
  }
  function nextPrize() {
    for (var i = 0; i < prizes.length; i++) {
      if (prizes[i].winners.length < prizes[i].count) return prizes[i];
    }
    return null;
  }
  function updateCounts() {
    var left = remaining().length;
    poolCountEl.innerHTML = '池内 <b>' + left + '</b> 人';
    if (!rolling) {
      var p = nextPrize();
      if (!p) statusEl.textContent = '全部奖项已抽完';
      else statusEl.textContent = '下一个：' + p.name + '（' + p.winners.length + '/' + p.count + '）';
    }
  }
  function renderPrizes() {
    prizeListEl.innerHTML = prizes.map(function (p, i) {
      return '<div class="lot-prize"><b>' + esc(p.name) + '</b><span>' + p.winners.length + ' / ' + p.count + '</span>' +
        '<button type="button" data-i="' + i + '" aria-label="移除 ' + esc(p.name) + '">×</button></div>';
    }).join('') || '<p class="hint">还没有奖项，先在上面加一个。</p>';
  }
  function renderResults() {
    var groups = prizes.filter(function (p) { return p.winners.length; });
    if (!groups.length) { resultsEl.innerHTML = ''; return; }
    resultsEl.innerHTML = groups.map(function (p) {
      return '<div class="lot-group"><h4>' + esc(p.name) + ' · ' + p.winners.length + ' 人</h4><p>' +
        p.winners.map(function (w) { return '<span>' + esc(w) + '</span>'; }).join('') + '</p></div>';
    }).join('');
  }
  function render() { renderPrizes(); renderResults(); updateCounts(); }

  function startRoll() {
    var p = nextPrize();
    if (!p) { statusEl.textContent = '全部奖项已抽完'; return; }
    var left = remaining();
    if (!left.length) { statusEl.textContent = '名单已经抽空了'; return; }
    current = p;
    rolling = true;
    nameEl.classList.add('rolling');
    drawBtn.textContent = '停下';
    kickerEl.textContent = '正在抽：' + p.name + '（' + (p.winners.length + 1) + '/' + p.count + '）';
    statusEl.textContent = '滚动中…';
    timer = window.setInterval(function () {
      var l = remaining();
      if (!l.length) return;
      nameEl.textContent = l[rnd(l.length)];
    }, 55);
  }

  function stopRoll() {
    window.clearInterval(timer);
    timer = null;
    rolling = false;
    nameEl.classList.remove('rolling');
    drawBtn.textContent = '继续抽';
    var left = remaining();
    if (!left.length) { nameEl.textContent = '名单已经抽空'; updateCounts(); return; }
    var winner = left[rnd(left.length)];
    current.winners.push(winner);
    nameEl.textContent = winner;
    kickerEl.textContent = current.winners.length >= current.count
      ? current.name + ' 已抽完'
      : current.name + ' · ' + current.winners.length + '/' + current.count;
    render();
  }

  drawBtn.addEventListener('click', function () {
    if (rolling) stopRoll(); else startRoll();
  });
  poolEl.addEventListener('input', function () { if (!rolling) { render(); } });

  $('#ltAddPrize').addEventListener('click', function () {
    if (rolling) return;
    var name = $('#ltPrizeName').value.trim();
    var count = parseInt($('#ltPrizeCount').value, 10);
    if (!name) { window.alert('先写奖项名。'); return; }
    if (!count || count < 1) { window.alert('数量至少 1。'); return; }
    prizes.push({ name: name, count: count, winners: [] });
    $('#ltPrizeName').value = '';
    $('#ltPrizeCount').value = '1';
    render();
  });
  $('#ltClearPrizes').addEventListener('click', function () {
    if (rolling) return;
    if (prizes.length && !window.confirm('清空所有奖项和中奖结果？')) return;
    prizes = [];
    nameEl.textContent = '准备开始';
    kickerEl.textContent = '还没有奖项';
    render();
  });
  prizeListEl.addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-i]');
    if (!btn || rolling) return;
    prizes.splice(parseInt(btn.getAttribute('data-i'), 10), 1);
    render();
  });

  $('#lotReset').addEventListener('click', function () {
    if (rolling) return;
    if (!window.confirm('清空中奖结果，名单保留？')) return;
    prizes.forEach(function (p) { p.winners = []; });
    nameEl.textContent = '准备开始';
    kickerEl.textContent = '下一个：' + (prizes[0] ? prizes[0].name : '—');
    render();
  });

  $('#lotCsv').addEventListener('click', function () {
    var lines = ['奖项,序号,姓名'];
    prizes.forEach(function (p) {
      p.winners.forEach(function (w, i) {
        lines.push('"' + p.name.replace(/"/g, '""') + '",' + (i + 1) + ',"' + w.replace(/"/g, '""') + '"');
      });
    });
    if (lines.length === 1) { window.alert('还没有中奖结果。'); return; }
    var blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = '中奖名单.csv';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  });

  render();
})();
