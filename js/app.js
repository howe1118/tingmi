(function () {
  'use strict';

  // 第一版：官方 LINE 私訊下單，確認後轉帳付款（見 SPEC.md）。不導向賣貨便。
  var LINE_ID = '@tingmi20';
  var LINE_URL = 'https://line.me/R/ti/p/' + encodeURIComponent(LINE_ID);
  // LINE URL scheme：開啟官方帳號聊天室並帶入訊息（手機 LINE 適用）
  function lineMessageUrl(text) { return 'https://line.me/R/oaMessage/' + encodeURIComponent(LINE_ID) + '/?' + encodeURIComponent(text); }
  var CATEGORIES = ['洋裝', '套裝', '上衣', '外套', '褲子'];
  var CAT_EN = { '洋裝': 'Dresses', '套裝': 'Sets', '上衣': 'Tops', '外套': 'Outer', '褲子': 'Pants' };
  var PRODUCTS = window.TINGMI_PRODUCTS || [];
  var app = document.getElementById('app');

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) { return 'NT$' + Number(n).toLocaleString('en-US'); }
  function bySku(sku) {
    var k = String(sku).toUpperCase();
    for (var i = 0; i < PRODUCTS.length; i++) if (PRODUCTS[i].sku.toUpperCase() === k) return PRODUCTS[i];
    return null;
  }
  function cover(p) { return p.photos && p.photos.length ? p.photos[0].src : ''; }
  function modelPhoto(p, n) {
    var list = (p.photos || []).filter(function (x) { return !x.flat; });
    return list.length ? list[Math.min(n || 0, list.length - 1)].src : cover(p);
  }
  function imgTag(src, alt, eager) {
    if (!src) return '<div class="noimg">圖片待補</div>';
    return '<img src="' + esc(src) + '" alt="' + esc(alt) + '"' + (eager ? '' : ' loading="lazy"') + ' decoding="async">';
  }
  function normalize(s) { return String(s || '').toUpperCase().replace(/[#＃\s【】]/g, ''); }

  function card(p) {
    return '<a class="card" href="#/p/' + encodeURIComponent(p.sku) + '">' +
      '<div class="card-img">' + imgTag(cover(p), p.title) + '<span class="badge">預購</span></div>' +
      '<div class="card-body"><div class="card-sku">#' + esc(p.sku) + '</div>' +
      '<div class="card-name">' + esc(p.title) + '</div>' +
      '<div class="price">' + money(p.price) + '</div>' +
      '<div class="dots">' + p.colors.map(function (c) { return '<i>' + esc(c) + '</i>'; }).join('') + '</div>' +
      '</div></a>';
  }
  function grid(list) {
    if (!list.length) return '<p class="empty">找不到符合的商品。<br>可以私訊官方 LINE <a href="' + LINE_URL + '" target="_blank" rel="noopener"><b>@tingmi20</b></a> 問問看。</p>';
    return '<div class="grid">' + list.map(card).join('') + '</div>';
  }
  function chips(active) {
    var all = [['全部', '#/shop']].concat(CATEGORIES.map(function (c) { return [c, '#/shop/' + encodeURIComponent(c)]; }));
    return '<div class="chips" role="tablist">' + all.map(function (a) {
      var on = (active || '全部') === a[0];
      return '<a class="chip' + (on ? ' on' : '') + '" href="' + a[1] + '"' + (on ? ' aria-current="true"' : '') + '>' + esc(a[0]) + '</a>';
    }).join('') + '</div>';
  }

  // ---------- 頁面 ----------
  function viewHome() {
    var tiles = CATEGORIES.map(function (c) {
      var p = PRODUCTS.filter(function (x) { return x.category === c; })[0];
      return p ? '<a class="cat-tile" href="#/shop/' + encodeURIComponent(c) + '">' + imgTag(modelPhoto(p, 0), c) + '<span>' + esc(c) + '</span></a>' : '';
    }).join('');
    var tryon = ['5923', '6890', '2877', '60091', '3036', '1802', '6607', 'X698']
      .map(bySku).filter(Boolean).map(function (p) {
        return '<a class="tryon-card" href="#/p/' + encodeURIComponent(p.sku) + '">' + imgTag(modelPhoto(p, 1), p.title) +
          '<span class="tryon-tag">穿搭示意</span><span class="tryon-cap">#' + esc(p.sku) + ' ' + esc(p.name) + '</span></a>';
      }).join('');
    return '' +
      '<section class="hero-brand" aria-label="TingMi 庭秘">' +
      '<span class="hb-blob a" aria-hidden="true"></span><span class="hb-blob b" aria-hidden="true"></span><span class="hb-rose" aria-hidden="true"></span>' +
      '<div class="hb-arch">' +
      '<div class="hb-kicker">Winter Pre-order</div>' +
      '<h1 class="hb-logo"><img src="images/brand/logo.png" alt="TingMi 庭秘" width="788" height="478"></h1>' +
      '<div class="hb-zh">庭　秘</div>' +
      '<div class="hb-rule" aria-hidden="true"><i></i></div>' +
      '<p class="hb-tag">純慾・都市・質感女裝</p>' +
      '<p class="hb-sub">台中一中街門市｜直播｜官方 LINE 下單<br>全館預購中・預計 7～30 天出貨</p>' +
      '<div class="hb-cta"><a class="btn primary" href="#/shop">逛全部商品</a><a class="btn ghost" href="#/search">輸入貨號找款</a></div>' +
      '</div></section>' +

      '<section class="section"><div class="section-head"><h2>分類<span class="en">Category</span></h2></div>' +
      '<div class="cat-tiles">' + tiles + '</div></section>' +

      '<section class="section"><div class="section-head"><h2>試穿看看<span class="en">Try-on</span></h2></div>' +
      '<div class="tryon-rail">' + tryon + '</div>' +
      '<p class="tryon-note">以上為固定模特的穿搭示意，實際顏色以商品為準。</p></section>' +

      '<section class="section"><div class="section-head"><h2>新品預購<span class="en">New In</span></h2><a href="#/shop">看全部 ' + PRODUCTS.length + ' 款</a></div></section>' +
      grid(PRODUCTS.slice(0, 8)) +

      '<section class="section"><div class="section-head"><h2>門市資訊<span class="en">Store</span></h2></div>' +
      '<div class="store-card"><h3>TingMi 庭秘・台中一中街門市</h3>' +
      '<div class="store-rows">' +
      '<div class="store-row"><b>地址</b><span>台中一中街商圈 <span class="todo">（詳細地址待提供）</span></span></div>' +
      '<div class="store-row"><b>營業時間</b><span><span class="todo">待提供</span></span></div>' +
      '<div class="store-row"><b>現貨詢問</b><span>官方 LINE @tingmi20</span></div>' +
      '</div>' +
      '<div class="channel-list"><div class="channel"><strong>門市</strong>一中街試穿</div><div class="channel"><strong>直播</strong>新款搶先看</div><div class="channel"><strong>LINE</strong>私訊下單</div></div>' +
      '<a class="btn primary block" href="' + LINE_URL + '" target="_blank" rel="noopener">加官方 LINE 問現貨</a></div></section>';
  }

  function viewShop(cat) {
    var list = cat ? PRODUCTS.filter(function (p) { return p.category === cat; }) : PRODUCTS;
    return chips(cat) +
      '<div class="section" style="padding-top:6px"><div class="section-head"><h2>' + esc(cat || '全部商品') +
      '<span class="en">' + esc(cat ? CAT_EN[cat] : 'All') + '</span></h2><span class="muted" style="font-size:13px">' + list.length + ' 款</span></div></div>' +
      grid(list);
  }

  function search(q) {
    var n = normalize(q);
    if (!n) return [];
    var exact = PRODUCTS.filter(function (p) { return normalize(p.sku) === n; });
    var rest = PRODUCTS.filter(function (p) {
      return exact.indexOf(p) < 0 && (normalize(p.sku).indexOf(n) >= 0 || normalize(p.name).indexOf(n) >= 0);
    });
    return exact.concat(rest);
  }
  function viewSearch(q) {
    var res = search(q);
    return '<div class="search-box"><form id="searchForm" role="search">' +
      '<input id="q" type="search" inputmode="search" enterkeyhint="search" placeholder="輸入貨號，例如 5923" value="' + esc(q) + '" aria-label="搜尋貨號或商品名稱">' +
      '<button class="btn primary" type="submit">搜尋</button></form></div>' +
      (q ? '<p class="search-hint">「' + esc(q) + '」找到 ' + res.length + ' 款</p>' + grid(res)
         : '<p class="search-hint">貨號可以在直播或商品名稱後面的 # 看到。</p>');
  }

  function viewProduct(sku) {
    var p = bySku(sku);
    if (!p) return '<p class="empty">找不到這個商品。<br><a class="btn ghost" href="#/shop" style="margin-top:12px">回到全部商品</a></p>';
    var photos = p.photos || [];
    var hasSize = p.sizes.length > 0;
    var notes = p.variants.filter(function (v) { return v.note; }).map(function (v) { return v.note; });
    notes = notes.filter(function (n, i) { return notes.indexOf(n) === i; });
    return '<a class="back-link" href="javascript:history.back()">← 返回</a>' +
      '<div class="pdp"><div>' +
      '<div class="pdp-gallery"><div class="pdp-track" id="track">' +
      (photos.length ? photos.map(function (x, i) { return imgTag(x.src, p.title + (x.color ? ' ' + x.color : ''), i === 0); }).join('') : '<div class="noimg">圖片待補</div>') +
      '</div><span class="badge">預購</span><span class="pdp-counter" id="counter">1 / ' + Math.max(photos.length, 1) + '</span></div>' +
      '<div class="thumbs" id="thumbs">' + photos.map(function (x, i) {
        return '<button type="button" data-i="' + i + '" class="' + (i === 0 ? 'on' : '') + '" aria-label="第 ' + (i + 1) + ' 張' + (x.color ? '，' + esc(x.color) : '') + '">' + imgTag(x.src, '') + '</button>';
      }).join('') + '</div></div>' +

      '<div class="pdp-info"><div class="pdp-sku">貨號 #' + esc(p.sku) + '・' + esc(p.category) + '</div>' +
      '<h1 class="pdp-title">' + esc(p.title) + '</h1>' +
      '<div class="pdp-price">' + money(p.price) + '</div>' +
      '<div class="preorder-box"><b>預購</b>全館預購，下單後預計 7～30 天出貨。想問現貨請私訊官方 LINE <a href="' + LINE_URL + '" target="_blank" rel="noopener"><u>@tingmi20</u></a>。</div>' +

      '<div class="opt-group"><div class="opt-label">顏色 <span id="colorPicked">請選擇</span></div><div class="opt-list" id="colors">' +
      p.colors.map(function (c) { return '<button type="button" class="opt" data-color="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div></div>' +

      (hasSize ? '<div class="opt-group"><div class="opt-label">尺寸 <span id="sizePicked">請選擇</span></div><div class="opt-list" id="sizes">' +
        p.sizes.map(function (s) { return '<button type="button" class="opt" data-size="' + esc(s) + '">' + esc(s) + '</button>'; }).join('') + '</div></div>'
        : '<div class="opt-group"><div class="opt-label">尺寸</div><div class="opt-note">目前未分尺寸，尺寸細節請私訊官方 LINE 確認。</div></div>') +
      (notes.length ? '<div class="opt-note">規格備註：' + esc(notes.join('、')) + '</div>' : '') +

      '<dl class="spec-table">' +
      '<div><dt>販售狀態</dt><dd>預購中（預計 7～30 天出貨）</dd></div>' +
      '<div><dt>可選規格</dt><dd>' + esc(p.variants.map(function (v) { return v.label; }).join('、')) + '</dd></div>' +
      '<div><dt>材質／彈性</dt><dd class="muted">待核對，請私訊官方 LINE</dd></div>' +
      '<div><dt>下單方式</dt><dd>官方 LINE @tingmi20 私訊下單</dd></div>' +
      '<div><dt>付款方式</dt><dd>訂單確認後以轉帳付款</dd></div>' +
      '</dl></div></div>' +

      '<div class="pdp-cta"><div class="picked" id="pickedLine">請先選擇' + (hasSize ? '顏色和尺寸' : '顏色') + '</div>' +
      '<button type="button" class="btn primary block" id="goBtn">LINE 私訊下單</button></div>';
  }

  // ---------- 商品頁互動 ----------
  function bindProduct(p) {
    var state = { color: null, size: null };
    var track = document.getElementById('track');
    var counter = document.getElementById('counter');
    var thumbs = document.getElementById('thumbs');
    var hasSize = p.sizes.length > 0;
    if (p.colors.length === 1) state.color = p.colors[0];
    if (hasSize && p.sizes.length === 1) state.size = p.sizes[0];

    function goTo(i) { if (track) track.scrollTo({ left: track.clientWidth * i, behavior: 'smooth' }); }
    if (track) track.addEventListener('scroll', function () {
      var i = Math.round(track.scrollLeft / Math.max(track.clientWidth, 1));
      counter.textContent = (i + 1) + ' / ' + track.children.length;
      [].forEach.call(thumbs.children, function (b, j) { b.classList.toggle('on', j === i); });
    }, { passive: true });
    thumbs.addEventListener('click', function (e) { var b = e.target.closest('button'); if (b) goTo(+b.dataset.i); });

    function variant() {
      for (var i = 0; i < p.variants.length; i++) {
        var v = p.variants[i];
        if (v.color === state.color && (!hasSize || v.size === state.size)) return v;
      }
      return null;
    }
    function render() {
      [].forEach.call(document.querySelectorAll('#colors .opt'), function (b) { b.classList.toggle('on', b.dataset.color === state.color); });
      [].forEach.call(document.querySelectorAll('#sizes .opt'), function (b) {
        b.classList.toggle('on', b.dataset.size === state.size);
        b.disabled = !!state.color && !p.variants.some(function (v) { return v.color === state.color && v.size === b.dataset.size; });
      });
      document.getElementById('colorPicked').textContent = state.color || '請選擇';
      var sp = document.getElementById('sizePicked'); if (sp) sp.textContent = state.size || '請選擇';
      var line = document.getElementById('pickedLine');
      line.classList.remove('warn');
      var v = variant();
      line.textContent = v ? '已選：' + state.color + (hasSize ? ' / ' + state.size : '') + ''
                           : !state.color ? '請先選擇' + (hasSize && !state.size ? '顏色和尺寸' : '顏色')
                           : '已選 ' + state.color + '，請再選擇尺寸';
    }
    document.getElementById('colors').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b) return;
      state.color = b.dataset.color;
      if (state.size && !p.variants.some(function (v) { return v.color === state.color && v.size === state.size; })) state.size = null;
      var idx = (p.photos || []).findIndex(function (x) { return x.color === state.color; });
      if (idx >= 0) goTo(idx);
      render();
    });
    var sizes = document.getElementById('sizes');
    if (sizes) sizes.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || b.disabled) return;
      state.size = b.dataset.size; render();
    });
    document.getElementById('goBtn').addEventListener('click', function () {
      var v = variant();
      if (!v) {
        var line = document.getElementById('pickedLine');
        line.textContent = '請先選擇' + (!state.color ? '顏色' : '尺寸') + '，再用 LINE 下單';
        line.classList.add('warn');
        (document.getElementById(!state.color ? 'colors' : 'sizes') || document.body).scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }
      openGo(p, v);
    });
    render();
  }

  // ---------- 跳轉提醒 ----------
  var modal = document.getElementById('goModal');
  var copyText = '';
  function openGo(p, v) {
    copyText = '您好，我想預購：\n' +
      p.title + ' #' + p.sku + '\n' +
      '顏色：' + v.color + '\n' +
      (v.size ? '尺寸：' + v.size + '\n' : '') +
      (v.note ? '備註：' + v.note + '\n' : '') +
      '數量：1\n' +
      '售價：' + money(p.price) + '\n' +
      '麻煩幫我確認訂單和轉帳資訊，謝謝！';
    document.getElementById('goMsg').textContent = copyText;
    document.getElementById('goLink').href = lineMessageUrl(copyText);
    modal.hidden = false;
    document.getElementById('goLink').focus();
  }
  function closeGo() { modal.hidden = true; }
  document.getElementById('goClose').addEventListener('click', closeGo);
  modal.addEventListener('click', function (e) { if (e.target === modal) closeGo(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !modal.hidden) closeGo(); });
  document.getElementById('goLink').addEventListener('click', function () { setTimeout(closeGo, 300); });
  document.getElementById('goCopy').addEventListener('click', function () {
    function done() { toast('已複製，貼到官方 LINE 就能下單'); }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(copyText).then(done, fallback);
    else fallback();
    function fallback() {
      var t = document.createElement('textarea'); t.value = copyText; t.setAttribute('readonly', '');
      t.style.position = 'fixed'; t.style.top = '0'; t.style.opacity = '0';
      document.body.appendChild(t); t.focus(); t.select(); t.setSelectionRange(0, copyText.length);
      var ok = false; try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      if (ok) done(); else toast('無法自動複製，請長按上方訊息選取複製');
      document.body.removeChild(t);
    }
  });
  function toast(msg) {
    var t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 1800);
  }

  // ---------- 路由 ----------
  function route() {
    var h = location.hash.replace(/^#\/?/, '');
    var qi = h.indexOf('?'); var path = qi >= 0 ? h.slice(0, qi) : h; var query = qi >= 0 ? h.slice(qi + 1) : '';
    var parts = path.split('/').map(decodeURIComponent);
    var params = {}; query.split('&').forEach(function (kv) { if (!kv) return; var a = kv.split('='); params[decodeURIComponent(a[0])] = decodeURIComponent((a[1] || '').replace(/\+/g, ' ')); });
    var tab = 'home', title = 'TingMi 庭秘｜質感女裝・全館預購';
    closeGo();

    if (parts[0] === 'p' && parts[1]) {
      var p = bySku(parts[1]); tab = '';
      app.innerHTML = viewProduct(parts[1]);
      if (p) { bindProduct(p); title = p.title + ' #' + p.sku + '｜TingMi 庭秘'; }
    } else if (parts[0] === 'shop') {
      var cat = CATEGORIES.indexOf(parts[1]) >= 0 ? parts[1] : '';
      tab = 'shop'; app.innerHTML = viewShop(cat); title = (cat || '全部商品') + '｜TingMi 庭秘';
    } else if (parts[0] === 'search') {
      tab = 'search'; app.innerHTML = viewSearch(params.q || ''); title = '搜尋｜TingMi 庭秘';
      var form = document.getElementById('searchForm'); var input = document.getElementById('q');
      form.addEventListener('submit', function (e) {
        e.preventDefault(); var v = input.value.trim();
        location.hash = '#/search' + (v ? '?q=' + encodeURIComponent(v) : ''); input.blur();
      });
      if (!params.q) input.focus();
    } else {
      app.innerHTML = viewHome();
    }
    document.title = title;
    [].forEach.call(document.querySelectorAll('.tabbar a[data-tab]'), function (a) { a.classList.toggle('on', a.dataset.tab === tab); });
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  route();
})();
