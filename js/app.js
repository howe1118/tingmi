(function () {
  'use strict';

  // 下單方式（見 SPEC.md）：
  // - 購物車多款一起結帳，在官網填收件資料送出，由網站後台結單；付款只開放轉帳。
  // - 保留「LINE 詢問／下單」：開啟官方 LINE 並帶入訊息。
  // - 不導向賣貨便。
  var LINE_ID = '@tingmi20';
  var LINE_URL = 'https://line.me/R/ti/p/' + encodeURIComponent(LINE_ID);
  function lineMessageUrl(text) { return 'https://line.me/R/oaMessage/' + encodeURIComponent(LINE_ID) + '/?' + encodeURIComponent(text); }
  var API = '/api';
  var CFG = window.TINGMI_CONFIG || {};
  var SHEET_API = String(CFG.sheetApi || '').trim();   // 有填：商品、庫存、訂單都走 Google 試算表後台
  var MODELS_DEFAULT = '庭庭 150cm／36kg｜ㄗㄗ 160cm／40kg';
  var SETTINGS = { splitFee: 60, acceptOrders: true, cod: false, shipFree: 2000, shipFee: 60, payDeadlineText: '下單後 24 小時內', preorderEta: '約 7～30 天', models: MODELS_DEFAULT };
  // 運費：滿門檻免運，否則收運費（門檻與運費在試算表「設定」分頁改）
  // 優惠期間：原價劃掉，顯示優惠價
  function priceHtml(p) {
    return p.listPrice > p.price ? '<span class="sale-tag">' + (p.priceTag ? esc(p.priceTag) : '特價') + '</span>' + money(p.price) + ' <s class="list-price">' + money(p.listPrice) + '</s>' : money(p.price);
  }
  var PAY_SUMMARY = '網銀／ATM 轉帳、無卡匯款（中信、台新）、LINE Pay';
  function shipRule() { return SETTINGS.shipFee > 0 ? '運費 ' + money(SETTINGS.shipFee) + '，滿 ' + money(SETTINGS.shipFree) + ' 免運' : '免運費'; }
  function shipFor(total) { return SETTINGS.shipFee > 0 && total > 0 && total < SETTINGS.shipFree ? SETTINGS.shipFee : 0; }

  // ---------- 優惠：滿額活動（後台公開）＋優惠碼（客人輸入後由後台確認） ----------
  // 這裡只是顯示用的試算，實際金額以後台重新計算為準。
  var PROMOS = [];
  var COUPON = null; // { code, type: amount|rate, off, min }
  var DEMO = /[?&]demo=1\b/.test(location.search);
  var DEMO_COUPONS = { LIVE100: { code: 'LIVE100', type: 'amount', off: 100, min: 1000 }, ONLY5923: { code: 'ONLY5923', type: 'amount', off: 200, min: 0, skus: ['5923'] }, VIP9: { code: 'VIP9', type: 'rate', off: 9, min: 0 } };
  function rateOf(off) { off = +off || 0; if (off > 0 && off < 1) return off; return off >= 10 ? off / 100 : off / 10; }
  function zhe(off) { return String(rateOf(off) * 10).replace(/\.0+$/, '').replace('.', '') + ' 折'; }
  function promoOff(p, total, qty) {
    if (p.type === 'qty') return qty >= p.min ? Math.round(total * (1 - rateOf(p.off))) : 0;
    return total >= p.min ? Math.min(p.off, total) : 0;
  }
  function promoText(p) { return p.type === 'qty' ? '買 ' + p.min + ' 件打 ' + zhe(p.off) : '滿 ' + money(p.min) + ' 折 ' + money(p.off); }
  // lines：[{ sku, subtotal }]，限定貨號的優惠碼要用
  function calcPrice(total, qty, lines) {
    var parts = [], left = total, best = null, bestOff = 0;
    PROMOS.forEach(function (p) { var d = promoOff(p, total, qty); if (d > bestOff) { best = p; bestOff = d; } });
    if (best) { parts.push({ label: best.name, amount: bestOff }); left -= bestOff; }
    var couponErr = '';
    if (COUPON) {
      var skus = COUPON.skus || [], base = left, minBase = total;
      if (skus.length) {
        var el = (lines || []).filter(function (l) { return skus.indexOf(String(l.sku).toUpperCase()) >= 0; }).reduce(function (n, l) { return n + l.subtotal; }, 0);
        base = Math.min(el, left); minBase = el;
      }
      if (skus.length && !minBase) couponErr = '優惠碼 ' + COUPON.code + ' 只能用在 #' + skus.join('、#') + '，購物車裡沒有這些商品';
      else if (minBase < COUPON.min) couponErr = '優惠碼 ' + COUPON.code + ' 要' + (skus.length ? '指定商品' : '商品') + '合計滿 ' + money(COUPON.min) + ' 才能使用';
      else {
        var d = COUPON.type === 'rate' ? Math.round(base * (1 - rateOf(COUPON.off))) : Math.min(COUPON.off, base);
        parts.push({ label: '優惠碼 ' + COUPON.code, amount: d }); left -= d;
      }
    }
    // 下一個差一點就能拿到的優惠，提示客人
    var next = '';
    PROMOS.forEach(function (p) {
      if (next || promoOff(p, total, qty) > bestOff) return;
      if (p.type === 'amount' && total < p.min && p.off > bestOff) next = '再買 ' + money(p.min - total) + ' 就折 ' + money(p.off) + '（' + p.name + '）';
      if (p.type === 'qty' && qty < p.min) next = '再買 ' + (p.min - qty) + ' 件就打 ' + zhe(p.off) + '（' + p.name + '）';
    });
    var ship = shipFor(left);
    return { total: total, parts: parts, discount: total - left, ship: ship, grand: left + ship, next: next, couponErr: couponErr };
  }
  function setCoupon(c) {
    COUPON = c;
    try { if (c) sessionStorage.setItem(COUPON_KEY, JSON.stringify(c)); else sessionStorage.removeItem(COUPON_KEY); } catch (e) { }
  }
  var COUPON_KEY = DEMO ? 'tingmi_coupon_demo' : 'tingmi_coupon';
  try { COUPON = JSON.parse(sessionStorage.getItem(COUPON_KEY) || 'null'); } catch (e) { }
  function discountRows(pr) {
    return pr.parts.map(function (d) { return '<div class="cart-sum sub disc"><span>' + esc(d.label) + '</span><b>-' + money(d.amount) + '</b></div>'; }).join('');
  }
  var SIZE_ORDER = ['XS', 'S', 'M', 'L', 'XL', 'XXL', 'F'];
  var CATEGORIES = ['洋裝', '套裝', '上衣', '外套', '褲子', '裙子', '鞋子'];
  var CAT_EN = { '洋裝': 'Dresses', '套裝': 'Sets', '上衣': 'Tops', '外套': 'Outer', '褲子': 'Pants', '裙子': 'Skirts', '鞋子': 'Shoes' };
  var SHIP_TEXT = { stock: '現貨一週內出貨', preorder: '預購預計 7～30 天出貨' };
  // 預購預計到貨：商品「預計到貨」欄 → 沒填就用「設定」的「預購預計到貨」
  function etaOf(p) { return (p && p.eta) || SETTINGS.preorderEta || '約 7～30 天'; }
  function preText(p) { return '預計' + etaOf(p).replace(/^預計/, '') + (/出貨|到貨/.test(etaOf(p)) ? '' : '出貨'); }
  var PRODUCTS = window.TINGMI_PRODUCTS || [];
  var INV = {};            // 後台設定的庫存：{ sku: { 規格: { mode: preorder|stock|off, qty } } }
  var ONLINE = false;      // 是否連得到網站後台（用 .bat 開啟時才有）
  var app = document.getElementById('app');

  // ---------- 小工具 ----------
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
  // 封面：試算表「封面（第幾張）」指定的那張，沒填就用第 1 張
  function cover(p) {
    if (!p.photos || !p.photos.length) return '';
    var i = Math.min(Math.max((p.cover | 0) - 1, 0), p.photos.length - 1);
    return p.photos[i].src;
  }
  function modelPhoto(p, n) {
    var list = (p.photos || []).filter(function (x) { return !x.flat; });
    return list.length ? list[Math.min(n || 0, list.length - 1)].src : cover(p);
  }
  function photoFor(p, color) {
    var ph = (p.photos || []).filter(function (x) { return x.color === color; })[0];
    return ph ? ph.src : cover(p);
  }
  function imgTag(src, alt, eager) {
    if (!src) return '<div class="noimg">圖片待補</div>';
    return '<img src="' + esc(src) + '" alt="' + esc(alt) + '"' + (eager ? '' : ' loading="lazy"') + ' decoding="async">';
  }
  function normalize(s) { return String(s || '').toUpperCase().replace(/[#＃\s【】]/g, ''); }
  function toast(msg) {
    var t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 1900);
  }
  function copyText(text, msg) {
    function done() { toast(msg || '已複製，可以貼到官方 LINE'); }
    function fallback() {
      var t = document.createElement('textarea'); t.value = text; t.setAttribute('readonly', '');
      t.style.position = 'fixed'; t.style.top = '0'; t.style.opacity = '0';
      document.body.appendChild(t); t.focus(); t.select(); t.setSelectionRange(0, text.length);
      var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(t);
      if (ok) return done();
      // 備案：直接把畫面上的訊息反白選好，客人按「複製」或長按就能複製
      var box = document.getElementById('goMsg');
      if (box && !document.getElementById('goModal').hidden) {
        var r = document.createRange(); r.selectNodeContents(box);
        var s = window.getSelection(); s.removeAllRanges(); s.addRange(r);
        toast('已幫你反白訊息，請按「複製」或長按複製');
      } else toast('無法自動複製，請長按訊息選取複製');
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  }

  // ---------- 庫存 / 販售方式 ----------
  function vStatus(p, v) {
    var s = INV[p.sku] && INV[p.sku][v.label];
    var mode = s ? s.mode : 'preorder';
    var qty = s ? (s.qty | 0) : 0;
    if (mode === 'stock' && qty <= 0) return { mode: 'soldout', qty: 0 };
    if (mode !== 'stock' && mode !== 'off') mode = 'preorder';
    return { mode: mode, qty: qty };
  }
  function pStatus(p) {
    var st = 0, pre = 0, sold = 0, off = 0;
    p.variants.forEach(function (v) {
      var s = vStatus(p, v);
      if (s.mode === 'stock') st++; else if (s.mode === 'preorder') pre++; else if (s.mode === 'soldout') sold++; else off++;
    });
    if (off === p.variants.length) return 'hidden';
    if (st && pre) return 'mixed';
    if (st) return 'stock';
    if (pre) return 'preorder';
    return 'soldout';
  }
  var BADGE = { stock: ['現貨', 'stock'], preorder: ['預購', ''], mixed: ['現貨・預購', 'stock'], soldout: ['售完', 'sold'] };
  function titleOf(p) {
    var s = pStatus(p);
    return (s === 'stock' ? '【現貨】' : s === 'preorder' ? '【預購】' : s === 'mixed' ? '【現貨／預購】' : '') + p.name;
  }
  // 專屬連結（例如 tingmi.tw/?by=tingting）：在誰的網站下單就算誰的。只看現在的網址有沒有 ?by=，不記天數；
  // 從 tingmi.tw 直接進來就是主網站，不算任何主播（12-29 使用者決定，取代原本 7 天內都算）
  var STAFF = CFG.staff || {}, REF = null;
  // 換網址列但不多留一筆返回紀錄，也不重新整理
  function swapHash(h) { history.replaceState(history.state, '', location.pathname + location.search + h); }
  (function () {
    var m = location.search.match(/[?&]by=([^&#]+)/), h = location.hash.match(/^#\/by\/([^\/?]+)/);
    function find(v) {
      try { v = decodeURIComponent(v); } catch (e) { }
      if (STAFF[v.toLowerCase()]) return v.toLowerCase();
      return Object.keys(STAFF).filter(function (k) { return STAFF[k] === v; })[0] || '';
    }
    var code = m ? find(m[1]) : '', hc = h ? find(h[1]) : '';
    // 網址只有 #/by/主播、或前後寫的主播不同：以頁面上看到的那位為準，補成她的專屬連結
    if (hc && hc !== code) { code = hc; history.replaceState(history.state, '', location.pathname + '?by=' + code + location.hash); }
    if (code) REF = { code: code, name: STAFF[code] };
    if (REF && (!location.hash || location.hash === '#/' || location.hash === '#')) swapHash('#/by/' + code);
  })();
  // 這個網站的首頁：主播網站＝她的推薦頁，主網站＝首頁。主播網站裡不會連到主網站
  var HOME = REF ? '#/by/' + REF.code : '#/', SHOP = REF ? HOME : '#/shop';
  // 每個網站各自一個購物車，同一張訂單才不會混到兩位主播
  var SITE_KEY = REF ? '_' + REF.code : '';
  // 直播專區：主播連結 tingmi.tw/?by=主播 的頁面上方就是直播商品（tingmi.tw/live?by=主播 也會轉到同一頁）
  var LIVE_KEY = 'tingmi_live', LIVE = false, LIVE_STATE = {}, LIVE_T0 = 0, LAST_RES = null;
  function markLive() {
    var was = LIVE; LIVE = true;
    try { localStorage.setItem(LIVE_KEY, String(Date.now())); } catch (e) { }
    return !was;
  }
  (function () {
    try {
      // 主播專屬連結（?by=）和直播專區是同一個入口：在主播網站裡，直播中就用直播價
      if (REF) LIVE = true; // 不寫進手機，離開主播網站回主網站就不會還是直播價
      else if (/^#\/live\b/.test(location.hash)) markLive();
      else if (Date.now() - Number(localStorage.getItem(LIVE_KEY) || 0) < 12 * 3600e3) LIVE = true;
    } catch (e) { }
  })();
  // 後台說現在有沒有在直播；下播後的保留時間（endsInMin）到了就自動當作結束
  function liveOn() {
    if (!LIVE_STATE.on) return false;
    return LIVE_STATE.endsInMin == null || Date.now() - LIVE_T0 < LIVE_STATE.endsInMin * 60000;
  }
  // 直播中（不含下播後保留時間）官網暫停結帳，只收代客下單；試算表「直播中暫停官網下單」改「否」就關掉
  function livePaused() { return !!SETTINGS.livePause && LIVE_STATE.phase === 'live'; }
  // 「去看直播」連到正在直播的主播 TikTok：看試算表「直播狀態」選的是「庭庭直播中」還是「ㄗㄗ直播中」（或「正在直播的主播」欄）；只寫「直播中」就兩位都列出來
  function liveHostCodes() {
    var n = String(SETTINGS.liveHost || ''), out = [];
    for (var k in STAFF) if (n.indexOf(STAFF[k]) >= 0) out.push(k);
    if (!out.length) for (var k2 in (CFG.staffLive || {})) if (STAFF[k2]) out.push(k2);
    return out;
  }
  function livePauseBox(big) {
    var codes = liveHostCodes(), lives = CFG.staffLive || {}, named = codes.length === 1;
    var names = named ? codes.map(function (c) { return STAFF[c]; }).join('、') : '';
    var btns = codes.filter(function (c) { return lives[c]; }).map(function (c, i) {
      return '<a class="btn ' + (i ? 'ghost' : 'primary') + ' block" style="margin-top:10px" href="' + esc(lives[c]) + '" target="_blank" rel="noopener">去看' + esc(STAFF[c]) + '直播</a>';
    }).join('');
    if (!btns && CFG.liveUrl) btns = '<a class="btn primary block" style="margin-top:10px" href="' + esc(CFG.liveUrl) + '" target="_blank" rel="noopener">去看直播</a>';
    return '<div class="live-banner on" style="text-align:center;line-height:1.7' + (big ? ';padding:18px 14px' : '') + '"><b><i class="live-dot"></i>' + (names ? esc(names) + ' ' : '') + '直播中</b>' +
      (big ? '<br>直播時官網暫停結帳，想買請到直播間留言跟主播下單。<br><small>購物車會幫你保留，下播後就能在這裡結帳</small>' : '<br><small>官網暫停結帳，下播後恢復；想買請到直播間下單</small>') +
      btns + '</div>';
  }
  // 直播中每次打開官網跳一次提醒（同一個分頁只跳一次），代客下單頁不跳
  var livePopShown = false;
  function livePausePop() {
    var old = document.getElementById('livePop'); if (old) old.remove();
    if (!livePaused() || /^#\/staff/.test(location.hash) || livePopShown) return;
    livePopShown = true;
    var m = document.createElement('div'); m.id = 'livePop'; m.className = 'modal';
    m.innerHTML = '<div class="modal-sheet" role="dialog" aria-modal="true"><button type="button" class="modal-close" aria-label="關閉">×</button>' +
      livePauseBox(true) + '<button type="button" class="btn ghost block" style="margin-top:8px" data-close>先逛逛商品</button></div>';
    m.addEventListener('click', function (e) { if (e.target === m || e.target.closest('.modal-close,[data-close]')) m.remove(); });
    document.body.appendChild(m);
  }
  // 造訪紀錄：打開網站時記一筆到後台「造訪紀錄」分頁；同一支手機、同一個網站 30 分鐘內只記一次
  (function () {
    try {
      if (!CFG.sheetApi || DEMO || /^(localhost|127\.)/.test(location.hostname)) return;
      var now = Date.now(), last = Number(localStorage.getItem('tingmi_visit_t' + SITE_KEY) || 0);
      var fromLink = /[?&]by=/.test(location.search);
      if (now - last < 30 * 60000 && !fromLink) return;
      localStorage.setItem('tingmi_visit_t' + SITE_KEY, String(now));
      var vid = localStorage.getItem('tingmi_vid');
      if (!vid) { vid = Math.random().toString(36).slice(2, 10); localStorage.setItem('tingmi_vid', vid); }
      var host = ''; try { host = document.referrer ? new URL(document.referrer).hostname.replace(/^www\./, '') : ''; } catch (e) { }
      if (host === location.hostname) host = '';
      var from = /instagram/.test(host) || /Instagram/.test(navigator.userAgent) ? 'Instagram' : /facebook|fb\./.test(host) || /FBAN|FBAV/.test(navigator.userAgent) ? 'Facebook' :
        /line/.test(host) || /\bLine\//.test(navigator.userAgent) ? 'LINE' : /tiktok/.test(host) ? 'TikTok' : /google/.test(host) ? 'Google 搜尋' : host;
      var page = (location.hash || '#/').replace(/^#\/?/, '') || '首頁';
      var m = page.match(/^p\/(.+)/); if (m) page = '商品 #' + decodeURIComponent(m[1]);
      if (/^live\b/.test(page)) page = '直播專區';
      var send = function () {
        fetch(CFG.sheetApi, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify({ action: 'visit', ref: REF ? REF.name : '', from: from, page: page, mobile: /Mobi|Android|iPhone/i.test(navigator.userAgent), vid: vid }) }).catch(function () { });
      };
      setTimeout(send, 1500); // 等頁面先顯示，不拖慢開啟速度
    } catch (e) { }
  })();
  // 依分類按鈕篩選（現貨＝有現貨的款；空白＝全部）
  function inCat(p, cat) {
    if (cat === '現貨') { var s = pStatus(p); return s === 'stock' || s === 'mixed'; }
    return !cat || p.category === cat;
  }
  function viewStaff(code, cat) {
    var name = STAFF[code];
    if (!name) return viewHome();
    var all = visible(), mine = all.filter(function (p) { return (p.by || []).indexOf(name) >= 0; });
    // 這一頁的商品（直播＋推薦）有哪些分類才列哪些按鈕，點了留在主播頁
    var pool = all.filter(function (p) { return p.isLive || mine.indexOf(p) >= 0; });
    var list = mine.filter(function (p) { return inCat(p, cat); }), live = liveSection(false, cat);
    var nav = pool.length ? chips(cat, '#/by/' + code, function (c) { return c === cat || pool.some(function (p) { return inCat(p, c); }); }) : '';
    if (cat && !list.length) return nav + (live || '<p class="empty">' + esc(name) + ' 這裡目前沒有' + esc(cat) + '的商品，<a href="#/by/' + code + '">看 ' + esc(name) + ' 的全部款式</a>。</p>');
    if (live && !mine.length) return nav + live; // 還沒設定推薦款時不放空的「推薦」標題
    return nav + live + '<section class="section staff-head"><div class="section-head"><h1>' + esc(name) + ' 推薦<span class="en">Picks</span></h1></div>' +
      '<p class="cart-note">' + esc(name) + ' 在 IG 介紹的款式都在這裡，直接選顏色尺寸加入購物車就能下單。</p></section>' +
      (list.length ? grid(list) : '<p class="empty">商品整理中，請稍後再來看看。</p>');
  }
  function visible() { return PRODUCTS.filter(function (p) { return pStatus(p) !== 'hidden'; }); }
  function viewLive() { return liveSection(true) || '<section class="section live-head"><div class="section-head"><h1>直播專區<span class="en">Live</span></h1><a href="#/shop">逛全部商品</a></div></section>' +
      '<p class="empty">今天直播的商品還在整理中，開播後重新整理就會出現。<br>先看看<a href="#/shop">全部商品</a>。</p>'; }
  // 今天直播的商品區塊；沒有直播商品時回傳空字串
  function liveSection(asPage, cat) {
    var list = visible().filter(function (p) { return p.isLive && inCat(p, cat); }).sort(function (a, b) { return (a.liveNo || 999) - (b.liveNo || 999); });
    var s = LIVE_STATE, on = liveOn(), host = REF ? REF.name : '';
    var liveUrl = (REF && (CFG.staffLive || {})[REF.code]) || CFG.liveUrl;
    var banner = !on ? '目前沒有直播<br><small>開播後直播價會自動出現，這頁每分鐘自動更新</small>'
      : s.phase === 'grace' ? '<b>直播剛結束</b>，直播價保留到 ' + esc(s.keepUntil || '') + '，購物車裡的商品趕快結帳'
      : '<b><i class="live-dot"></i>直播中</b>　現在下單就是直播價';
    var cards = list.map(function (p) {
      var c = card(p);
      if (p.liveNo) c = c.replace('<div class="card-img">', '<div class="card-img"><span class="live-no">' + p.liveNo + ' 號</span>');
      // 非直播時間不顯示直播價（使用者 12-17 要求）
      return c;
    }).join('');
    if (!list.length) return '';
    return '<section class="section live-head"><div class="section-head">' + (asPage ? '<h1>' : '<h2>') + (host ? esc(host) + ' 的' : '') + '直播商品<span class="en">Live</span>' + (asPage ? '</h1>' : '</h2>') + (REF ? '' : '<a href="#/shop">逛全部商品</a>') + '</div>' +
      '<div class="live-banner' + (on ? ' on' : '') + '">' + banner + '</div>' +
      '<p class="cart-note">直播介紹的款式都在這裡，' + (list.some(function (p) { return p.liveNo; }) ? '照直播喊的號碼找，' : '') + '選好顏色尺寸加入購物車就能下單。</p>' +
      (liveUrl ? '<a class="btn ghost block" href="' + esc(liveUrl) + '" target="_blank" rel="noopener">回到直播間</a>' : '') + '</section>' +
      '<div class="grid">' + cards + '</div>';
  }

  // ---------- 購物車（存在這支手機的瀏覽器裡） ----------
  var CART_KEY = 'tingmi_cart_v1' + SITE_KEY;
  // 改版前從主播連結加的商品在舊購物車：第一次打開那位主播的網站時搬過去，之後不再用舊紀錄
  (function () {
    try {
      var old = JSON.parse(localStorage.getItem('tingmi_ref') || 'null'); if (!old) return;
      if (REF && old.code === REF.code && Date.now() - old.t < 7 * 864e5 && localStorage.getItem('tingmi_cart_v1') && !localStorage.getItem(CART_KEY)) {
        localStorage.setItem(CART_KEY, localStorage.getItem('tingmi_cart_v1')); localStorage.removeItem('tingmi_cart_v1');
      }
      localStorage.removeItem('tingmi_ref');
    } catch (e) { }
  })();
  function cartLoad() {
    try {
      var c = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
      return c.filter(function (it) { var p = bySku(it.sku); return p && p.variants.some(function (v) { return v.label === it.label; }); });
    } catch (e) { return []; }
  }
  function cartSave(c) { try { localStorage.setItem(CART_KEY, JSON.stringify(c)); } catch (e) { } updateCartBadge(); }
  function cartCount() { return cartLoad().reduce(function (n, it) { return n + it.qty; }, 0); }
  function maxQty(p, v) { var s = vStatus(p, v); return s.mode === 'stock' ? Math.min(s.qty, 20) : (s.mode === 'preorder' ? 20 : 0); }
  function cartAdd(sku, label, qty) {
    var p = bySku(sku), v = p.variants.filter(function (x) { return x.label === label; })[0];
    var c = cartLoad(), it = c.filter(function (x) { return x.sku === sku && x.label === label; })[0];
    var max = maxQty(p, v), now = it ? it.qty : 0, want = Math.min(max, now + qty);
    if (want <= now) return false;
    if (it) it.qty = want; else c.push({ sku: sku, label: label, qty: want });
    cartSave(c); return true;
  }
  function updateCartBadge() {
    var n = cartCount();
    [].forEach.call(document.querySelectorAll('[data-cart-count]'), function (b) { b.textContent = n; b.hidden = n === 0; });
  }

  // ---------- 共用元件 ----------
  function badgeHtml(status) {
    var b = BADGE[status] || BADGE.preorder;
    return '<span class="badge ' + b[1] + '">' + b[0] + '</span>';
  }
  function card(p) {
    return '<a class="card" href="#/p/' + encodeURIComponent(p.sku) + '">' +
      '<div class="card-img">' + imgTag(cover(p), titleOf(p)) + badgeHtml(pStatus(p)) + '</div>' +
      '<div class="card-body"><div class="card-sku">#' + esc(p.sku) + '</div>' +
      '<div class="card-name">' + esc(titleOf(p)) + '</div>' +
      '<div class="price">' + priceHtml(p) + '</div>' +
      '<div class="dots">' + p.colors.map(function (c) { return '<i>' + esc(c) + '</i>'; }).join('') + '</div>' +
      '</div></a>';
  }
  function grid(list) {
    if (!list.length) return '<p class="empty">找不到符合的商品。<br>可以私訊官方 LINE <a href="' + LINE_URL + '" target="_blank" rel="noopener"><b>@tingmi20</b></a> 問問看。</p>';
    return '<div class="grid">' + list.map(card).join('') + '</div>';
  }
  // base：按鈕連到哪一頁（預設全部商品頁）；has：只列出有商品的分類
  function chips(active, base, has) {
    base = base || '#/shop';
    var all = [['全部', base]].concat(['現貨'].concat(CATEGORIES).filter(function (c) { return !has || has(c); })
      .map(function (c) { return [c, base + '/' + encodeURIComponent(c)]; }));
    return '<div class="chips" role="tablist">' + all.map(function (a) {
      var on = (active || '全部') === a[0];
      return '<a class="chip' + (on ? ' on' : '') + '" href="' + a[1] + '"' + (on ? ' aria-current="true"' : '') + '>' + esc(a[0]) + '</a>';
    }).join('') + '</div>';
  }
  function stepper(id, val, max) {
    return '<div class="stepper" data-stepper="' + esc(id) + '">' +
      '<button type="button" data-step="-1" aria-label="減少"' + (val <= 1 ? ' disabled' : '') + '>−</button>' +
      '<span aria-live="polite">' + val + '</span>' +
      '<button type="button" data-step="1" aria-label="增加"' + (val >= max ? ' disabled' : '') + '>＋</button></div>';
  }

  // ---------- 首頁 ----------
  function viewHome() {
    var list = visible();
    var stockList = list.filter(function (p) { var s = pStatus(p); return s === 'stock' || s === 'mixed'; });
    var tiles = CATEGORIES.map(function (c) {
      var p = list.filter(function (x) { return x.category === c; })[0];
      return p ? '<a class="cat-tile" href="#/shop/' + encodeURIComponent(c) + '">' + imgTag(modelPhoto(p, 0), c) + '<span>' + esc(c) + '</span></a>' : '';
    }).join('');
    var tryon = ['5923', '6890', '2877', '60091', '3036', '1802', '6607', 'X698']
      .map(bySku).filter(function (p) { return p && pStatus(p) !== 'hidden'; }).map(function (p) {
        return '<a class="tryon-card" href="#/p/' + encodeURIComponent(p.sku) + '">' + imgTag(modelPhoto(p, 1), titleOf(p)) +
          '<span class="tryon-tag">穿搭示意</span><span class="tryon-cap">#' + esc(p.sku) + ' ' + esc(p.name) + '</span></a>';
      }).join('');
    return '' +
      '<section class="hero-brand" aria-label="TingMi 庭秘">' +
      '<span class="hb-blob a" aria-hidden="true"></span><span class="hb-blob b" aria-hidden="true"></span><span class="hb-rose" aria-hidden="true"></span>' +
      '<div class="hb-arch">' +
      '<div class="hb-kicker">Winter Collection</div>' +
      '<h1 class="hb-logo"><img src="images/brand/logo.png" alt="TingMi 庭秘" width="788" height="478"></h1>' +
      '<div class="hb-zh">庭　秘</div>' +
      '<div class="hb-rule" aria-hidden="true"><i></i></div>' +
      '<p class="hb-tag">純慾・都市・質感女裝</p>' +
      '<p class="hb-sub">台中一中街門市｜直播｜官網購物車下單<br>現貨一週內出貨・預購 7～30 天出貨</p>' +
      '<div class="hb-cta"><a class="btn primary" href="#/shop">逛全部商品</a><a class="btn ghost" href="#/search">輸入貨號找款</a></div>' +
      '</div></section>' +

      // 封面下面先放商品（含價格），讓客人更快看到可以買的款
      (stockList.length ? '<section class="section"><div class="section-head"><h2>現貨快速出<span class="en">In Stock</span></h2><a href="#/shop/現貨">看全部 ' + stockList.length + ' 款</a></div></section>' + grid(stockList.slice(0, 4)) : '') +

      '<section class="section"><div class="section-head"><h2>新品<span class="en">New In</span></h2><a href="#/shop">看全部 ' + list.length + ' 款</a></div></section>' +
      grid(list.slice(0, 8)) +

      '<section class="section"><div class="section-head"><h2>分類<span class="en">Category</span></h2></div>' +
      '<div class="cat-tiles">' + tiles + '</div></section>' +

      '<section class="section"><div class="section-head"><h2>穿搭示範<span class="en">Styling</span></h2></div>' +
      '<div class="tryon-rail">' + tryon + '</div>' +
      '<p class="tryon-note">以上為固定模特的穿搭示範照，實際顏色以商品為準。AI 虛擬試穿功能規劃中。</p></section>' +

      '<section class="section"><div class="section-head"><h2>門市資訊<span class="en">Store</span></h2></div>' +
      '<div class="store-card"><h3>TingMi 庭秘・台中一中街門市</h3>' +
      '<div class="store-rows">' +
      '<div class="store-row"><b>地址</b><span><a href="https://www.google.com/maps/search/?api=1&amp;query=' + encodeURIComponent('台中市北區一中街160-20號') + '" target="_blank" rel="noopener"><u>台中市北區一中街 160-20 號 1 樓</u></a></span></div>' +
      '<div class="store-row"><b>營業時間</b><span>14:00～22:00</span></div>' +
      '<div class="store-row"><b>客服</b><span>官方 LINE @tingmi20</span></div>' +
      '</div>' +
      '<div class="channel-list">' +
        '<a class="channel" href="https://www.google.com/maps/search/?api=1&amp;query=' + encodeURIComponent('台中市北區一中街160-20號') + '" target="_blank" rel="noopener"><strong>門市</strong>一中街試穿<span class="go">導航 ›</span></a>' +
        '<a class="channel" href="' + (CFG.liveUrl || LINE_URL) + '" target="_blank" rel="noopener"><strong>直播</strong>新款搶先看<span class="go">' + (CFG.liveUrl ? '看直播' : '加 LINE 收通知') + ' ›</span></a>' +
        '<a class="channel" href="#/shop"><strong>官網</strong>購物車下單<span class="go">逛商品 ›</span></a></div>' +
      '<a class="btn primary block" href="' + LINE_URL + '" target="_blank" rel="noopener">加官方 LINE 問尺寸、現貨</a></div></section>';
  }

  function viewShop(cat) {
    var list = visible();
    if (cat) list = list.filter(function (p) { return inCat(p, cat); });
    return chips(cat) +
      '<div class="section" style="padding-top:6px"><div class="section-head"><h2>' + esc(cat || '全部商品') +
      '<span class="en">' + esc(cat === '現貨' ? 'In Stock' : cat ? CAT_EN[cat] : 'All') + '</span></h2><span class="muted" style="font-size:13px">' + list.length + ' 款</span></div></div>' +
      grid(list);
  }

  function search(q) {
    var n = normalize(q);
    if (!n) return [];
    var list = visible();
    var exact = list.filter(function (p) { return normalize(p.sku) === n; });
    var rest = list.filter(function (p) {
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

  // ---------- 商品頁 ----------
  function viewProduct(sku) {
    var p = bySku(sku);
    if (!p || pStatus(p) === 'hidden') return '<p class="empty">找不到這個商品。<br><a class="btn ghost" href="' + SHOP + '" style="margin-top:12px">回到全部商品</a></p>';
    var photos = p.photos || [];
    var hasSize = p.sizes.length > 0;
    var notes = p.variants.filter(function (v) { return v.note; }).map(function (v) { return v.note; });
    notes = notes.filter(function (n, i) { return notes.indexOf(n) === i; });
    var ps = pStatus(p);
    return '<a class="back-link" id="backLink" href="' + HOME + '">← 返回</a>' +
      '<div class="pdp"><div>' +
      '<div class="pdp-gallery"><div class="pdp-track" id="track">' +
      (photos.length ? photos.map(function (x, i) { return imgTag(x.src, p.name + (x.color ? ' ' + x.color : ''), i === 0); }).join('') : '<div class="noimg">圖片待補</div>') +
      '</div>' + badgeHtml(ps) + '<span class="pdp-counter" id="counter">1 / ' + Math.max(photos.length, 1) + '</span></div>' +
      '<div class="thumbs" id="thumbs">' + photos.map(function (x, i) {
        return '<button type="button" data-i="' + i + '" class="' + (i === 0 ? 'on' : '') + '" aria-label="第 ' + (i + 1) + ' 張' + (x.color ? '，' + esc(x.color) : '') + '">' + imgTag(x.src, '') + '</button>';
      }).join('') + '</div></div>' +

      '<div class="pdp-info"><div class="pdp-sku">貨號 #' + esc(p.sku) + '・' + esc(p.category) + '</div>' +
      '<h1 class="pdp-title">' + esc(titleOf(p)) + '</h1>' +
      '<div class="pdp-price">' + priceHtml(p) + '<button type="button" class="share-btn" id="shareBtn">分享</button></div>' +
      (p.desc ? '<p class="pdp-desc">' + esc(p.desc) + '</p>' : '') +
      '<div class="preorder-box" id="stockBox"></div>' +

      '<div class="opt-group"><div class="opt-label">顏色 <span id="colorPicked">請選擇</span></div><div class="opt-list" id="colors">' +
      p.colors.map(function (c) { return '<button type="button" class="opt" data-color="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div></div>' +

      (hasSize ? '<div class="opt-group"><div class="opt-label">尺寸 <span id="sizePicked">請選擇</span></div><div class="opt-list" id="sizes">' +
        p.sizes.map(function (s) { return '<button type="button" class="opt" data-size="' + esc(s) + '">' + esc(s) + '</button>'; }).join('') + '</div></div>'
        : '<div class="opt-group"><div class="opt-label">尺寸</div><div class="opt-note">目前未分尺寸，尺寸細節請私訊官方 LINE 確認。</div></div>') +
      (notes.length ? '<div class="opt-note">規格備註：' + esc(notes.join('、')) + '</div>' : '') +
      sizeGuide(p) +
      '<div class="opt-group"><div class="opt-label">數量 <span id="qtyHint"></span></div><div id="qtyBox">' + stepper('pdp', 1, 20) + '</div></div>' +

      '<dl class="spec-table">' +
      '<div><dt>販售狀態</dt><dd id="specStatus"></dd></div>' +
      '<div><dt>可選規格</dt><dd>' + esc(p.variants.map(function (v) { return v.label; }).join('、')) + '</dd></div>' +
      '<div><dt>材質／彈性</dt><dd class="muted">待核對，請私訊官方 LINE</dd></div>' +
      '<div><dt>下單方式</dt><dd>加入購物車後在官網結帳，或私訊官方 LINE @tingmi20</dd></div>' +
      '<div><dt>付款方式</dt><dd>' + PAY_SUMMARY + '（送出訂單後付款，<a href="#/info/shopping"><u>購物須知</u></a>）</dd></div>' +
      '<div><dt>出貨</dt><dd>7-11 店到店；' + shipRule() + '；現貨一週內出貨，預購' + esc(etaOf(p)) + '</dd></div>' +
      '</dl></div></div>' +

      '<div class="pdp-cta"><div class="picked" id="pickedLine">請先選擇' + (hasSize ? '顏色和尺寸' : '顏色') + '</div>' +
      '<div class="cta-row"><button type="button" class="btn ghost" id="lineBtn">LINE 詢問／下單</button>' +
      '<button type="button" class="btn primary" id="addBtn">加入購物車</button></div></div>';
  }

  // 尺寸表（商品「尺寸表」欄，一行一個尺寸）＋模特兒身材與試穿
  function sizeGuide(p) {
    var rows = String(p.sizeChart || '').split(/\n/).map(function (l) { return l.trim(); }).filter(String).map(function (l) {
      var m = l.match(/^([A-Za-z0-9]{1,4}|均碼|單一尺寸|F)\s*[:：|｜\s]\s*(.+)$/);
      return m ? '<tr><th>' + esc(m[1].toUpperCase()) + '</th><td>' + esc(m[2]) + '</td></tr>' : '<tr><td colspan="2">' + esc(l) + '</td></tr>';
    });
    var models = String(SETTINGS.models || '').split(/[｜|\n]/).map(function (x) { return x.trim(); }).filter(String);
    if (!rows.length && !models.length && !p.fit) return '';
    return '<details class="size-guide"' + (rows.length ? ' open' : '') + '><summary>尺寸表與模特兒試穿</summary>' +
      (rows.length ? '<table class="size-table">' + rows.join('') + '</table><p class="hint">單位：公分，平量，誤差 1～3 公分屬正常。</p>' : '<p class="hint">這款的尺寸表整理中，可以先參考模特兒身材，或私訊官方 LINE 問尺寸。</p>') +
      (models.length ? '<div class="model-box"><b>模特兒身材</b>' + models.map(function (m) { return '<span>' + esc(m) + '</span>'; }).join('') + '</div>' : '') +
      (p.fit ? '<div class="model-box"><b>試穿</b><span>' + esc(p.fit) + '</span></div>' : '') + '</details>';
  }

  function bindStepper(scope, get, set) {
    scope.addEventListener('click', function (e) {
      var b = e.target.closest('[data-step]'); if (!b || b.disabled) return;
      set(get() + (+b.dataset.step));
    });
  }

  function bindProduct(p) {
    var state = { color: null, size: null, qty: 1 };
    var track = document.getElementById('track');
    var counter = document.getElementById('counter');
    var thumbs = document.getElementById('thumbs');
    var hasSize = p.sizes.length > 0;
    function avail(v) { var m = vStatus(p, v).mode; return m === 'stock' || m === 'preorder'; }
    var colorsAvail = p.colors.filter(function (c) { return p.variants.some(function (v) { return v.color === c && avail(v); }); });
    if (colorsAvail.length === 1) state.color = colorsAvail[0];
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
    function statusText(s) {
      if (s.mode === 'stock') return '<b class="st">現貨</b>剩 ' + s.qty + ' 件，' + SHIP_TEXT.stock + '。';
      if (s.mode === 'soldout') return '<b class="sold">售完</b>這個規格現貨已售完。' + (SHEET_API ? '<button type="button" class="link" id="rsOpen">補貨時通知我</button>' +
        '<span class="rs-form" id="rsForm" hidden><input type="email" id="rsEmail" inputmode="email" maxlength="80" placeholder="您的 Email" value="' + esc(MEMBER ? MEMBER.email : '') + '"><button type="button" class="btn primary" id="rsSend">登記</button><small id="rsMsg"></small></span>' : '也可以私訊官方 LINE 詢問補貨。');
      if (s.mode === 'off') return '<b class="sold">未販售</b>這個規格目前沒有販售。';
      return '<b>預購</b>' + preText(p) + '（付款後開始計算）。想問現貨請私訊官方 LINE <a href="' + LINE_URL + '" target="_blank" rel="noopener"><u>@tingmi20</u></a>。';
    }
    function render() {
      [].forEach.call(document.querySelectorAll('#colors .opt'), function (b) {
        b.classList.toggle('on', b.dataset.color === state.color);
        b.disabled = colorsAvail.indexOf(b.dataset.color) < 0;
      });
      [].forEach.call(document.querySelectorAll('#sizes .opt'), function (b) {
        b.classList.toggle('on', b.dataset.size === state.size);
        b.disabled = !!state.color && !p.variants.some(function (v) { return v.color === state.color && v.size === b.dataset.size && avail(v); });
      });
      document.getElementById('colorPicked').textContent = state.color || '請選擇';
      var sp = document.getElementById('sizePicked'); if (sp) sp.textContent = state.size || '請選擇';
      var v = variant(), box = document.getElementById('stockBox'), spec = document.getElementById('specStatus');
      var ps = pStatus(p);
      if (v) { var s = vStatus(p, v); box.innerHTML = statusText(s); box.className = 'preorder-box ' + s.mode; spec.textContent = s.mode === 'stock' ? '現貨（剩 ' + s.qty + ' 件）' : s.mode === 'preorder' ? '預購中' : '售完'; }
      else {
        box.className = 'preorder-box ' + (ps === 'stock' ? 'stock' : '');
        box.innerHTML = ps === 'stock' ? '<b class="st">現貨</b>' + SHIP_TEXT.stock + '，選好規格會顯示剩餘件數。'
          : ps === 'mixed' ? '<b class="st">現貨</b><b>預購</b>部分規格有現貨（一週內出貨），其他為預購（' + esc(preText(p)) + '）。'
          : statusText({ mode: 'preorder' });
        spec.textContent = ps === 'stock' ? '現貨' : ps === 'mixed' ? '部分現貨、部分預購' : '預購中（' + preText(p) + '）';
      }
      var max = v ? maxQty(p, v) : 20;
      if (state.qty > max) state.qty = Math.max(1, max);
      document.getElementById('qtyBox').innerHTML = stepper('pdp', state.qty, Math.max(1, max));
      document.getElementById('qtyHint').textContent = v && vStatus(p, v).mode === 'stock' ? '最多 ' + max + ' 件' : '';
      var line = document.getElementById('pickedLine');
      line.classList.remove('warn');
      line.textContent = v ? '已選：' + state.color + (hasSize ? ' / ' + state.size : '') + ' × ' + state.qty
        : !state.color ? '請先選擇' + (hasSize ? '顏色和尺寸' : '顏色') : '已選 ' + state.color + '，請再選擇尺寸';
      var addBtn = document.getElementById('addBtn');
      addBtn.disabled = !!v && maxQty(p, v) === 0;
    }
    function needPick() {
      var line = document.getElementById('pickedLine');
      line.textContent = '請先選擇' + (!state.color ? '顏色' : '尺寸');
      line.classList.add('warn');
      (document.getElementById(!state.color ? 'colors' : 'sizes') || document.body).scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    document.getElementById('colors').addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || b.disabled) return;
      state.color = b.dataset.color;
      if (state.size && !p.variants.some(function (v) { return v.color === state.color && v.size === state.size && avail(v); })) state.size = null;
      var idx = (p.photos || []).findIndex(function (x) { return x.color === state.color; });
      if (idx >= 0) goTo(idx);
      render();
    });
    var sizes = document.getElementById('sizes');
    if (sizes) sizes.addEventListener('click', function (e) {
      var b = e.target.closest('button'); if (!b || b.disabled) return;
      state.size = b.dataset.size; render();
    });
    bindStepper(document.getElementById('qtyBox'), function () { return state.qty; }, function (n) {
      var v = variant(), max = v ? maxQty(p, v) : 20; state.qty = Math.min(Math.max(1, n), Math.max(1, max)); render();
    });
    document.getElementById('addBtn').addEventListener('click', function () {
      var v = variant(); if (!v) return needPick();
      var before = cartCount();
      if (cartAdd(p.sku, v.label, state.qty)) {
        toast('已加入購物車：' + v.label + ' × ' + state.qty);
        if (window.tmBag) { var tr = document.getElementById('track'), ims = tr ? tr.querySelectorAll('img') : []; window.tmBag(ims[Math.round(tr.scrollLeft / (tr.clientWidth || 1))] || tr, before); }
      }
      else toast('這個規格的現貨數量已經全部在購物車裡了');
    });
    document.getElementById('lineBtn').addEventListener('click', function () {
      var v = variant(); if (!v) return needPick();
      var s = vStatus(p, v);
      openLine('您好，我想' + (s.mode === 'stock' ? '購買' : '預購') + '：\n' + titleOf(p) + ' #' + p.sku + '\n' +
        '顏色：' + v.color + '\n' + (v.size ? '尺寸：' + v.size + '\n' : '') + (v.note ? '備註：' + v.note + '\n' : '') +
        '數量：' + state.qty + '\n售價：' + money(p.price) + '\n麻煩幫我確認，謝謝！');
    });
    document.getElementById('stockBox').addEventListener('click', function (e) {
      if (e.target.id === 'rsOpen') { e.target.hidden = true; document.getElementById('rsForm').hidden = false; document.getElementById('rsEmail').focus(); return; }
      if (e.target.id !== 'rsSend') return;
      var v = variant(), email = document.getElementById('rsEmail').value.trim().toLowerCase(), msg = document.getElementById('rsMsg'), btn = e.target;
      if (!v) return;
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.textContent = '請填寫正確的 Email'; return; }
      btn.disabled = true; msg.textContent = '登記中…';
      fetch(SHEET_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'restock', email: email, sku: p.sku, label: v.label }) })
        .then(function (r) { return r.json(); }).then(function (res) {
          btn.disabled = false;
          if (!res.ok) { msg.textContent = res.error || '登記失敗，請再試一次'; return; }
          document.getElementById('rsForm').innerHTML = '<small>✓ 已登記，' + esc(v.label) + ' 補貨時會寄信到 ' + esc(email) + '</small>';
        }).catch(function () { btn.disabled = false; msg.textContent = '網路不穩，請再按一次'; });
    });
    // 分享頁（tingmi.tw/p/貨號.html）只有部分商品有；先檢查，沒有就改用一般商品網址，避免客人打開看到找不到網頁
    var byQ = REF ? '?by=' + encodeURIComponent(REF.code || '') : '';
    var shareUrl = 'https://tingmi.tw/' + byQ + '#/p/' + encodeURIComponent(p.sku);
    try {
      fetch('/p/' + encodeURIComponent(p.sku) + '.html', { method: 'HEAD', cache: 'no-store' })
        .then(function (r) { if (r.ok) shareUrl = 'https://tingmi.tw/p/' + encodeURIComponent(p.sku) + '.html' + byQ; }).catch(function () { });
    } catch (e) { }
    document.getElementById('shareBtn').addEventListener('click', function () {
      var url = shareUrl;
      var data = { title: titleOf(p) + '｜TingMi 庭秘', text: titleOf(p) + ' ' + money(p.price), url: url };
      if (navigator.share) navigator.share(data).catch(function () { });
      else copyText(url, '已複製商品連結，可以貼到 LINE 或 IG');
    });
    render();
  }

  // ---------- 購物車與結帳 ----------
  function cartLines() {
    return cartLoad().map(function (it) {
      var p = bySku(it.sku), v = p.variants.filter(function (x) { return x.label === it.label; })[0];
      var s = vStatus(p, v), max = maxQty(p, v);
      return { it: it, p: p, v: v, s: s, max: max, ok: max > 0 && it.qty <= max, subtotal: p.price * it.qty };
    });
  }
  function cartText(lines, header) {
    return (header || '您好，我想下單：') + '\n' + lines.map(function (l, i) {
      return (i + 1) + '. ' + l.p.name + ' #' + l.p.sku + '｜' + l.v.label + '｜' + (l.s.mode === 'stock' ? '現貨' : '預購') + '｜× ' + l.it.qty + '｜' + money(l.subtotal);
    }).join('\n') + (function () {
      var s = lines.reduce(function (n, l) { return n + l.subtotal; }, 0);
      var q = lines.reduce(function (n, l) { return n + l.it.qty; }, 0), pr = calcPrice(s, q, lines.map(function (l) { return { sku: l.p.sku, subtotal: l.subtotal }; }));
      return '\n商品合計：' + money(s) + pr.parts.map(function (d) { return '\n' + d.label + '：-' + money(d.amount); }).join('') +
        '\n運費：' + (pr.ship ? money(pr.ship) : '免運') + '\n應付金額：' + money(pr.grand);
    })();
  }
  function viewCart() {
    var lines = cartLines();
    if (!lines.length) return '<div class="section"><div class="section-head"><h2>購物車<span class="en">Cart</span></h2></div></div>' +
      '<p class="empty">購物車是空的。<br><a class="btn primary" href="' + SHOP + '" style="margin-top:14px">去逛逛</a></p>';
    var total = lines.reduce(function (n, l) { return n + (l.ok ? l.subtotal : 0); }, 0);
    var qty = lines.reduce(function (n, l) { return n + (l.ok ? l.it.qty : 0); }, 0);
    var pr = calcPrice(total, qty, lines.filter(function (l) { return l.ok; }).map(function (l) { return { sku: l.p.sku, subtotal: l.subtotal }; })), ship = pr.ship;
    var hasStock = lines.some(function (l) { return l.s.mode === 'stock'; });
    var hasPre = lines.some(function (l) { return l.s.mode === 'preorder'; });
    var bad = lines.filter(function (l) { return !l.ok; });
    return '<div class="section"><div class="section-head"><h2>購物車<span class="en">Cart</span></h2><span class="muted" style="font-size:13px">' + lines.length + ' 項</span></div></div>' +
      '<ul class="cart-list">' + lines.map(function (l, i) {
        var st = l.s.mode === 'stock' ? '<span class="tag st">現貨・一週內出貨</span>' : l.s.mode === 'preorder' ? '<span class="tag">預購・' + esc(etaOf(l.p)) + '</span>' : '<span class="tag sold">已售完</span>';
        return '<li class="cart-item" data-i="' + i + '">' +
          '<a href="#/p/' + encodeURIComponent(l.p.sku) + '" class="ci-img">' + imgTag(photoFor(l.p, l.v.color), l.p.name) + '</a>' +
          '<div class="ci-body"><div class="ci-name">' + esc(l.p.name) + '</div>' +
          '<div class="ci-meta">#' + esc(l.p.sku) + '｜' + esc(l.v.label) + '</div>' + st +
          (l.ok ? '' : '<div class="ci-warn">' + (l.max ? '現貨只剩 ' + l.max + ' 件，請調整數量' : '這個規格已無法購買，請移除') + '</div>') +
          '<div class="ci-row">' + stepper('c' + i, l.it.qty, Math.max(1, l.max)) + '<b>' + money(l.subtotal) + '</b></div>' +
          '<button type="button" class="ci-del" data-del="' + i + '">移除</button></div></li>';
      }).join('') + '</ul>' +
      (PROMOS.length ? '<div class="promo-bar">優惠活動：' + PROMOS.map(function (p) { return esc(p.name) + '（' + promoText(p) + '）'; }).join('、') + '</div>' : '') +
      '<div class="cart-sum sub"><span>商品合計</span><b>' + money(total) + '</b></div>' +
      discountRows(pr) +
      '<div class="cart-sum sub"><span>運費（7-11 店到店）</span><b>' + (ship ? money(ship) : '免運') + '</b></div>' +
      '<div id="creditRow"></div>' +
      '<div class="cart-sum"><span>應付金額</span><b id="cartGrand" data-grand="' + pr.grand + '" data-goods="' + (total - pr.discount) + '" data-total="' + total + '">' + money(pr.grand) + '</b></div>' +
      '<div id="creditBox">' + (MEMBER ? '' : '<p class="cart-note">有購物金嗎？<a href="#/member" id="creditLogin"><u>登入會員</u></a>後可以在這裡折抵。</p>') + '</div>' +
      (pr.next ? '<p class="cart-note free">' + esc(pr.next) + '</p>' : '') +
      (ship ? '<p class="cart-note free">再買 ' + money(SETTINGS.shipFree - (total - pr.discount)) + ' 就免運（折扣後滿 ' + money(SETTINGS.shipFree) + ' 免運）</p>' : '') +
      (curPeriod() ? '<p class="cart-note">' + mergeText() + '這期已經買過的話，結帳選「要併單」會直接加進原本那張訂單，等這期結束一起寄，運費合併計算。</p>' : '') +
      '<div class="coupon" id="couponBox">' + (COUPON
        ? '<span>已使用優惠碼 <b>' + esc(COUPON.code) + '</b>（' + (COUPON.type === 'rate' ? zhe(COUPON.off) : '折 ' + money(COUPON.off)) + (COUPON.min ? '，滿 ' + money(COUPON.min) + ' 可用' : '') + (COUPON.skus && COUPON.skus.length ? '，限 #' + esc(COUPON.skus.join('、#')) : '') + '）</span><button type="button" class="link" id="couponDel">取消</button>'
        : '<input id="couponIn" maxlength="30" placeholder="有優惠碼嗎？" autocapitalize="characters"><button type="button" class="btn ghost" id="couponBtn">使用</button>') +
        '<div class="coupon-msg" id="couponMsg" role="status">' + esc(pr.couponErr) + '</div></div>' +
      flowBox() +
      liveBox(lines) +
      (livePaused() ? livePauseBox(true) + '<div class="alt-line"><p>想直接跟客服說？</p><button type="button" class="btn ghost block" id="cartLine">用 LINE 傳整張購物車</button></div>' :
      '<form class="checkout" id="checkout" novalidate>' +
      '<fieldset class="ship"><legend>取貨方式</legend>' +
      '<label><input type="radio" name="pickup" value="711" checked> <span><b>7-11 取貨</b>：' + shipRule() + '</span></label>' +
      '<label><input type="radio" name="pickup" value="store"> <span><b>門市自取（免運）</b>：' + PICKUP_ADDR + '。一樣要先付款才保留，付款後保留 ' + (SETTINGS.pickupDays || 7) + ' 天</span></label>' +
      '<p class="hint" id="pickHint" hidden>選門市自取：運費 0，到店報訂單編號或手機取貨。之後想改寄送，可在「查訂單」自己改（未滿免運要補運費）。</p></fieldset>' +
      '<h3>收件資料</h3>' +
      '<label>收件人姓名<input name="name" autocomplete="name" maxlength="30" required placeholder="請填真實姓名，取貨要核對"></label>' +
      '<label>手機<input name="phone" type="tel" inputmode="numeric" autocomplete="tel" maxlength="12" required placeholder="09xxxxxxxx"></label>' +
      '<div id="storeBox"><div class="two"><label>7-11 門市名稱<input name="storeName" maxlength="40" required placeholder="例如：一中門市"></label>' +
      '<label>門市店號<input name="storeId" inputmode="numeric" maxlength="6" required placeholder="6 位數字"></label></div>' +
      '<p class="hint">門市店號可以在 <a href="https://emap.pcsc.com.tw/" target="_blank" rel="noopener">7-11 門市查詢</a> 找到。</p></div>' +
      '<label>Email<input name="email" type="email" inputmode="email" autocomplete="email" maxlength="80" placeholder="出貨時會寄通知到這裡"></label>' +
      '<label>備註（選填）<textarea name="note" maxlength="300" rows="2"></textarea></label>' +
      (hasStock && hasPre ? '<fieldset class="ship" id="splitBox"><legend>現貨和預購一起買，要怎麼寄？</legend>' +
        '<label><input type="radio" name="ship" value="together" checked> <span><b>一起寄</b>：等預購到貨，和現貨同一箱寄出（不加運費）</span></label>' +
        '<label><input type="radio" name="ship" value="separate"> <span><b>分開寄</b>：現貨先寄，預購到貨再寄第二箱，<b>加收運費 ' + money(SETTINGS.splitFee) + '</b>（滿額免運也會加收）</span></label>' +
        '<p class="hint" id="splitHint" hidden>已選分開寄：應付金額 +' + money(SETTINGS.splitFee) + '，送出後會顯示在運費裡。</p></fieldset>' : '') +
      mergeBox(false) +
      '<fieldset class="ship"><legend>付款方式</legend><label><input type="radio" name="payment" value="transfer" checked> 先付款：' + PAY_SUMMARY + '（送出後顯示付款資訊）</label>' +
      (SETTINGS.cod ? '<label><input type="radio" name="payment" value="cod"> 7-11 取貨付款</label>' : '') + '</fieldset>' +
      '<label class="agree"><input type="checkbox" name="agree"> 我已閱讀<a href="#/info/shopping" target="_blank"><u>購物須知</u></a>與<a href="#/info/privacy" target="_blank"><u>隱私政策</u></a>，同意 TingMi 庭秘使用以上姓名、手機與門市資料處理這筆訂單和出貨。</label>' +
      '<div class="form-err" id="formErr" role="alert"></div>' +
      '<button class="btn primary block" type="submit" id="submitBtn"' + (bad.length || !SETTINGS.acceptOrders ? ' disabled' : '') + '>送出訂單</button>' +
      (!SETTINGS.acceptOrders ? '<p class="hint warn">官網暫停接單中，請改用下面的 LINE 下單。</p>' : ONLINE ? '' : '<p class="hint warn">' + offlineMsg() + '</p>') +
      '</form>' +
      '<div class="alt-line"><p>想直接跟客服說？</p><button type="button" class="btn ghost block" id="cartLine">用 LINE 傳整張購物車</button></div>');
  }
  // 直播價：要登入會員、同一顏色尺寸限購、付款期限另計
  function liveLimit() { return typeof SETTINGS.liveLimit === 'number' ? SETTINGS.liveLimit : 2; }
  function liveBox(lines) {
    var lv = lines.filter(function (l) { return l.ok && l.p.priceTag === '直播價'; });
    if (!lv.length) return '';
    var over = lv.filter(function (l) { return liveLimit() > 0 && l.it.qty > liveLimit(); });
    return '<div class="live-box">' +
      (MEMBER ? '<b>直播價商品</b>：已登入會員 ' + esc(MEMBER.email) + '。'
        : '<b>直播價商品要先登入會員才能結帳。</b><a class="btn primary" href="#/member" id="liveLogin">登入／註冊會員</a>' + (SETTINGS.welcomeOff ? '<small>第一次加入送 NT$' + SETTINGS.welcomeOff + ' 優惠碼</small>' : '')) +
      '<small>' + (liveLimit() > 0 ? '同一個顏色、尺寸直播價每人限購 ' + liveLimit() + ' 件（包色不受影響）。' : '') +
      '直播價訂單請在 ' + esc(String(SETTINGS.liveDue || '隔日12:00').replace(/(\D)(\d)/, '$1 $2')) + ' 前付款，逾期自動取消。</small>' +
      (over.length ? '<small class="warn">' + over.map(function (l) { return '#' + esc(l.p.sku) + ' ' + esc(l.v.label); }).join('、') + ' 超過限購，請調整數量</small>' : '') +
      '</div>';
  }
  // ---------- 購物金：登入會員後查餘額，勾選才折抵（商品和運費都能抵） ----------
  var CREDIT = null, USE_CREDIT = false;
  // 有「最低消費」的那筆購物金，要商品合計滿才能用
  function creditUsable(c, total) { return (c.parts || [{ bal: c.balance, min: 0 }]).reduce(function (n, x) { return n + (x.min <= total ? x.bal : 0); }, 0); }
  function creditLocked(c, total) { return (c.parts || []).filter(function (x) { return x.min > total; }); }
  function creditUse() {
    var g = document.getElementById('cartGrand'); if (!g || !CREDIT || !USE_CREDIT) return 0;
    return Math.max(0, Math.min(creditUsable(CREDIT, +g.dataset.total), +g.dataset.grand));
  }
  function paintCredit() {
    var g = document.getElementById('cartGrand'), row = document.getElementById('creditRow'), box = document.getElementById('creditBox');
    if (!g || !box) return;
    if (!CREDIT || !(CREDIT.balance > 0)) { if (MEMBER && CREDIT) box.innerHTML = ''; return; }
    var use = creditUse(), tot = +g.dataset.total, can = creditUsable(CREDIT, tot), lk = creditLocked(CREDIT, tot);
    var lockText = lk.map(function (x) { return money(x.bal) + ' 要商品合計滿 ' + money(x.min) + ' 才能用'; }).join('、');
    box.innerHTML = (can > 0 ? '<label class="agree credit-box"><input type="checkbox" id="creditChk"' + (USE_CREDIT ? ' checked' : '') + '> <span>使用購物金（這張可用 <b>' + money(can) + '</b>' +
      (CREDIT.expire ? '，其中 ' + money(CREDIT.expireAmount) + ' 在 ' + esc(CREDIT.expire) + ' 到期' : '') + '）。商品和運費都可以抵。</span></label>' : '') +
      (lockText ? '<p class="cart-note">你還有購物金 ' + esc(lockText) + '。</p>' : '');
    row.innerHTML = use ? '<div class="cart-sum sub disc"><span>購物金折抵</span><b>-' + money(use) + '</b></div>' : '';
    g.textContent = money(+g.dataset.grand - use);
    var chk = document.getElementById('creditChk'); if (chk) chk.addEventListener('change', function (e) { USE_CREDIT = e.target.checked; paintCredit(); });
  }
  function loadCredit() {
    var cl = document.getElementById('creditLogin');
    if (cl) cl.addEventListener('click', function () { sessionStorage.setItem('tingmi_back', '#/cart'); });
    if (!MEMBER || !SHEET_API || DEMO) return;
    if (CREDIT && CREDIT.token === MEMBER.token && Date.now() - CREDIT.at < 60000) return paintCredit();
    memberApi({ action: 'credit', token: MEMBER.token }).then(function (res) {
      if (!res.ok) return;
      CREDIT = res.credit; CREDIT.token = MEMBER.token; CREDIT.at = Date.now(); paintCredit();
    }).catch(function () { });
  }
  function bindCart() {
    loadCredit();
    var ll = document.getElementById('liveLogin');
    if (ll) ll.addEventListener('click', function () { sessionStorage.setItem('tingmi_back', '#/cart'); });
    var lines = cartLines();
    if (!lines.length) return;
    [].forEach.call(document.querySelectorAll('.cart-item'), function (li) {
      var i = +li.dataset.i;
      bindStepper(li.querySelector('[data-stepper]'), function () { return lines[i].it.qty; }, function (n) {
        var c = cartLoad(); var it = c.filter(function (x) { return x.sku === lines[i].it.sku && x.label === lines[i].it.label; })[0];
        if (!it) return; it.qty = Math.min(Math.max(1, n), Math.max(1, lines[i].max)); cartSave(c); route();
      });
    });
    app.addEventListener('click', function onDel(e) {
      var b = e.target.closest('[data-del]'); if (!b) return;
      var l = lines[+b.dataset.del];
      cartSave(cartLoad().filter(function (x) { return !(x.sku === l.it.sku && x.label === l.it.label); }));
      app.removeEventListener('click', onDel); route();
    });
    document.getElementById('cartLine').addEventListener('click', function () {
      openLine(cartText(cartLines().filter(function (l) { return l.ok; })) + '\n麻煩幫我確認，謝謝！');
    });
    // 優惠碼：送到後台確認（示範模式用內建的示範碼）
    var cBtn = document.getElementById('couponBtn'), cDel = document.getElementById('couponDel');
    if (cDel) cDel.addEventListener('click', function () { setCoupon(null); route(); });
    if (cBtn) cBtn.addEventListener('click', function () {
      var code = document.getElementById('couponIn').value.trim().toUpperCase(), msg = document.getElementById('couponMsg');
      if (!code) { msg.textContent = '請輸入優惠碼'; return; }
      if (DEMO) {
        if (DEMO_COUPONS[code]) { setCoupon(DEMO_COUPONS[code]); route(); } else msg.textContent = '找不到優惠碼 ' + code + '（示範可用 LIVE100、VIP9、ONLY5923）';
        return;
      }
      if (!SHEET_API || !ONLINE) { msg.textContent = '目前無法確認優惠碼，請稍後再試'; return; }
      cBtn.disabled = true; msg.textContent = '確認中…';
      var ok = cartLines().filter(function (l) { return l.ok; });
      fetch(SHEET_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'quote', coupon: code, ref: REF ? REF.name : '', live: LIVE, items: ok.map(function (l) { return { sku: l.p.sku, label: l.v.label, qty: l.it.qty }; }) })
      }).then(function (r) { return r.json(); }).then(function (res) {
        cBtn.disabled = false;
        if (!res.ok || !res.quote || !res.quote.coupon) { msg.textContent = (res && res.error) || '這個優惠碼不能使用'; return; }
        setCoupon(res.quote.coupon); route();
      }).catch(function () { cBtn.disabled = false; msg.textContent = '網路不穩，請再按一次'; });
    });
    var form = document.getElementById('checkout');
    if (!form) return; // 直播中暫停結帳
    if (MEMBER) ['name', 'phone', 'email', 'storeName', 'storeId'].forEach(function (k) { var el = form.elements[k]; if (el && !el.value && MEMBER[k]) el.value = MEMBER[k]; });
    form.addEventListener('change', function (e) {
      if (e.target.name === 'ship') { var h = document.getElementById('splitHint'); if (h) h.hidden = e.target.value !== 'separate'; syncMergeBox(); }
      if (e.target.name === 'pickup') {
        var pk = e.target.value === 'store';
        document.getElementById('storeBox').hidden = pk; document.getElementById('pickHint').hidden = !pk;
        var sb = document.getElementById('splitBox'); if (sb) sb.hidden = pk;
        syncMergeBox();
      }
    });
    // 併單題：門市自取、或現貨＋預購選「一起寄」（整箱等預購）時不用問
    function syncMergeBox() {
      var mb = document.getElementById('mergeBox'); if (!mb) return;
      var f = form.elements, pk = f.pickup && f.pickup.value === 'store', tog = document.getElementById('splitBox') && f.ship && f.ship.value === 'together';
      mb.hidden = pk || tog;
      var sp = document.getElementById('mergeSplit'); if (sp) sp.hidden = !(document.getElementById('splitBox') && f.ship && f.ship.value === 'separate');
    }
    syncMergeBox();
    bindMergeCheck(form, function () { var f = form.elements; return { phone: f.phone.value.replace(/[\s-]/g, ''), mergeId: f.mergeId ? f.mergeId.value.trim().toUpperCase() : '', token: MEMBER ? MEMBER.token : '' }; },
      function () { var g = document.getElementById('cartGrand'); return g ? +g.dataset.goods : null; });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form.elements, err = document.getElementById('formErr');
      function show(m, el) { err.textContent = m; if (el) el.focus(); }
      var phone = f.phone.value.replace(/[\s-]/g, '');
      if (!f.name.value.trim()) return show('請填寫收件人姓名', f.name);
      if (!/^09\d{8}$/.test(phone)) return show('手機號碼請填 09 開頭共 10 碼', f.phone);
      var pickup = f.pickup && f.pickup.value === 'store';
      if (!pickup && !f.storeName.value.trim()) return show('請填寫 7-11 門市名稱', f.storeName);
      if (!pickup && !/^\d{6}$/.test(f.storeId.value.trim())) return show('7-11 門市店號是 6 位數字', f.storeId);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.value.trim())) return show('請填寫正確的 Email，出貨通知會寄到這裡', f.email);
      var mbx = document.getElementById('mergeBox');
      if (mbx && !mbx.hidden && !f.merge.value) return show('請選擇要不要併單', document.querySelector('input[name=merge]'));
      var mid = mbx && !mbx.hidden && f.merge.value === 'yes' && f.mergeId ? f.mergeId.value.trim().toUpperCase() : '';
      if (mid && !/^TM\d{9}(-\d{1,2})?$/.test(mid)) return show('原訂單編號格式不對，例如 TM261224005；這期第一次買請空白', f.mergeId);
      if (!f.agree.checked) return show('請先勾選同意個資使用說明', f.agree);
      var lvl = cartLines().filter(function (l) { return l.ok && l.p.priceTag === '直播價'; });
      if (lvl.length && !MEMBER) { sessionStorage.setItem('tingmi_back', '#/cart'); return show('直播價商品要先登入會員才能結帳，請按上面的「登入／註冊會員」。'); }
      var lvo = lvl.filter(function (l) { return liveLimit() > 0 && l.it.qty > liveLimit(); })[0];
      if (lvo) return show('#' + lvo.p.sku + ' ' + lvo.v.label + ' 直播價每人限購 ' + liveLimit() + ' 件，請調整數量');
      if (DEMO) return show('這是示範模式，不會真的下單。要正式下單請到 tingmi.tw（網址不要加 ?demo=1）。');
      if (!ONLINE) return show(offlineMsg());
      var ok = cartLines().filter(function (l) { return l.ok; });
      var btn = document.getElementById('submitBtn'); btn.disabled = true; btn.textContent = '送出中…'; show('');
      // 這次結帳的請求編號：網路重試或重按時沿用同一個，後台只會成立一筆訂單
      var reqId = sessionStorage.getItem('tingmi_req' + SITE_KEY);
      if (!reqId) { reqId = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); sessionStorage.setItem('tingmi_req' + SITE_KEY, reqId); }
      // 試算表後台用 text/plain 送出，瀏覽器才不會先多問一次（Apps Script 不回應那種詢問）
      fetch(SHEET_API || API + '/orders', {
        method: 'POST', headers: { 'Content-Type': SHEET_API ? 'text/plain;charset=utf-8' : 'application/json' },
        body: JSON.stringify({
          items: ok.map(function (l) { return { sku: l.p.sku, label: l.v.label, qty: l.it.qty }; }),
          customer: { name: f.name.value.trim(), phone: phone, storeName: f.storeName.value.trim(), storeId: f.storeId.value.trim(), email: f.email.value.trim(), note: f.note.value.trim() },
          ref: REF ? REF.name : '', live: LIVE, token: MEMBER ? MEMBER.token : '',
          pickup: pickup ? 'store' : '', merge: mbx && !mbx.hidden ? f.merge.value : '', mergeId: mid, shipTogether: f.ship && !pickup ? f.ship.value : 'together', payment: f.payment.value || 'transfer', agree: true, requestId: reqId,
          coupon: COUPON ? COUPON.code : '', useCredit: creditUse() > 0
        })
      }).then(function (r) { return r.json(); }).then(function (res) {
        if (!res.ok) { btn.disabled = false; btn.textContent = '送出訂單'; show(res.error || '送出失敗，請再試一次'); return loadInventory().then(function () { }); }
        res.order.phone = phone; // 只存在客人自己的瀏覽器，給「我已付款」帶入
        sessionStorage.setItem('tingmi_last_order', JSON.stringify(res.order));
        sessionStorage.removeItem('tingmi_req' + SITE_KEY);
        setCoupon(null); CREDIT = null; USE_CREDIT = false;
        cartSave([]);
        loadInventory().then(function () { location.hash = '#/done/' + res.order.id; });
      }).catch(function () {
        btn.disabled = false; btn.textContent = '送出訂單';
        show('網路不穩，訂單沒有送出。請再按一次，或改用 LINE 下單。');
      });
    });
  }
  function viewDone(id) {
    var o = null; try { o = JSON.parse(sessionStorage.getItem('tingmi_last_order') || 'null'); } catch (e) { }
    if (!o || o.id !== id) return '<p class="empty">找不到這筆訂單資訊。<br>有問題請私訊官方 LINE @tingmi20。</p>';
    var text = '您好，我在官網下單了，訂單編號：' + o.id + '\n' + o.items.map(function (it, i) {
      return (i + 1) + '. ' + it.name + ' #' + it.sku + '｜' + it.label + '｜× ' + it.qty;
    }).join('\n') + (o.discount ? '\n折扣：-' + money(o.discount) : '') + '\n應付金額：' + money(o.grand != null ? o.grand : o.total) + (o.shipping > 0 ? '（含運費 ' + money(o.shipping) + '）' : '') + (o.addon ? '\n加買，併進原訂單 ' + o.addon.root : o.merged ? '\n和 ' + o.merged.with.join('、') + ' 併單，同一箱寄出' : '');
    return '<div class="done"><div class="done-mark" aria-hidden="true">✓</div><h1>' + (o.addon ? '已加進原訂單' : '訂單已送出') + '</h1>' +
      (o.addon ? '<div class="merge-note">這次買的 ' + o.addon.qty + ' 件已加進訂單 <b>' + esc(o.addon.root) + '</b>，' + (o.addon.direct ? '兩次合起來付一次就好。' : '前一次的款項已付（或核對中），這次只要補差額。逾期沒補只會取消這次加買的商品，原本的照常寄出。') + '</div>' : '') +
      '<p>' + (o.addon && !o.addon.direct ? '補款編號' : '訂單編號') + ' <b class="oid">' + esc(o.id) + '</b></p>' +
      (o.grand != null && o.grand <= 0 && (o.credit || o.addon) ? '<p class="status-line">目前狀態：<b class="st-chip">已付款</b></p><p class="cart-note">' + (o.credit ? '這張已用購物金全額折抵，' : '合併後滿額免運，') + '不用再付款' + (o.grand < 0 ? '；多付的 ' + money(-o.grand) + ' 我們會再跟您確認怎麼退' : '，我們會盡快安排') + '。</p>' :
      '<p class="status-line">目前狀態：<b class="st-chip">待付款</b>' + (o.deadline ? '　付款期限：<b>' + esc(o.deadline) + '</b>' : '') + '</p>' +
      '<p class="cart-note">商品已為您保留，請在期限內付款並回報；' + (o.addon && !o.addon.direct ? '逾期未付款，這次加買的商品會取消。' : '逾期未付款，訂單不成立。') + '應付金額以本頁與後台計算為準。</p>') +
      '<ul class="done-list">' + o.items.map(function (it) {
        return '<li><span>' + esc(it.name) + ' #' + esc(it.sku) + '<br><small>' + esc(it.label) + '｜' + (it.type === 'stock' ? '現貨' : '預購') + '｜× ' + it.qty + '</small></span><b>' + money(it.subtotal) + '</b></li>';
      }).join('') + '</ul>' +
      '<div class="cart-sum sub"><span>商品合計</span><b>' + money(o.total) + '</b></div>' +
      discountRows({ parts: o.discounts || [] }) +
      (o.pickup ? '<div class="merge-note">門市自取：' + PICKUP_ADDR + '。付款確認後幫您保留 ' + (SETTINGS.pickupDays || 7) + ' 天，到店報訂單編號或手機取貨。</div>' : '') +
      (o.merged && !o.addon ? '<div class="merge-note">已和 <b>' + esc(o.merged.with.join('、')) + '</b> 併單（' + esc(o.merged.period) + '），同一箱寄出，運費合併計算。</div>' : '') +
      (o.addon ? '' : o.mergeOpt === 'yes' ? '<div class="merge-note">您選了<b>併單</b>：這張會等' + esc(o.mergeUntil) + '後，和同期選併單的訂單一起寄出。</div>' : o.mergeOpt === 'no' ? '<div class="merge-note">您選了<b>不併單</b>：確認付款後就安排出貨。</div>' : '') +
      (o.grand != null ? '<div class="cart-sum sub' + (o.shipping < 0 ? ' disc' : '') + '"><span>' + (o.shipping < 0 ? '併單折抵已付運費' : '運費') + '</span><b>' + shipText(o.shipping, o.merged) + '</b></div>' +
        '<div class="cart-sum"><span>應付金額</span><b>' + money(Math.max(0, o.grand)) + '</b></div>' : '') +
      (o.mixed ? '<p class="cart-note">寄送方式：' + (o.shipTogether ? '一起寄（等預購到貨，同一箱寄出）' : '分開寄（現貨先寄，預購到貨再寄第二箱，運費已含加收 ' + money(o.splitFee || SETTINGS.splitFee) + '）') + '</p>' : '') +
      (o.mergeOpt === 'yes' ? '' : '<p class="cart-note">現貨一週內出貨' + (o.items.some(function (it) { return it.type !== 'stock'; }) ? '，預購' + esc(o.items.filter(function (it) { return it.type !== 'stock'; }).map(function (it) { return etaOf(bySku(it.sku)); }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join('、')) + '（付款後開始計算）' : '') + '。</p>') +
      (o.grand != null && o.grand <= 0 && (o.credit || o.addon) ? '' : payInfo(o.grand != null ? o.grand : o.total) +
      payForm(o.id, o.phone || '', o.grand != null ? o.grand : o.total)) +
      '<a class="btn ghost block" href="#/track?id=' + encodeURIComponent(o.id) + '" style="margin-top:14px">之後查訂單進度</a>' +
      '<button type="button" class="btn ghost block" id="doneLine" style="margin-top:8px">有問題？傳訂單給官方 LINE</button>' +
      '<a class="btn ghost block" href="' + SHOP + '" style="margin-top:8px">繼續逛逛</a></div>' +
      '<script type="text/plain" id="doneText">' + esc(text) + '</script>';
  }

  // ---------- 付款資訊與「我已付款」 ----------
  var PAY = {
    deadline: function () { return '請於' + SETTINGS.payDeadlineText + '完成付款並回報。逾期未付款，訂單不成立。'; },
    banks: [
      { title: '網銀／ATM 轉帳', bank: '台灣銀行', code: '004', acct: '249001015965' },
      { title: '無卡匯款・中國信託', bank: '中國信託', code: '822', acct: '026540253456', only: 1 },
      { title: '無卡匯款・台新銀行', bank: '台新銀行', code: '812', acct: '28881024417210', only: 1, note: '無卡匯款兩個帳號擇一即可。' }
    ],
    // link：店家提供的付款連結（手機點了會直接開 App）；沒有就只顯示 QR Code
    wallets: [
      { name: 'LINE Pay', img: 'images/pay/line-pay.jpeg', app: 'LINE Pay', link: 'https://line.me/R/pay/payment?action=reserve&encPath=xcSovENKF7AfP4fFfH9MF1Z0qn4CzDdrHgvLkynC4tZXZ2qlcDZymzdaiIiKMh1s&merchantProvider=LINEPAY' }
    ]
  };
  // 回報選項：method 是後台認得的付款方式（只有三種，不能改字）；to 是錢進哪個帳戶（ask＝另外問客人轉進哪家），和付款時間一起寫進回報內容給店家對帳
  var PAY_METHODS = [
    { key: 'bot', label: '網銀／ATM 轉帳', method: '網銀／ATM 轉帳', ask: 1 },
    { key: 'ctbc', label: '無卡匯款到中國信託', method: '無卡匯款', to: '中信', time: '存款' },
    { key: 'taishin', label: '無卡匯款到台新銀行', method: '無卡匯款', to: '台新', time: '存款' },
    { key: 'linepay', label: 'LINE Pay', method: 'LINE Pay', time: '付款', name: 1 }
  ];
  // 最近 14 天（台灣時間），今天在最前面
  function payDays() {
    var out = [], now = Date.now() + 8 * 3600e3;
    for (var i = 0; i < 14; i++) {
      var d = new Date(now - i * 864e5), v = (d.getUTCMonth() + 1) + '/' + d.getUTCDate();
      out.push('<option value="' + v + '">' + v + '（' + (i === 0 ? '今天' : i === 1 ? '昨天' : '週' + '日一二三四五六'.charAt(d.getUTCDay())) + '）</option>');
    }
    return out.join('');
  }
  function payInfo(amount) {
    return '<section class="pay"><h2>付款方式</h2>' +
      (amount ? '<p class="pay-amt">應付金額 <b>' + money(amount) + '</b></p>' : '') +
      '<p class="pay-due">' + PAY.deadline() + '</p>' +
      PAY.banks.map(function (b) {
        return '<div class="pay-card"><h3>' + b.title + '</h3>' +
          '<div class="pay-row"><span>' + b.bank + '（銀行代號）</span><b>' + b.code + '</b><button type="button" class="pay-copy" data-copy="' + b.code + '">複製</button></div>' +
          '<div class="pay-row"><span>帳號</span><b>' + b.acct + '</b><button type="button" class="pay-copy" data-copy="' + b.acct + '">複製</button></div>' +
          (b.only ? '<p class="hint"><b>只收無卡匯款</b>，網銀／ATM 轉帳請轉到台灣銀行。請留下明細，回報時要填存款時間。</p>' : '') +
          (b.note ? '<p class="hint">' + b.note + '</p>' : '') + '</div>';
      }).join('') +
      '<div class="pay-card"><h3>LINE Pay</h3>' +
      '<p class="hint">用手機付款：先按「儲存 QR Code」把圖存到相簿，打開付款 App 的「掃描」，再從相簿選這張圖。用電腦看的話，直接拿手機掃畫面就好。</p>' +
      PAY.wallets.map(function (w) {
        return '<details class="pay-qr"' + (PAY.wallets.length === 1 ? ' open' : '') + '><summary>' + w.name + '</summary>' +
          (w.link ? '<a class="btn primary block" href="' + esc(w.link) + '">用手機開啟 ' + w.name + ' 付款</a>' +
            '<p class="hint">會打開 ' + w.name + ' 的「TingMi」付款畫面，請輸入應付金額' + (amount ? ' <b>' + money(amount) + '</b>' : '') + '，付款後回來按「我已付款」。</p>' : '') +
          '<img src="' + w.img + '" alt="TingMi ' + w.name + ' 付款 QR Code" loading="lazy">' +
          '<a class="btn ghost block" href="' + w.img + '" download="TingMi-' + w.name.replace(/\s/g, '') + '.jpeg">儲存 QR Code</a>' +
          '<p class="hint">打開 ' + w.app + ' →「掃描」→ 點掃描畫面上的「相簿／圖片」選剛存的圖 → 輸入應付金額。</p></details>';
      }).join('') + '</div></section>';
  }
  var PAY_TIME_CSS = 'width:100%;min-width:0;min-height:46px;box-sizing:border-box;border-radius:10px;border:1px solid var(--line);background:#fff;padding:10px 12px;font:inherit;font-size:16px;font-weight:400;color:var(--ink);-webkit-appearance:none;appearance:none';
  function payForm(id, phone, amount) {
    return '<form class="checkout payform" id="payForm" novalidate><h3>付款完成後，請按這裡回報</h3>' +
      '<div class="two"><label>訂單編號<input name="id" maxlength="14" required placeholder="TM開頭" value="' + esc(id || '') + '"></label>' +
      '<label>下單手機<input name="phone" type="tel" inputmode="numeric" maxlength="12" required placeholder="09xxxxxxxx" value="' + esc(phone || '') + '"></label></div>' +
      '<label>付款方式<select name="method" required><option value="">請選擇</option>' +
      PAY_METHODS.map(function (m) { return '<option value="' + m.key + '">' + m.label + '</option>'; }).join('') + '</select></label>' +
      '<label id="payNameBox" hidden>您在 LINE Pay 上的名稱<input name="payname" maxlength="20" placeholder="例如：王小美"></label>' +
      '<div class="two" id="payTimeBox" style="grid-template-columns:1fr 1fr" hidden><label><span id="payDayLabel">付款日期</span><select name="payday"><option value="">請選擇</option>' + payDays() + '</select></label>' +
      '<label><span id="payTimeLabel">付款時間</span><input name="paytime" type="time" style="' + PAY_TIME_CSS + '"></label></div>' +
      '<p class="hint" id="payTimeHint" style="margin:-4px 0 0" hidden></p>' +
      '<label id="payBankBox" hidden>您轉進哪一個銀行？<select name="paybank"><option value="">請選擇</option><option value="台銀">台灣銀行（帳號尾數 5965）</option><option value="中信">中國信託（帳號尾數 3456）</option><option value="台新">台新銀行（帳號尾數 7210）</option></select></label>' +
      '<label id="payLast5Box" hidden>您的轉出帳號末 5 碼<input name="last5" inputmode="numeric" maxlength="5" placeholder="5 個數字"></label>' +
      '<label>付款金額<input name="amount" inputmode="numeric" maxlength="7" required value="' + (amount || '') + '"></label>' +
      '<label>備註（選填）<input name="memo" maxlength="40"></label>' +
      '<div class="form-err" id="payErr" role="alert"></div>' +
      '<button class="btn primary block" type="submit" id="payBtn">我已付款，送出回報</button></form>';
  }
  function bindPay() {
    [].forEach.call(document.querySelectorAll('.pay-copy'), function (b) {
      b.addEventListener('click', function () { copyText(b.dataset.copy, '已複製 ' + b.dataset.copy); b.textContent = '已複製'; setTimeout(function () { b.textContent = '複製'; }, 1500); });
    });
    var form = document.getElementById('payForm'); if (!form) return;
    function chosen() { return PAY_METHODS.filter(function (m) { return m.key === form.elements.method.value; })[0]; }
    // 依付款方式只顯示要填的欄位
    function syncFields() {
      var m = chosen(), $ = function (x) { return document.getElementById(x); };
      $('payNameBox').hidden = !(m && m.name);
      $('payTimeBox').hidden = $('payTimeHint').hidden = !(m && m.time);
      $('payBankBox').hidden = $('payLast5Box').hidden = !(m && m.ask);
      if (!m) return;
      if (m.time) {
        $('payDayLabel').textContent = m.time + '日期'; $('payTimeLabel').textContent = m.time + '時間';
        $('payTimeHint').textContent = m.name ? '時間請看 LINE Pay 的付款紀錄。' : '時間請看 ATM 明細表或存款通知。';
      }
    }
    form.elements.method.addEventListener('change', function () { document.getElementById('payErr').textContent = ''; syncFields(); });
    syncFields();
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form.elements, err = document.getElementById('payErr'), m = chosen();
      function show(m, el) { err.textContent = m; if (el) el.focus(); }
      var id = f.id.value.trim().toUpperCase(), phone = f.phone.value.replace(/[\s-]/g, ''), last5 = m && m.ask ? f.last5.value.trim() : '', memo = [];
      var amount = Number(f.amount.value.replace(/[^\d]/g, ''));
      if (!/^TM\d{9}(-\d{1,2})?$/.test(id)) return show('訂單編號格式不對，例如 TM261210001', f.id);
      if (!/^09\d{8}$/.test(phone)) return show('手機號碼請填下單時的 09 開頭 10 碼', f.phone);
      if (!m) return show('請選付款方式', f.method);
      if (m.to) memo.push('存到' + m.to);
      if (m.ask) {
        if (!f.paybank.value) return show('請選您轉進哪一個銀行', f.paybank);
        memo.push('轉到' + f.paybank.value);
      }
      if (m.name) {
        var pn = f.payname.value.trim();
        if (!pn) return show('請填您在 LINE Pay 上的名稱', f.payname);
        memo.push('LINE Pay 名稱 ' + pn);
      }
      if (m.time) {
        if (!f.payday.value) return show('請選' + m.time + '日期', f.payday);
        if (!/^\d{2}:\d{2}/.test(f.paytime.value)) return show('請填' + m.time + '時間', f.paytime);
        var hm = f.paytime.value.slice(0, 5), nowTw = new Date(Date.now() + 8 * 3600e3 + 10 * 60e3).toISOString().slice(11, 16);
        if (f.payday.selectedIndex === 1 && hm > nowTw && nowTw > '00:10') return show('這個時間還沒到，請確認' + m.time + '日期和時間', f.paytime);
        memo.push(m.time + '時間 ' + f.payday.value + ' ' + hm);
      }
      if (f.memo.value.trim()) memo.push(f.memo.value.trim());
      if (m.key === 'bot' && !/^\d{5}$/.test(last5)) return show('請填轉出帳號的末 5 碼', f.last5);
      if (last5 && !/^\d{5}$/.test(last5)) return show('末 5 碼要填 5 個數字', f.last5);
      if (!(amount > 0)) return show('請填付款金額', f.amount);
      if (!SHEET_API) return show(offlineMsg());
      var btn = document.getElementById('payBtn'); btn.disabled = true; btn.textContent = '送出中…'; show('');
      fetch(SHEET_API, {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({ action: 'paid', id: id, phone: phone, method: m.method, last5: last5, amount: amount, memo: memo.join('｜') })
      }).then(function (r) { return r.json(); }).then(function (res) {
        if (!res.ok) { btn.disabled = false; btn.textContent = '我已付款，送出回報'; return show(res.error || '送出失敗，請再試一次'); }
        form.outerHTML = res.report && res.report.extra ? '<div class="pay-ok"><div class="done-mark" aria-hidden="true">✓</div><h3>已收到您的補運費回報</h3><p>訂單 ' + esc(id) + ' 我們核對入帳後就會寄出，謝謝您！</p></div>'
          : '<div class="pay-ok"><div class="done-mark" aria-hidden="true">✓</div><h3>已收到您的付款回報</h3>' +
          '<p>訂單 ' + esc(id) + ' 目前狀態：<b class="st-chip">待核帳</b></p><p>我們核對入帳後會改為「已付款」並安排出貨，謝謝您！</p></div>';
      }).catch(function () {
        btn.disabled = false; btn.textContent = '我已付款，送出回報';
        show('網路不穩，回報沒有送出，請再按一次。');
      });
    });
  }
  // ---------- 訂單進度（會員頁、查訂單頁共用） ----------
  var TRACK_URL = 'https://eservice.7-11.com.tw/e-tracking/search.aspx';
  var PICKUP_ADDR = '台中市北區一中街 160-20 號 1 樓（營業 14:00～22:00）';

  // 併單期（後台「設定」的「併單期」）：例如 [[1,2,3],[4,5,6,7]] → 「週一～週三、週四～週日」
  function mergeText() {
    var g = SETTINGS.mergeGroups || [], W = '一二三四五六日';
    if (!g.length) return '';
    return g.map(function (x) { return '週' + W.charAt(x[0] - 1) + (x.length > 1 ? '～週' + W.charAt(x[x.length - 1] - 1) : ''); }).join('、') + '各為一期，';
  }
  // 今天屬於哪一期併單（台灣時間）：{ label: '週四～週日', end: '12/20（週日）' }；今天不在任何一期回傳 null
  function curPeriod() {
    var g = SETTINGS.mergeGroups || [], W = '一二三四五六日', t = new Date(Date.now() + 8 * 3600e3), u = t.getUTCDay() || 7;
    var x = g.filter(function (a) { return a.indexOf(u) >= 0; })[0];
    if (!x) return null;
    var end = new Date(t.getTime() + (x[x.length - 1] - u) * 864e5);
    return { label: '週' + W.charAt(x[0] - 1) + (x.length > 1 ? '～週' + W.charAt(x[x.length - 1] - 1) : ''), end: (end.getUTCMonth() + 1) + '/' + end.getUTCDate() + '（週' + W.charAt(x[x.length - 1] - 1) + '）' };
  }
  function mergeBox(staff) {
    var cp = curPeriod(); if (!cp) return '';
    return '<fieldset class="ship" id="mergeBox"><legend>要不要併單？（必選）</legend>' +
      (staff ? '<p class="hint" id="sShipHint" hidden>現貨＋預購選「一起寄」時不用管這題（整箱等預購到齊）。</p>' : '<p class="hint" id="mergeSplit" hidden>您選了分開寄：這題只管<b>現貨那一箱</b>，預購那箱到貨就寄。</p>') +
      '<label><input type="radio" name="merge" value="yes"> <span><b>要併單</b>：這張先不寄，等這期（' + cp.label + '）結束、' + cp.end + '後一起寄。這期已經有訂單的話，會直接加進那一張，付過款的只要補差額，運費合併計算。</span></label>' +
      '<div id="mergeMore" hidden>' + (staff ? '' : '<label style="display:block">原訂單編號（這期第一次買請空白）<input style="width:100%;margin-top:6px"  name="mergeId" maxlength="14" autocapitalize="characters" placeholder="例如 TM261224005"></label><p class="hint" style="margin:6px 0 8px">' + (MEMBER ? '您已登入會員，用同一個 Email 和手機下的訂單會自動找到，不用填。' : '編號在下單後的畫面和付款資訊裡；登入會員就不用填。') + '</p>') + '<div id="mergeInfo" role="status"></div></div>' +
      '<label><input type="radio" name="merge" value="no"> <span><b>不併單</b>：確認付款後就安排出貨（現貨一週內出貨），運費這張自己算；寄出後，之後的單就不能再和它合併運費。</span></label></fieldset>';
  }
  // 併單前先看會加進哪一張訂單、這次大概要付多少（實際金額以送出後為準）
  function bindMergeCheck(form, body, goods) {
    var more = document.getElementById('mergeMore'), out = document.getElementById('mergeInfo'), last = '', timer = null; if (!more) return;
    function run(now) {
      var mb = document.getElementById('mergeBox'), yes = form.elements.merge && form.elements.merge.value === 'yes' && !mb.hidden;
      more.hidden = !yes; if (!yes || DEMO || !SHEET_API) return;
      var b = body(), key = JSON.stringify(b);
      if (!/^09\d{8}$/.test(b.phone) || (b.mergeId && !/^TM\d{9}(-\d{1,2})?$/.test(b.mergeId)) || (!b.staff && !b.token && !b.mergeId)) { last = ''; out.innerHTML = ''; return; }
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (key !== last) {
          last = key; out.innerHTML = '<small class="muted">找這期的訂單中…</small>';
          b.action = 'merge_check';
          memberApi(b).then(function (res) { if (last === key) { out._m = res.ok ? res.merge : null; paint(res.ok ? '' : res.error); } }).catch(function () { if (last === key) { last = ''; out.innerHTML = ''; } });
        } else if (out._m) paint('');
      }, now ? 0 : 500);
    }
    function paint(err) {
      var m = out._m, g = goods();
      if (err) { out.innerHTML = '<p class="form-err">' + esc(err) + '</p>'; return; }
      if (!m || !m.found) { out.innerHTML = '<small class="muted">這期還沒有可以加進去的訂單，這張會是第一張。</small>'; return; }
      var ship = g == null ? 0 : shipFor(m.goods + g) - m.ship, add = g == null ? null : g + ship;
      out.innerHTML = '<div class="merge-note">會加進訂單 <b>' + esc(m.id) + '</b>，寄到原訂單的門市：' + esc(m.store) + '。<br>' +
        (m.direct ? (m.due ? '原本的 ' + money(m.due) + ' 還沒付款，' : '') + '兩次<b>合起來付一次</b>' + (add == null ? '。' : '，約 <b>' + money(Math.max(0, m.due + add)) + '</b>。')
          : '前一次的款項已付（或核對中），這次<b>只補差額</b>' + (add == null ? '。' : '約 <b>' + money(Math.max(0, add)) + '</b>。')) +
        (ship < 0 ? '合計滿額免運，付過的運費 ' + money(-ship) + ' 已扣回。' : '') + '</div>';
      if (b2()) b2()(m);
    }
    function b2() { return form._onMerge; }
    form.addEventListener('change', function () { run(false); }); form.addEventListener('input', function (e) { if (/^(phone|mergeId)$/.test(e.target.name)) run(false); });
    run(true);
  }
  function shipText(n, merged) { return n < 0 ? '-' + money(-n) : n ? money(n) : merged ? '免運（併單）' : '免運'; }
  function mergeLine(o) { return o.mergedWith && o.mergedWith.length ? '<div class="merge-note">和 <b>' + esc(o.mergedWith.join('、')) + '</b> 同一箱寄出</div>' : ''; }
  // 加買還在等補款：在原訂單下面列出來
  function addonHtml(o) {
    return (o.addons || []).map(function (x) {
      return '<div class="merge-note"><b>加買：' + x.items.map(esc).join('、') + '</b><br>' +
        (x.status === '待付款' ? '還要補 <b>' + money(x.due) + '</b>' + (x.deadline ? '，請在 ' + esc(x.deadline) + ' 前付款，逾期只會取消加買的商品' : '') + '。<a class="link" href="#/pay?id=' + encodeURIComponent(x.id) + '&amt=' + x.due + '">看付款帳號／回報補款</a>'
          : x.status === '待核帳' ? '已收到補款回報（' + money(x.due) + '），店家核對中。' : '補款已確認，會和這張訂單一起寄出。') + '</div>';
    }).join('');
  }
  function addonOf(id) { var m = /^(TM\d{9})-\d+$/.exec(id); return m ? '<div class="merge-note">這是訂單 <b>' + m[1] + '</b> 的加買補款，付款確認後會併進那張，同一箱寄出。</div>' : ''; }
  function progressHtml(o) {
    var st = o.status;
    if (st === '已取消') return '<div class="track-note cancel">這筆訂單已取消。有疑問請私訊官方 LINE @tingmi20。</div>';
    var step = st === '已出貨' ? 2 : st === '已付款' ? 1 : 0;
    var labels = ['已下單', '已付款', o.pickup ? '已取貨' : '已出貨'];
    var bar = '<ol class="track-bar">' + labels.map(function (l, i) {
      return '<li class="' + (i < step ? 'done' : i === step ? 'now' : '') + '"><i></i><span>' + l + '</span></li>';
    }).join('') + '</ol>';
    var note = '';
    if (st === '待付款' && o.payAtStore) note = '這張是<b>到店付款</b>：商品幫您保留在門市（' + PICKUP_ADDR + '），來店時付款就能取貨，報訂單編號或手機就好。';
    else if (st === '待付款') note = '還沒收到付款回報' + (o.deadline ? '，請在 <b>' + esc(o.deadline) + '</b> 前付款' : '') + '。<a class="link" href="#/pay?id=' + encodeURIComponent(o.id) + (o.total ? '&amt=' + o.total : '') + '">看付款帳號／回報付款</a>';
    else if (st === '待核帳') note = '已收到您的付款回報，店家核對入帳中（營業時間 14:00～22:00 處理）。';
    else if (st === '已付款' && o.pickup) note = '已確認付款，商品幫您保留在門市：' + PICKUP_ADDR + '。' + (o.eta ? '預購商品' + esc(o.eta) + '到貨，到了我們會通知您再來取。' : '現貨可以直接到店取貨，報訂單編號或手機就好。');
    else if (st === '已出貨' && o.pickup) note = '已完成取貨，謝謝您！';
    else if (st === '已付款' && o.mergeWait) note = '已確認付款。這張選了併單，會等' + esc(o.mergeWait) + '後和同期訂單一起寄出，寄出後會寄 Email 通知您。';
    else if (st === '已付款') note = '已確認付款，商品準備中。' + (o.eta ? '預購商品' + esc(o.eta) + '（付款後開始計算），到貨就寄出。' : o.eta === '' ? '現貨一週內寄出。' : '現貨一週內寄出，預購依商品頁的預計到貨時間寄出。') + '寄出後會寄 Email 通知您。';
    else if (st === '已出貨') note = '已經寄出' + (o.shippedAt ? '（' + esc(o.shippedAt) + '）' : '') + '！商品到店後 7-11 會傳簡訊通知您取貨，請在 7 天內取件。' +
      (o.shipNo ? '<div class="ship-no">寄件編號 <b>' + esc(o.shipNo) + '</b><button type="button" class="pay-copy" data-track="' + esc(o.shipNo) + '">複製並查詢貨況</button></div>' +
        '<small class="hint">會打開 7-11 貨態查詢，貼上寄件編號、輸入驗證碼就能看到包裹到哪裡。</small>' : '');
    if (o.extra && /待付/.test(o.extra)) note = '已改成 7-11 寄送，<b>還要補運費 ' + money(parseInt(o.extra, 10) || 0) + '</b>，付款後按「我已付款」回報，我們收到就寄出。<a class="link" href="#/pay?id=' + encodeURIComponent(o.id) + '&amt=' + (parseInt(o.extra, 10) || 0) + '">看付款帳號／回報補運費</a>';
    else if (o.extra && /已回報/.test(o.extra)) note = '已收到補運費回報，核對後就會寄出。';
    var canShip = o.pickup && st !== '已出貨' && st !== '已取消' && !(o.payAtStore && st === '待付款');
    return bar + (note ? '<div class="track-note">' + note + '</div>' : '') +
      (canShip ? (o.phone ? '<details class="to-ship"><summary>改成 7-11 寄送</summary><form class="checkout" data-toship="' + esc(o.id) + '" novalidate><div class="two">' +
        '<label>7-11 門市名稱<input name="storeName" maxlength="40" placeholder="例如：一中門市"></label><label>門市店號<input name="storeId" inputmode="numeric" maxlength="6" placeholder="6 位數字"></label></div>' +
        '<p class="hint">' + (SETTINGS.shipFee ? '訂單未滿 ' + money(SETTINGS.shipFree) + ' 要補運費 ' + money(SETTINGS.shipFee) + '。' : '') + '改了就不能改回門市自取。</p>' +
        '<button type="submit" class="btn primary block">確定改成寄送</button><p class="form-err" role="alert"></p></form></details>'
        : '<a class="link" href="#/track?id=' + encodeURIComponent(o.id) + '">想改成 7-11 寄送？到查訂單頁改</a>') : '');
  }
  function bindTrackCopy(scope) {
    if (!scope) return;
    scope.addEventListener('submit', function (e) {
      var fm = e.target.closest('[data-toship]'); if (!fm) return;
      e.preventDefault();
      var er = fm.querySelector('.form-err'), sn = fm.elements.storeName.value.trim(), si = fm.elements.storeId.value.trim();
      if (!sn) { er.textContent = '請填 7-11 門市名稱'; return; }
      if (!/^\d{6}$/.test(si)) { er.textContent = '門市店號是 6 位數字'; return; }
      var f2 = document.getElementById('trackForm'), phone = f2 ? f2.elements.phone.value.replace(/[\s-]/g, '') : '';
      var bt = fm.querySelector('button'); bt.disabled = true; bt.textContent = '送出中…';
      memberApi({ action: 'to_ship', id: fm.dataset.toship, phone: phone, storeName: sn, storeId: si }).then(function (res) {
        bt.disabled = false; bt.textContent = '確定改成寄送';
        if (!res.ok) { er.textContent = res.error; return; }
        var c = res.change;
        fm.closest('.to-ship').outerHTML = '<div class="track-note">已改成寄到 7-11 ' + esc(sn) + '。' +
          (c.owe ? '請補運費 <b>' + money(c.owe) + '</b>，付款後按「我已付款」回報。<a class="link" href="#/pay?id=' + encodeURIComponent(c.id) + '&amt=' + c.owe + '">看付款帳號／回報補運費</a>'
            : c.unpaid ? '應付金額變成 <b>' + money(c.total) + '</b>（' + (c.fee ? '含運費 ' + money(c.fee) : '免運') + '），請在期限內付款。<a class="link" href="#/pay?id=' + encodeURIComponent(c.id) + '&amt=' + c.total + '">去付款</a>'
            : '已滿免運，不用補運費，我們會照常寄出。') + '</div>';
      }).catch(function () { bt.disabled = false; bt.textContent = '確定改成寄送'; er.textContent = '網路不穩，請再按一次'; });
    });
    scope.addEventListener('click', function (e) {
      var b = e.target.closest('[data-track]'); if (!b) return;
      copyText(b.dataset.track, '已複製寄件編號 ' + b.dataset.track);
      window.open(TRACK_URL, '_blank', 'noopener');
    });
  }
  function viewTrack(params) {
    var o = null; try { o = JSON.parse(sessionStorage.getItem('tingmi_last_order') || 'null'); } catch (e) { }
    var id = params.id || (o && o.id) || '', phone = (o && o.id === id && o.phone) || (MEMBER && MEMBER.phone) || '';
    return '<section class="section member"><h1>查訂單進度</h1>' +
      '<p class="cart-note">輸入訂單編號和下單時填的手機，就能看到付款、出貨進度和 7-11 寄件編號。' + (MEMBER ? '' : '會員也可以在<a href="#/member"><u>會員頁</u></a>看全部訂單。') + '</p>' +
      '<form class="checkout" id="trackForm" novalidate><div class="two">' +
      '<label>訂單編號<input name="id" maxlength="14" placeholder="TM開頭" value="' + esc(id) + '"></label>' +
      '<label>下單手機<input name="phone" type="tel" inputmode="numeric" maxlength="12" placeholder="09xxxxxxxx" value="' + esc(phone) + '"></label></div>' +
      '<button type="submit" class="btn primary block" id="trackBtn">查詢</button><p class="form-err" id="trackErr" role="alert"></p></form>' +
      '<div id="trackOut"></div>' +
      '<p class="cart-note">忘記訂單編號？下單後的 Email 和付款資訊裡都有，或私訊官方 LINE @tingmi20。</p></section>';
  }
  function bindTrack() {
    var form = document.getElementById('trackForm'), out = document.getElementById('trackOut'), err = document.getElementById('trackErr');
    bindTrackCopy(out);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form.elements, id = f.id.value.trim().toUpperCase(), phone = f.phone.value.replace(/[\s-]/g, '');
      if (!/^TM\d{9}(-\d{1,2})?$/.test(id)) { err.textContent = '訂單編號格式不對，例如 TM261215001'; return f.id.focus(); }
      if (!/^09\d{8}$/.test(phone)) { err.textContent = '手機號碼請填下單時的 09 開頭 10 碼'; return f.phone.focus(); }
      if (!SHEET_API) { err.textContent = offlineMsg(); return; }
      var btn = document.getElementById('trackBtn'); btn.disabled = true; btn.textContent = '查詢中…'; err.textContent = '';
      memberApi({ action: 'track', id: id, phone: phone }).then(function (res) {
        btn.disabled = false; btn.textContent = '查詢';
        if (!res.ok) { out.innerHTML = ''; err.textContent = res.error || '查詢失敗，請再試一次'; return; }
        var o = res.order; o.phone = phone;
        out.innerHTML = '<ul class="m-orders"><li><div class="mo-head"><b>' + esc(o.id) + '</b><span class="st-chip">' + esc(o.status) + '</span></div>' +
          '<small>' + esc(o.date) + (o.total ? '｜應付 ' + money(o.total) : '') + (o.pickup ? (o.payAtStore ? '｜門市自取・到店付款' : '｜門市自取') : '｜取貨：7-11 ' + esc(o.store)) + '</small>' + mergeLine(o) + addonOf(o.id) + addonHtml(o) + progressHtml(o) +
          '<small>' + o.items.map(function (it) { return esc(it.name) + (it.sku === '臨時' ? '' : ' #' + esc(it.sku) + '｜' + esc(it.label)) + '｜' + esc(it.type) + ' × ' + it.qty + (it.add ? '（' + esc(it.add) + ' 加買）' : ''); }).join('<br>') + '</small>' +
          (o.shipText && /先寄|一起寄/.test(o.shipText) ? '<small>' + esc(o.shipText) + '</small>' : '') + '</li></ul>';
      }).catch(function () { btn.disabled = false; btn.textContent = '查詢'; err.textContent = '網路不穩，請再按一次'; });
    });
    if (form.elements.id.value && form.elements.phone.value) form.dispatchEvent(new Event('submit', { cancelable: true }));
  }

  // ---------- 員工代客下單（tingmi.tw/#/staff，不在選單上；密碼在試算表「設定」） ----------
  var STAFF_KEY = 'tingmi_staff';
  function staffAuth() { try { return JSON.parse(localStorage.getItem(STAFF_KEY) || 'null'); } catch (e) { return null; } }
  function viewStaffOrder() {
    var a = staffAuth();
    if (!a) return '<section class="section member"><h1>代客下單</h1><p class="cart-note">員工專用。輸入你的名字和店主給的密碼。</p>' +
      '<form class="checkout" id="sLogin" novalidate><label>你的名字<input name="who" maxlength="10" placeholder="例如：小魚"></label>' +
      '<label>密碼<input name="pass" type="password" autocomplete="current-password"></label>' +
      '<button type="submit" class="btn primary block">進入</button><p class="form-err" id="sErr" role="alert"></p></form></section>';
    return '<section class="section member"><div class="section-head"><h1>代客下單</h1><button type="button" class="link" id="sOut">' + esc(a.who) + '・登出</button></div>' +
      '<p class="cart-note">客人在 LINE 結單時填這裡：先選哪位主播的客人，再填她賣出的商品。同一位客人在兩位主播都有喊單，按「＋ 併單」再加一區。最後成立一張訂單，運費一起算，業績照每件分給各自的主播。客人這期之前已經有訂單，選「要併單」會直接加進那張。</p>' +
      '<form class="checkout" id="sForm" novalidate>' +
      '<div id="sGroups"></div><button type="button" class="btn ghost block" id="sMerge">＋ 併單（另一位主播）</button>' +
      '<div id="sTemps"></div><button type="button" class="btn ghost block" id="sAddTemp">＋ 臨時商品（沒上架的東西）</button>' +
      '<datalist id="sSkus">' + visible().map(function (p) { return '<option value="' + esc(p.sku) + '">' + esc(p.name) + '</option>'; }).join('') + '</datalist>' +
      '<label>優惠碼（選填）<input name="coupon" maxlength="20" autocapitalize="characters"></label>' +
      '<fieldset class="ship" id="sShip" hidden><legend>這位客人現貨和預購都有，要怎麼寄？</legend>' +
      '<label><input type="radio" name="ship" value="together" checked> 一起寄：等預購到貨同一箱寄（不加運費）</label>' +
      '<label><input type="radio" name="ship" value="separate"> 分開寄：現貨先寄，加收運費 ' + money(SETTINGS.splitFee) + '</label></fieldset>' +
      '<fieldset class="ship"><legend>取貨方式</legend><label><input type="radio" name="pickup" value="711" checked> 7-11 取貨</label>' +
      '<label><input type="radio" name="pickup" value="store"> 門市自取（免運，一樣要先付款）</label>' +
      '<label><input type="radio" name="pickup" value="storepay"> <span><b>門市自取・到店付款</b>（只限店主同意的客人；不設付款期限、不會自動取消，客人來店再收錢）</span></label></fieldset>' +
      mergeBox(true) +
      '<h3>客人資料</h3>' +
      '<div class="two"><label>收件人姓名<input name="name" maxlength="30"></label>' +
      '<label>手機<input name="phone" type="tel" inputmode="numeric" maxlength="12" placeholder="09xxxxxxxx"></label></div>' +
      '<div id="sCredit"></div>' +
      '<div class="two"><label>7-11 門市名稱<input name="storeName" maxlength="40"></label>' +
      '<label>門市店號<input name="storeId" inputmode="numeric" maxlength="6" placeholder="6 位數字"></label></div>' +
      '<label>Email（選填，有填會寄付款資訊和出貨通知）<input name="email" type="email" inputmode="email" maxlength="80"></label>' +
      '<label>備註（選填）<input name="note" maxlength="300"></label>' +
            '<button type="submit" class="btn primary block" id="sBtn">成立訂單</button><p class="form-err" id="sErr" role="alert"></p></form>' +
      '<div id="sOutBox"></div></section>';
  }
  function bindStaffOrder() {
    var err = document.getElementById('sErr');
    var lf = document.getElementById('sLogin');
    if (lf) {
      lf.addEventListener('submit', function (e) {
        e.preventDefault();
        var who = lf.elements.who.value.trim(), pass = lf.elements.pass.value;
        if (!who || !pass) { err.textContent = '請填名字和密碼'; return; }
        memberApi({ action: 'staff_check', staffName: who, pass: pass }).then(function (res) {
          if (!res.ok) { err.textContent = res.error; return; }
          localStorage.setItem(STAFF_KEY, JSON.stringify({ who: who, pass: pass })); route();
        }).catch(function () { err.textContent = '網路不穩，請再按一次'; });
      });
      return;
    }
    var a = staffAuth(), form = document.getElementById('sForm'), groups = document.getElementById('sGroups'), temps = document.getElementById('sTemps');
    document.getElementById('sOut').addEventListener('click', function () { localStorage.removeItem(STAFF_KEY); route(); });
    var staffOpts = Object.keys(STAFF).map(function (k) { return '<option>' + esc(STAFF[k]) + '</option>'; }).join('');
    function addRow(box) {
      var d = document.createElement('div'); d.className = 's-item';
      d.innerHTML = '<input class="s-sku" list="sSkus" placeholder="貨號" maxlength="20" autocapitalize="characters"><select class="s-label"><option value="">先填貨號</option></select>' +
        '<input class="s-qty" type="number" min="1" max="20" value="1" inputmode="numeric"><button type="button" class="link s-del" aria-label="刪除">✕</button>' +
        '<input class="s-price" type="number" min="1" inputmode="numeric" placeholder="改價／每件（沒改價就空白）" aria-label="改價，每件的價錢" style="grid-column:1 / 4">' +
        '<label class="agree" style="grid-column:1 / -1"><input type="checkbox" class="s-clear"> <span>這件是出清</span></label>' +
        '<label class="agree s-pre" style="grid-column:1 / -1" hidden><input type="checkbox" class="s-topre"> <span>這件改成預購（不扣現貨，跟預購一起到貨再寄）</span></label>' +
        '<small class="s-info"></small>';
      box.appendChild(d);
    }
    function addGroup() {
      var g = document.createElement('div'); g.className = 's-group';
      var n = groups.children.length + 1;
      g.innerHTML = '<div class="s-ghead"><b>' + (n === 1 ? '第 1 位主播' : '併單：第 ' + n + ' 位主播') + '</b>' + (n > 1 ? '<button type="button" class="link s-gdel">移除這區</button>' : '') + '</div>' +
        '<div class="two"><label>哪位主播的客人<select class="s-ref"><option value="">請選擇</option>' + staffOpts + '<option value="-">不算主播（門市／一般）</option></select></label>' +
        '<label class="agree" style="align-self:end"><input type="checkbox" class="s-live"> <span>用直播價（勾了就用直播價，不管今天有沒有直播；沒設定直播價的照原價）</span></label></div>' +
        '<small class="muted">單件降價或出清填「改價」，填每件的價錢。同款 3 色以上一起買，按「＋ 包色」填總價。</small><div class="s-items"></div><div class="s-packs"></div>' +
        '<div class="two" style="gap:8px"><button type="button" class="btn ghost block s-addrow">＋ 再加一件</button><button type="button" class="btn ghost block s-addpack">＋ 包色</button></div>';
      groups.appendChild(g);
      addRow(g.querySelector('.s-items'));
      return g;
    }
    function fill(row) {
      var p = bySku(row.querySelector('.s-sku').value.trim()), sel = row.querySelector('.s-label'), info = row.querySelector('.s-info');
      if (!p) { sel.innerHTML = '<option value="">找不到這個貨號</option>'; info.textContent = ''; row.dataset.sku = ''; return; }
      if (row.dataset.sku === p.sku) return; // 同一個貨號不要重建，免得選好的規格被清掉
      row.dataset.sku = p.sku;
      sel.innerHTML = '<option value="">選規格</option>' + p.variants.map(function (v) {
        var s = vStatus(p, v); if (s.mode === 'off') return '';
        return '<option value="' + esc(v.label) + '"' + (s.mode === 'soldout' ? ' disabled' : '') + '>' + esc(v.label) + '（' + (s.mode === 'stock' ? '現貨 ' + s.qty : s.mode === 'soldout' ? '售完' : '預購') + '）</option>';
      }).join('');
      // p.price 會因為這台電腦開過主播連結而變成直播價／推薦價；代客下單固定顯示沒勾「用直播價」時的價格
      var shop = p.shopPrice || p.price;
      info.textContent = p.name + '｜' + (p.shopList ? '優惠價 ' + money(shop) + '（原價 ' + money(p.shopList) + '）' : '原價 ' + money(shop)) + (p.livePrice ? '｜直播價 ' + money(p.livePrice) : '');
    }
    // 包色：同款勾幾個顏色（各 1 件）、填總價，系統自己平均；之前包色的補色不限幾色
    function addPack(g) {
      var d = document.createElement('div'); d.className = 's-pack'; d.style.cssText = 'border:1px solid var(--line,#e5d9d3);border-radius:10px;padding:10px;margin:8px 0';
      d.innerHTML = '<div class="s-ghead"><b>包色</b><button type="button" class="link s-pdel">移除</button></div>' +
        '<input class="p-sku" list="sSkus" placeholder="貨號" maxlength="20" autocapitalize="characters" aria-label="包色的貨號"><small class="p-info"></small><div class="p-vars"></div>' +
        '<input class="p-total" type="number" min="1" inputmode="numeric" placeholder="包色總價（全部加起來）" aria-label="包色總價" style="margin-top:8px"><b class="p-avg" style="display:block;margin:6px 0" aria-live="polite"></b>' +
        '<label class="agree"><input type="checkbox" class="p-refill"> <span>之前包色的補色（可以只有 1、2 色，用當初包色的每件價錢）</span></label>';
      g.querySelector('.s-packs').appendChild(d); return d;
    }
    function fillPack(d) {
      var p = bySku(d.querySelector('.p-sku').value.trim()), info = d.querySelector('.p-info'), box = d.querySelector('.p-vars');
      if (!p) { box.innerHTML = ''; info.textContent = d.querySelector('.p-sku').value.trim() ? '找不到這個貨號' : ''; d.dataset.sku = ''; return; }
      if (d.dataset.sku === p.sku) return;
      d.dataset.sku = p.sku;
      var shop = p.shopPrice || p.price;
      info.textContent = p.name + '｜原價 ' + money(shop) + (p.livePrice ? '｜直播價 ' + money(p.livePrice) : '');
      box.innerHTML = p.variants.map(function (v) {
        var s = vStatus(p, v); if (s.mode === 'off') return '';
        return '<label class="agree"><input type="checkbox" class="p-var" value="' + esc(v.label) + '" data-color="' + esc(v.color || v.label) + '" data-mode="' + s.mode + '"' + (s.mode === 'soldout' ? ' disabled' : '') + '> <span>' + esc(v.label) + '（' + (s.mode === 'stock' ? '現貨 ' + s.qty : s.mode === 'soldout' ? '售完' : '預購') + '）</span></label>';
      }).join('');
    }
    function packOf(d) {
      var vs = [].filter.call(d.querySelectorAll('.p-var'), function (x) { return x.checked; }), colors = {};
      vs.forEach(function (x) { colors[x.dataset.color] = 1; });
      return { sku: d.dataset.sku || '', typed: d.querySelector('.p-sku').value.trim(), vars: vs, colors: Object.keys(colors).length, total: d.querySelector('.p-total').value.trim(), refill: d.querySelector('.p-refill').checked };
    }
    function updPack(d) { var k = packOf(d), n = k.vars.length; d.querySelector('.p-avg').textContent = n ? '共 ' + n + ' 件' + (+k.total > 0 ? '，平均每件 ' + money(Math.round(+k.total / n * 10) / 10) : '') : ''; }
    // 選到現貨規格才出現「這件改成預購」（小魚 12-19 要的：有現貨也能當預購賣）
    function rowMode(row) {
      var p = bySku(row.querySelector('.s-sku').value.trim()), label = row.querySelector('.s-label').value;
      if (!p || !label) return '';
      var v = p.variants.filter(function (x) { return x.label === label; })[0];
      return v ? vStatus(p, v).mode : '';
    }
    function updPre(row) {
      var box = row.querySelector('.s-pre'); if (!box) return;
      var show = rowMode(row) === 'stock';
      box.hidden = !show; if (!show) box.querySelector('input').checked = false;
    }
    // 現貨＋預購都有、而且不是門市自取，才問「一起寄／分開寄」
    function isMixed() {
      var st = false, pre = false;
      [].forEach.call(groups.querySelectorAll('.s-item'), function (row) {
        var p = bySku(row.querySelector('.s-sku').value.trim()), label = row.querySelector('.s-label').value;
        if (!p || !label) return;
        var v = p.variants.filter(function (x) { return x.label === label; })[0]; if (!v) return;
        var m = vStatus(p, v).mode; if (m === 'stock' && row.querySelector('.s-topre') && row.querySelector('.s-topre').checked) m = 'preorder';
        if (m === 'stock') st = true; else if (m === 'preorder') pre = true;
      });
      [].forEach.call(groups.querySelectorAll('.p-var'), function (x) { if (x.checked) { if (x.dataset.mode === 'stock') st = true; else pre = true; } });
      if (tempRows().some(function (r) { return r.name; })) st = true; // 臨時商品在店裡，當現貨
      return st && pre;
    }
    // 臨時商品：沒進貨、沒上架，直接打名稱和售價；不算業績、不扣庫存
    function tempRows() {
      return [].map.call(temps.querySelectorAll('.s-item'), function (d) {
        return { name: d.querySelector('.t-name').value.trim(), price: d.querySelector('.t-price').value.trim(), qty: d.querySelector('.t-qty').value.trim() };
      });
    }
    function addTemp() {
      if (!temps.children.length) temps.innerHTML = '<div class="s-group"><div class="s-ghead"><b>臨時商品</b></div><small class="muted">直接打名稱和售價，不用貨號。會算進這張訂單的金額和出貨，但不算業績、不扣庫存。</small><div class="s-items"></div></div>';
      var d = document.createElement('div'); d.className = 's-item'; d.style.gridTemplateColumns = '1fr 84px 56px 28px';
      d.innerHTML = '<input class="t-name" maxlength="30" placeholder="名稱" aria-label="臨時商品名稱"><input class="t-price" type="number" min="1" max="99999" inputmode="numeric" placeholder="售價" aria-label="每件售價">' +
        '<input class="t-qty" type="number" min="1" max="99" value="1" inputmode="numeric" aria-label="數量"><button type="button" class="link s-del" aria-label="刪除">✕</button>';
      temps.querySelector('.s-items').appendChild(d);
      return d;
    }
    function updShip() {
      var pv = form.elements.pickup.value, show = isMixed() && pv !== 'store' && pv !== 'storepay';
      document.getElementById('sShip').hidden = !show;
      var h = document.getElementById('sShipHint'); if (h) h.hidden = !show;
    }
    function onPack(e) { var d = e.target.closest('.s-pack'); if (!d) return; if (e.target.classList.contains('p-sku')) fillPack(d); updPack(d); }
    groups.addEventListener('change', onPack); groups.addEventListener('input', onPack);
    groups.addEventListener('change', function (e) { var row = e.target.closest('.s-item'); if (e.target.classList.contains('s-sku')) fill(row); if (row && !e.target.classList.contains('s-topre')) updPre(row); updShip(); });
    form.addEventListener('change', function (e) { if (e.target.name === 'pickup') updShip(); });
    groups.addEventListener('input', function (e) { if (e.target.classList.contains('s-sku') && bySku(e.target.value.trim())) { fill(e.target.closest('.s-item')); updPre(e.target.closest('.s-item')); } });
    groups.addEventListener('click', function (e) {
      var t = e.target;
      if (t.classList.contains('s-addrow')) addRow(t.closest('.s-group').querySelector('.s-items'));
      else if (t.classList.contains('s-addpack')) addPack(t.closest('.s-group')).querySelector('.p-sku').focus();
      else if (t.classList.contains('s-pdel')) { t.closest('.s-pack').remove(); reqId = ''; }
      else if (t.classList.contains('s-del')) { var box = t.closest('.s-items'); if (box.children.length > 1) t.closest('.s-item').remove(); }
      else if (t.classList.contains('s-gdel')) t.closest('.s-group').remove();
      updShip();
    });
    document.getElementById('sMerge').addEventListener('click', function () { addGroup().querySelector('.s-ref').focus(); });
    document.getElementById('sAddTemp').addEventListener('click', function () { addTemp().querySelector('.t-name').focus(); });
    temps.addEventListener('input', updShip);
    temps.addEventListener('click', function (e) {
      if (!e.target.classList.contains('s-del')) return;
      e.target.closest('.s-item').remove();
      if (!temps.querySelector('.s-item')) temps.innerHTML = '';
      reqId = ''; updShip();
    });
    addGroup();
    var reqId = '';
    form.addEventListener('input', function () { reqId = ''; });
    // 購物金：填好客人手機就查餘額，有的話可以填要扣多少（商品和運費都能抵）
    var credPhone = '';
    function checkCredit() {
      var ph = form.elements.phone.value.replace(/[\s-]/g, ''), box = document.getElementById('sCredit');
      if (ph === credPhone) return; credPhone = ph; box.innerHTML = '';
      if (!/^09\d{8}$/.test(ph)) return;
      box.innerHTML = '<small class="muted">查購物金中…</small>';
      memberApi({ action: 'staff_credit', staffName: a.who, pass: a.pass, phone: ph }).then(function (res) {
        if (credPhone !== ph) return;
        var c = res.ok && res.credit;
        var lk = c ? (c.parts || []).filter(function (x) { return x.min > 0; }) : [];
        box.innerHTML = c && c.balance > 0 ? '<div class="merge-note">這位客人有購物金 <b>' + money(c.balance) + '</b>' + (c.name ? '（登記名字：' + esc(c.name) + '）' : '') +
          (c.expire ? '，其中 ' + money(c.expireAmount) + ' 在 ' + esc(c.expire) + ' 到期' : '') +
          (lk.length ? '。其中 ' + lk.map(function (x) { return money(x.bal) + ' 要商品合計滿 ' + money(x.min); }).join('、') + ' 才能用' : '') + '。</div>' +
          '<label>這張要扣多少購物金（不扣就空白；最多抵到應付 0 元，運費也能抵）<input name="creditAmount" type="number" min="1" max="' + c.balance + '" inputmode="numeric" placeholder="例如 300"></label>' : res.ok ? '<small class="muted">這支手機沒有購物金</small>' : '';
      }).catch(function () { if (credPhone === ph) box.innerHTML = ''; credPhone = ''; });
    }
    form.elements.phone.addEventListener('input', checkCredit);
    form.elements.phone.addEventListener('change', checkCredit);
    // 選「要併單」就用手機找這期的訂單；找到就帶入原訂單的門市和姓名
    form._onMerge = function (m) { var f = form.elements; [['name', m.name], ['storeName', m.storeName], ['storeId', m.storeId]].forEach(function (k) { if (k[1] && !f[k[0]].value.trim()) f[k[0]].value = k[1]; }); };
    bindMergeCheck(form, function () { return { staff: true, staffName: a.who, pass: a.pass, phone: form.elements.phone.value.replace(/[\s-]/g, '') }; }, function () { return null; });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = form.elements, items = [], packs = {}, bad = '', refs = [];
      [].forEach.call(groups.children, function (g, gi) {
        var refSel = g.querySelector('.s-ref').value, live = g.querySelector('.s-live').checked, count = 0;
        [].forEach.call(g.querySelectorAll('.s-item'), function (row) {
          var sku = row.querySelector('.s-sku').value.trim(), label = row.querySelector('.s-label').value, qty = +row.querySelector('.s-qty').value;
          var clr = row.querySelector('.s-clear').checked, pr = row.querySelector('.s-price') ? row.querySelector('.s-price').value.trim() : '';
          if (!sku) return;
          var p = bySku(sku);
          if (!p) bad = bad || '找不到貨號 ' + sku;
          else if (!label) bad = bad || '#' + p.sku + ' 還沒選規格';
          else if (clr && pr === '') bad = bad || '#' + p.sku + ' 勾了出清，請在「改價」填出清的價錢（每件）';
          else if (pr !== '' && !(/^\d+$/.test(pr) && +pr > 0)) bad = bad || '#' + p.sku + ' 的改價請填數字（每件的價錢）';
          else { var it = { sku: p.sku, label: label, qty: qty, ref: refSel === '-' ? '' : refSel, live: live }; if (pr !== '') it.price = +pr; if (clr) it.clear = true; var tp = row.querySelector('.s-topre'); if (tp && tp.checked && !tp.closest('.s-pre').hidden) it.pre = true; items.push(it); count++; }
        });
        [].forEach.call(g.querySelectorAll('.s-pack'), function (d, pi) {
          var k = packOf(d), id = 'p' + gi + '_' + pi;
          if (!k.typed && !k.total) return;
          if (!k.sku) bad = bad || '包色找不到貨號 ' + k.typed;
          else if (!k.vars.length) bad = bad || '#' + k.sku + ' 包色還沒勾顏色';
          else if (!/^\d+$/.test(k.total) || !(+k.total > 0)) bad = bad || '#' + k.sku + ' 請填包色總價';
          else {
            k.vars.forEach(function (x) { items.push({ sku: k.sku, label: x.value, qty: 1, ref: refSel === '-' ? '' : refSel, live: live, pack: id }); count++; });
            packs[id] = { total: +k.total, refill: k.refill };
          }
        });
        if (count && !refSel) bad = bad || '第 ' + (gi + 1) + ' 區還沒選是哪位主播的客人';
        if (count && refSel && refSel !== '-' && refs.indexOf(refSel) < 0) refs.push(refSel);
      });
      tempRows().forEach(function (t) {
        if (!t.name && !t.price) return;
        if (!t.name) bad = bad || '臨時商品還沒填名稱';
        else if (!/^\d+$/.test(t.price) || !(+t.price > 0)) bad = bad || '臨時商品「' + t.name + '」請填售價';
        else if (!/^\d+$/.test(t.qty) || !(+t.qty > 0 && +t.qty <= 99)) bad = bad || '臨時商品「' + t.name + '」的數量要在 1～99 之間';
        else items.push({ temp: true, name: t.name, price: +t.price, qty: +t.qty });
      });
      var c = { name: f.name.value.trim(), phone: f.phone.value.replace(/[\s-]/g, ''), storeName: f.storeName.value.trim(), storeId: f.storeId.value.trim(), email: f.email.value.trim(), note: f.note.value.trim() };
      if (!bad && !items.length) bad = '請至少填一件商品';
      if (!bad && !c.name) bad = '請填收件人姓名';
      if (!bad && !/^09\d{8}$/.test(c.phone)) bad = '手機請填 09 開頭 10 碼';
      var payAtStore = f.pickup.value === 'storepay', pickup = f.pickup.value === 'store' || payAtStore;
      if (!bad && !pickup && !c.storeName) bad = '請填 7-11 門市名稱（門市自取可以空白）';
      if (!bad && !pickup && !/^\d{6}$/.test(c.storeId)) bad = '7-11 門市店號是 6 位數字';
      if (!bad && !pickup && document.getElementById('mergeBox') && !f.merge.value) bad = '請選客人要不要併單';
      if (bad) { err.textContent = bad; return; }
      if (!reqId) reqId = 'S' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      var btn = document.getElementById('sBtn'); btn.disabled = true; btn.textContent = '送出中…'; err.textContent = '';
      memberApi({ action: 'staff_order', staffName: a.who, pass: a.pass, requestId: reqId, customer: c, items: items, packs: packs, ref: refs.join('、'), perItem: true, pickup: pickup ? 'store' : '', payAtStore: payAtStore, merge: !pickup && f.merge ? f.merge.value : '', coupon: f.coupon.value.trim().toUpperCase(), shipTogether: pickup || document.getElementById('sShip').hidden ? 'together' : f.ship.value, useCredit: !!(f.creditAmount && f.creditAmount.value.trim()), creditAmount: f.creditAmount ? f.creditAmount.value.trim() : '' })
        .then(function (res) {
          btn.disabled = false; btn.textContent = '成立訂單';
          if (!res.ok) { err.textContent = res.error; if (/密碼/.test(res.error || '')) localStorage.removeItem(STAFF_KEY); return; }
          var r = res.staff;
          document.getElementById('sOutBox').innerHTML = '<div class="pay-ok"><div class="done-mark" aria-hidden="true">✓</div><h3>' + (r.order.addon ? '已加進訂單 ' + esc(r.order.addon.root) + (r.order.addon.direct ? '' : '<br><small>補款編號 ' + esc(r.order.id) + '</small>') : '訂單 ' + esc(r.order.id) + ' 已成立') + '</h3>' +
            '<p>' + (r.order.payAtStore ? '<b>到店付款</b>：客人來店時收 ' : r.order.addon ? (r.order.addon.direct ? '兩次合起來應付 ' : '這次補差額 ') : '應付 ') + '<b>' + money(Math.max(0, r.order.grand)) + '</b>' + '（運費 ' + shipText(r.order.shipping, r.order.merged) + (r.order.credit ? '，購物金折抵 ' + money(r.order.credit) : '') + '）' + (r.order.merged && !r.order.addon ? '，已和 ' + esc(r.order.merged.with.join('、')) + ' 併單' : '') + (r.mailed ? '，付款資訊也寄到客人 Email 了' : '') + '。把下面這段貼給客人：</p>' +
            '<pre class="order-msg" id="sText">' + esc(r.text) + '</pre><button type="button" class="btn primary block" id="sCopy">複製，貼到 LINE</button>' +
            '<button type="button" class="btn ghost block" id="sNext" style="margin-top:8px">下一位客人</button></div>';
          form.hidden = true;
          document.getElementById('sCopy').addEventListener('click', function () { copyText(r.text, '已複製，貼到客人的 LINE 對話'); });
          document.getElementById('sNext').addEventListener('click', function () { route(); window.scrollTo(0, 0); });
          loadInventory();
        }).catch(function () { btn.disabled = false; btn.textContent = '成立訂單'; err.textContent = '網路不穩，請再按一次（不會重複下單）'; });
    });
  }

  // ---------- 會員（Email 驗證碼登入，不設密碼） ----------
  var MEMBER = null;
  try { MEMBER = JSON.parse(localStorage.getItem('tingmi_member') || 'null'); if (MEMBER && !(MEMBER.exp > Date.now())) MEMBER = null; } catch (e) { }
  function setMember(m) {
    if (m) { m.exp = MEMBER && MEMBER.token === m.token ? MEMBER.exp : Date.now() + 29 * 864e5; delete m.orders; }
    if (m && /^9\d{8}$/.test(m.phone || '')) m.phone = '0' + m.phone; // 試算表可能吃掉開頭 0
    MEMBER = m;
    try { if (m) localStorage.setItem('tingmi_member', JSON.stringify(m)); else localStorage.removeItem('tingmi_member'); } catch (e) { }
  }
  function memberApi(body) {
    return fetch(SHEET_API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json(); });
  }
  // 生日：接受 0804、804、8/4、08-04、8.4，統一成 08/04；格式不對回傳 null
  function normBday(s) {
    s = String(s || '').trim().replace(/[-.／\s]/g, '/'); if (!s) return '';
    var m = /^\d{3,4}$/.test(s) ? [0, s.slice(0, s.length - 2), s.slice(-2)] : s.match(/^(\d{1,2})\/(\d{1,2})$/);
    if (!m || +m[1] < 1 || +m[1] > 12 || +m[2] < 1 || +m[2] > 31) return null;
    return ('0' + +m[1]).slice(-2) + '/' + ('0' + +m[2]).slice(-2);
  }
  function profileFields(p) {
    p = p || {};
    return '<label>姓名<input name="name" autocomplete="name" maxlength="30" value="' + esc(p.name || '') + '" placeholder="取貨時要核對"></label>' +
      '<label>手機<input name="phone" type="tel" inputmode="numeric" autocomplete="tel" maxlength="12" value="' + esc(p.phone || '') + '" placeholder="09xxxxxxxx"></label>' +
      '<div class="two"><label>常用 7-11 門市（選填）<input name="storeName" maxlength="40" value="' + esc(p.storeName || '') + '" placeholder="例如：一中門市"></label>' +
      '<label>門市店號（選填）<input name="storeId" inputmode="numeric" maxlength="6" value="' + esc(p.storeId || '') + '" placeholder="6 位數字"></label></div>' +
      (p.birthday ? '<label>生日<input name="birthday" value="' + esc(p.birthday) + '" readonly class="locked"><small class="sub-note">生日填寫後無法自行修改，需要更正請私訊官方 LINE @tingmi20</small></label>'
        : '<label>生日（選填）<input name="birthday" inputmode="numeric" maxlength="5" value="" placeholder="直接打 4 個數字，例如 0325 是 3 月 25 日"><small class="sub-note">生日填寫後無法自行修改，請確認正確</small></label>') +
      '<label class="agree"><input type="checkbox" name="subscribe"' + (p.subscribe ? ' checked' : '') + '> <span>訂閱 TingMi 新品與優惠訊息 <a class="see" href="#/info/member" target="_blank">查看說明</a><small class="sub-note">新品上架、會員優惠會寄到您的 Email，不想收隨時可以在會員頁取消勾選。</small></span></label>';
  }
  var ST_ZH = { '待付款': '待付款', '待核帳': '待核帳', '已付款': '已付款', '已出貨': '已出貨', '已取消': '已取消' };
  function viewMember() {
    if (!SHEET_API) return '<section class="section"><h1>會員</h1><p class="cart-note">' + offlineMsg() + '</p></section>';
    if (!MEMBER) {
      return '<section class="section member"><h1>會員登入／註冊</h1>' +
        (SETTINGS.welcomeOff ? '<div class="m-gift">🎁 加入會員送 <b>NT$' + SETTINGS.welcomeOff + '</b> 優惠碼' + (SETTINGS.welcomeMin ? '（滿 NT$' + SETTINGS.welcomeMin + ' 可用）' : '') + (SETTINGS.bdayOff ? '，生日當月再送 <b>NT$' + SETTINGS.bdayOff + '</b> 生日禮' : '') + '</div>' : '') +
        '<p class="cart-note">輸入 Email，我們會寄 6 位數驗證碼給您，不用記密碼。第一次登入會順便完成註冊。</p>' +
        '<form class="checkout" id="mLogin" novalidate>' +
        '<label>Email<input name="email" type="email" inputmode="email" autocomplete="email" maxlength="80" placeholder="you@gmail.com"></label>' +
        '<button type="button" class="btn primary block" id="mSend">寄驗證碼</button>' +
        '<div id="mStep2" hidden>' +
        '<label>驗證碼<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="信裡的 6 位數字"></label>' +
        '<p class="cart-note" id="mHint"></p>' +
        '<div id="mNew" hidden><h3>第一次登入，請填會員資料</h3>' + profileFields() +
        '<label class="agree"><input type="checkbox" name="agree"> <span>我同意 <a class="see" href="#/info/member" target="_blank">會員服務條款</a> 與 <a class="see" href="#/info/privacy" target="_blank">隱私政策</a></span></label></div>' +
        '<button type="submit" class="btn primary block" id="mLoginBtn">登入</button></div>' +
        '<p class="form-err" id="mErr" role="alert"></p></form></section>';
    }
    return '<section class="section member"><div class="section-head"><h1>' + esc(MEMBER.name || '會員') + ' 您好</h1><button type="button" class="link" id="mOut">登出</button></div>' +
      '<p class="cart-note">' + esc(MEMBER.email) + '</p>' +
      '<a class="perk-entry" href="#/member/perks" id="mPerks"><span class="pe-ic" aria-hidden="true">🎁</span><span class="pe-txt"><b>我的優惠</b><small id="mPerkSum">購物金、優惠碼、進行中的活動</small></span><span class="pe-arr" aria-hidden="true">›</span></a>' +
      '<h2>我的訂單</h2><div id="mOrders"><p class="cart-note">載入中…</p></div>' +
      '<h2>會員資料</h2><form class="checkout" id="mProfile" novalidate>' + profileFields(MEMBER) +
      '<button type="submit" class="btn ghost block">儲存</button><p class="form-err" id="mErr" role="alert"></p></form>' +
      '<p class="cart-note">結帳時會自動帶入這些資料。</p></section>';
  }
  function bindMember() {
    [].forEach.call(document.querySelectorAll('input[name=birthday]'), function (el) { el.addEventListener('blur', function () { var v = normBday(el.value); if (v) el.value = v; }); });
    var err = document.getElementById('mErr');
    function show(m) { if (err) err.textContent = m || ''; }
    var lf = document.getElementById('mLogin');
    if (lf) {
      var f = lf.elements, exists = false;
      document.getElementById('mSend').addEventListener('click', function () {
        var email = f.email.value.trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return show('請填寫正確的 Email');
        var btn = this; btn.disabled = true; btn.textContent = '寄送中…'; show('');
        memberApi({ action: 'member_code', email: email }).then(function (res) {
          btn.disabled = false; btn.textContent = '重寄驗證碼';
          if (!res.ok) return show(res.error);
          exists = res.member.exists;
          document.getElementById('mStep2').hidden = false;
          document.getElementById('mNew').hidden = exists;
          document.getElementById('mHint').textContent = '驗證碼已寄到 ' + email + '，10 分鐘內有效。沒收到請看一下垃圾郵件匣。';
          f.code.focus();
        }).catch(function () { btn.disabled = false; btn.textContent = '寄驗證碼'; show('網路不穩，請再按一次'); });
      });
      lf.addEventListener('submit', function (e) {
        e.preventDefault();
        var code = f.code.value.trim(), body = { action: 'member_login', email: f.email.value.trim().toLowerCase(), code: code };
        if (!/^\d{6}$/.test(code)) return show('請填 6 位數驗證碼');
        if (!exists) {
          if (!f.name.value.trim()) return show('請填寫姓名');
          if (!/^09\d{8}$/.test(f.phone.value.replace(/[\s-]/g, ''))) return show('手機號碼請填 09 開頭共 10 碼');
          if (!f.agree.checked) return show('請先勾選同意服務條款與隱私政策');
          body.profile = { name: f.name.value.trim(), phone: f.phone.value.replace(/[\s-]/g, ''), storeName: f.storeName.value.trim(), storeId: f.storeId.value.trim(), birthday: normBday(f.birthday.value), subscribe: f.subscribe.checked, agree: true };
          if (body.profile.birthday === null) return show('生日請打 4 個數字，例如 0325 是 3 月 25 日');
        }
        var btn = document.getElementById('mLoginBtn'); btn.disabled = true; btn.textContent = '登入中…'; show('');
        memberApi(body).then(function (res) {
          btn.disabled = false; btn.textContent = '登入';
          if (!res.ok) return show(res.error);
          setMember(res.member); var back = sessionStorage.getItem('tingmi_back'); sessionStorage.removeItem('tingmi_back'); if (back) location.hash = back; else route();
        }).catch(function () { btn.disabled = false; btn.textContent = '登入'; show('網路不穩，請再按一次'); });
      });
      return;
    }
    document.getElementById('mOut').addEventListener('click', function () { setMember(null); route(); });
    var pf = document.getElementById('mProfile');
    pf.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = pf.elements, p = { name: f.name.value.trim(), phone: f.phone.value.replace(/[\s-]/g, ''), storeName: f.storeName.value.trim(), storeId: f.storeId.value.trim(), birthday: normBday(f.birthday.value), subscribe: f.subscribe.checked };
      if (!p.name) return show('請填寫姓名');
      if (!/^09\d{8}$/.test(p.phone)) return show('手機號碼請填 09 開頭共 10 碼');
      if (p.storeId && !/^\d{6}$/.test(p.storeId)) return show('7-11 門市店號是 6 位數字');
      if (p.birthday === null) return show('生日請打 4 個數字，例如 0325 是 3 月 25 日');
      show(''); var sBtn = pf.querySelector('button[type=submit]'); sBtn.disabled = true; sBtn.textContent = '儲存中…';
      memberApi({ action: 'member_save', token: MEMBER.token, profile: p }).then(function (res) {
        sBtn.disabled = false;
        if (!res.ok) { sBtn.textContent = '儲存'; return show(res.error); }
        res.member.token = MEMBER.token; setMember(res.member); sBtn.textContent = '✓ 已儲存';
        toast('會員資料已儲存'); setTimeout(function () { sBtn.textContent = '儲存'; }, 2500);
      }).catch(function () { sBtn.disabled = false; sBtn.textContent = '儲存'; show('網路不穩，請再按一次'); });
    });
    memberApi({ action: 'member_me', token: MEMBER.token }).then(function (res) {
      var box = document.getElementById('mOrders'); if (!box) return;
      if (!res.ok) { if (/過期/.test(res.error || '')) { setMember(null); route(); } else box.innerHTML = '<p class="cart-note">' + esc(res.error || '') + '</p>'; return; }
      ME_CACHE = { token: MEMBER.token, at: Date.now(), member: res.member };
      var ps = document.getElementById('mPerkSum'); if (ps) ps.textContent = perkSummary(res.member);
      var os = res.member.orders || [];
      box.innerHTML = os.length ? '<ul class="m-orders">' + os.map(function (o) {
        return '<li><div class="mo-head"><b>' + esc(o.id) + '</b><span class="st-chip">' + esc(ST_ZH[o.status] || o.status) + '</span></div>' +
          '<small>' + esc(o.date) + '｜應付 ' + money(o.total) + '</small>' + mergeLine(o) + addonOf(o.id) + addonHtml(o) + progressHtml(o) + '<small>' + o.items.map(esc).join('<br>') + '</small>' + '</li>';
      }).join('') + '</ul>' : '<p class="cart-note">還沒有訂單。用這個 Email 下單後，訂單會出現在這裡。</p>';
      bindTrackCopy(box);
    }).catch(function () { var box = document.getElementById('mOrders'); if (box) box.innerHTML = '<p class="cart-note">網路不穩，請重新整理</p>'; });
  }
  // ---------- 我的優惠（#/member/perks）----------
  var ME_CACHE = null;
  function perkCoupons(m) { return (m.coupons || []).filter(function (c) { return c.status === '可使用'; }); }
  function perkSummary(m) {
    var bal = m.credit && m.credit.balance > 0 ? m.credit.balance : 0, n = perkCoupons(m).length, a = [];
    if (bal) a.push('購物金 ' + money(bal));
    if (n) a.push(n + ' 張優惠碼可以用');
    return a.length ? a.join('・') : '看看現在有什麼優惠活動';
  }
  function cartGoods() { try { return cartLines().reduce(function (n, l) { return n + (l.ok ? l.subtotal : 0); }, 0); } catch (e) { return 0; } }
  function viewPerks() {
    return '<section class="section member"><a class="perk-back" href="#/member">‹ 回會員頁</a>' +
      '<div class="section-head"><h1>我的優惠</h1></div><div id="perkBox"><p class="cart-note">載入中…</p></div></section>';
  }
  function perksHtml(m) {
    var c = m.credit, h = '<h2>💰 購物金</h2>';
    if (c && c.balance > 0) {
      var parts = (c.parts || []).slice();
      if (parts.length && !parts.some(function (x) { return x.exp; }) && c.expire) parts[0].exp = c.expire; // 舊版後台沒給每筆到期日
      var soon = Date.now() + 30 * 864e5;
      h += '<div class="credit-card"><div class="cc-lab">目前可用餘額</div><div class="cc-big"><small>NT$</small>' + Number(c.balance).toLocaleString('en-US') + '</div>' +
        parts.map(function (x) {
          var t = x.exp ? new Date(String(x.exp).replace(/-/g, '/')).getTime() : 0;
          return '<div class="cc-row"><div>' + money(x.bal) + '<span>' + (x.min > 0 ? '滿 ' + money(x.min) + ' 可用' : '無門檻，結帳直接折') + '</span></div>' +
            '<div class="cc-exp">' + (x.exp ? esc(x.exp) + ' 到期' + (t && t < soon ? '<span class="st-chip chip-w">快到期</span>' : '') : '永久有效') + '</div></div>';
        }).join('') +
        '<p class="perk-tip">結帳時勾選「使用購物金」就能折抵，運費也能抵。會先扣快到期的。</p></div>';
    } else h += '<p class="perk-empty">目前沒有購物金。直播抽獎、活動送的購物金會出現在這裡。</p>';
    var cs = m.coupons || [];
    h += '<h2>🎟 我的優惠碼</h2>';
    h += cs.length ? cs.map(function (k) {
      var ok = k.status === '可使用';
      return '<div class="ticket' + (ok ? '' : ' off') + '"><div class="tk-amt"><b>' + Number(k.off).toLocaleString('en-US') + '</b><small>' + (k.min ? '滿 ' + Number(k.min).toLocaleString('en-US') + ' 可用' : '無門檻') + '</small></div>' +
        '<div class="tk-info"><div class="tk-t">' + esc(k.label) + '<span class="st-chip ' + (ok ? 'chip-g' : 'chip-x') + '">' + esc(k.status) + '</span></div>' +
        (k.until ? '<small>' + esc(k.until) + ' 前有效</small>' : '') +
        (ok ? '<div class="tk-code"><code>' + esc(k.code) + '</code><button type="button" data-copy="' + esc(k.code) + '">複製</button></div>' : '') + '</div></div>';
    }).join('') + '<p class="perk-tip">結帳時在「優惠碼」欄位貼上就能用。</p>'
      : '<p class="perk-empty">目前沒有優惠碼。' + (SETTINGS.bdayOff ? '生日月會自動送生日禮，記得在會員資料填生日。' : '') + '</p>';
    var goods = cartGoods(), pr = [];
    if (SETTINGS.shipFee > 0 && SETTINGS.shipFree > 0) {
      var pct = Math.min(100, Math.round(goods / SETTINGS.shipFree * 100));
      pr.push('<div class="promo-card"><div class="pc-t">滿 ' + money(SETTINGS.shipFree) + ' 免運<small>長期</small></div>' +
        '<div class="pc-bar"><i style="width:' + pct + '%"></i></div>' +
        '<div class="pc-need">' + (goods >= SETTINGS.shipFree ? '購物車已經滿額，這張免運 🎉' : goods > 0 ? '購物車 ' + money(goods) + '，再買 ' + money(SETTINGS.shipFree - goods) + ' 就免運' : '未滿收運費 ' + money(SETTINGS.shipFee)) + '</div></div>');
    }
    PROMOS.forEach(function (p) {
      pr.push('<div class="promo-card"><div class="pc-t">' + esc(p.name) + (p.to ? '<small>到 ' + esc(p.to) + '</small>' : '') + '</div><small>' + esc(promoText(p)) + '，結帳自動折抵，不用輸入優惠碼</small></div>');
    });
    if (pr.length) h += '<h2>🔥 進行中的活動</h2>' + pr.join('');
    return h + '<a class="btn primary block" href="' + SHOP + '" style="margin-top:14px">去逛逛</a>';
  }
  function bindPerks() {
    var box = document.getElementById('perkBox'); if (!box) return;
    box.addEventListener('click', function (e) { var b = e.target.closest('[data-copy]'); if (b) copyText(b.dataset.copy, '已複製 ' + b.dataset.copy); });
    if (ME_CACHE && ME_CACHE.token === MEMBER.token && Date.now() - ME_CACHE.at < 60000) { box.innerHTML = perksHtml(ME_CACHE.member); return; }
    memberApi({ action: 'member_me', token: MEMBER.token }).then(function (res) {
      var b = document.getElementById('perkBox'); if (!b) return;
      if (!res.ok) { if (/過期/.test(res.error || '')) { setMember(null); location.hash = '#/member'; sessionStorage.setItem('tingmi_back', '#/member/perks'); } else b.innerHTML = '<p class="cart-note">' + esc(res.error || '') + '</p>'; return; }
      ME_CACHE = { token: MEMBER.token, at: Date.now(), member: res.member };
      b.innerHTML = perksHtml(res.member);
    }).catch(function () { var b = document.getElementById('perkBox'); if (b) b.innerHTML = '<p class="cart-note">網路不穩，請重新整理</p>'; });
  }
  function viewPay(params) {
    var o = null; try { o = JSON.parse(sessionStorage.getItem('tingmi_last_order') || 'null'); } catch (e) { }
    var id = params.id || (o && o.id) || '', phone = (o && o.id === id && o.phone) || '';
    var amount = o && o.id === id ? (o.grand != null ? o.grand : o.total) : (/^\d{1,7}$/.test(params.amt || '') ? +params.amt : '');
    return '<div class="section"><div class="section-head"><h2>付款回報<span class="en">Payment</span></h2></div></div>' +
      '<div class="done" style="padding-top:0">' + payInfo(amount) + payForm(id, phone, amount) + '</div>';
  }

  // ---------- LINE 視窗 ----------
  var modal = document.getElementById('goModal');
  var lineText = '';
  function openLine(text) {
    lineText = text;
    document.getElementById('goMsg').textContent = text;
    document.getElementById('goLink').href = lineMessageUrl(text);
    modal.hidden = false;
    document.getElementById('goLink').focus();
  }
  function closeGo() { modal.hidden = true; }
  document.getElementById('goClose').addEventListener('click', closeGo);
  modal.addEventListener('click', function (e) { if (e.target === modal) closeGo(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !modal.hidden) closeGo(); });
  document.getElementById('goLink').addEventListener('click', function () { setTimeout(closeGo, 300); });
  document.getElementById('goCopy').addEventListener('click', function () { copyText(lineText); });

  // ---------- 路由 ----------
  // ---------- 購物流程與購物資訊 ----------
  // 顧客看到的訂單狀態（和試算表「訂單」分頁的狀態一致）
  function flowBox() {
    return '<div class="flow"><h3>下單流程</h3><ol>' +
      '<li><b>送出訂單</b>系統依目前庫存保留商品，並計算應付金額（含運費）。</li>' +
      '<li><b>待付款</b>訂單完成頁會顯示付款帳號；請在' + esc(SETTINGS.payDeadlineText) + '付款。逾期未付款，訂單不成立。</li>' +
      '<li><b>待核帳</b>付款後按「我已付款」回報，店家核對入帳中。</li>' +
      '<li><b>已付款</b>店家確認入帳後安排出貨：現貨一週內出貨，預購約 7～30 天。</li>' +
      '</ol><p class="hint">應付金額以送出訂單後頁面顯示、也就是後台計算的金額為準。</p></div>';
  }
  var INFO = {
    faq: { t: '常見問題', h: function () {
      var qa = [
        ['我的衣服到哪了？', '到<a href="#/track"><u>查訂單</u></a>輸入訂單編號和下單手機，就能看到「已下單 → 已付款 → 已出貨」進度；寄出後會顯示 7-11 寄件編號，點一下就能查貨況。會員也可以在<a href="#/member"><u>會員頁</u></a>看。包裹到店時 7-11 會傳簡訊通知您。'],
        ['什麼時候會到？', '現貨確認付款後一週內寄出。預購商品的預計到貨時間寫在每件商品頁（「預購」那一欄），從付款後開始計算，到貨後就寄出。'],
        ['我該穿哪個尺寸？', '商品頁「尺寸表與模特兒試穿」有每個尺寸的公分數，也有模特兒的身高體重和試穿尺寸（' + esc(String(SETTINGS.models || '').replace(/[｜|]/g, '、')) + '）。還是不確定，私訊官方 LINE 告訴我們身高體重，幫您挑。'],
        ['怎麼付款？', '下單後頁面會顯示帳號：網銀／ATM 轉帳、無卡匯款、LINE Pay。請在' + esc(SETTINGS.payDeadlineText) + '付款，付款後按「我已付款」回報。找不到付款頁？到<a href="#/pay"><u>付款回報</u></a>。'],
        ['付款後多久會確認？', '店家在營業時間（14:00～22:00）核對入帳，確認後訂單會變成「已付款」。'],
        ['忘記付款會怎樣？', '下單 12 小時後還沒付款會寄 Email 提醒；超過付款期限，系統會自動取消訂單。'],
        ['直播價怎麼買？', '從主播的直播連結進來、直播時段內，直播商品會顯示直播價。直播價要先<a href="#/member"><u>登入會員</u></a>才能結帳；同一個顏色、尺寸每人限購 ' + liveLimit() + ' 件，包色（不同顏色）不受影響。直播價訂單請在 ' + esc(String(SETTINGS.liveDue || '隔日12:00').replace(/(\D)(\d)/, '$1 $2')) + ' 前付款，可以看完整場再一起付。'],
        ['可以到門市自取嗎？', '可以，結帳時選「門市自取（免運）」：' + PICKUP_ADDR + '。一樣要先線上付款才幫您保留，保留 ' + (SETTINGS.pickupDays || 7) + ' 天，到店報訂單編號或手機取貨。想到店才付款，歡迎直接來店裡買（現場有貨就能帶走）。臨時不能來，可以在<a href="#/track"><u>查訂單</u></a>改成 7-11 寄送，未滿 ' + money(SETTINGS.shipFree) + ' 要補運費。'],
        ['運費多少？可以貨到付款嗎？', '7-11 店到店，' + shipRule() + '。' + (SETTINGS.cod ? '也可以 7-11 取貨付款。' : '目前不提供貨到付款，需先付款。')],
        ['分幾天下單可以併單嗎？運費怎麼算？', mergeText() ? mergeText() + '結帳時選「要併單」的訂單（同一支手機），會加進同一張訂單，等這期結束後一起寄出。原訂單還沒付款就合起來付一次；已經付過就只補加買的差額，逾期沒補只會取消加買的那幾件，原本的照常寄出。運費合併計算：同一期合計滿 ' + money(SETTINGS.shipFree) + ' 免運，付過的運費會直接扣回；合計沒滿也只收一次運費。結帳時請登入會員，或填原訂單編號，系統才能確認是您本人的訂單。選「不併單」就是付款後直接出貨、運費各算。' : '目前每張訂單分開寄、分開算運費。'],
        ['現貨和預購一起買怎麼寄？', '結帳時可以選：一起寄（等預購到貨，同一箱寄出，不加運費），或分開寄（現貨先寄，預購到貨再寄第二箱，加收運費 ' + money(SETTINGS.splitFee) + '，滿額免運也會加收）。'],
        ['現貨賣完了還能買嗎？', '有些款現貨賣完會自動改成預購，頁面會顯示「預購」和預計到貨時間，一樣可以下單。顯示「售完」的款可以按「補貨時通知我」。'],
        ['預購可以取消嗎？', '預購付款後會馬上向廠商叫貨，<b>付款後無法取消</b>。收到商品後一樣有 7 天鑑賞期。'],
        ['可以換尺寸或顏色嗎？', '收到商品 7 天內可以換一次（要有庫存），寄回和寄出運費由客人負擔。商品需吊牌完整、未穿洗、無異味。詳見<a href="#/info/returns"><u>退換貨說明</u></a>。'],
        ['可以退貨嗎？多久退款？', '收到 7 天內可以退貨，寄回運費由客人負擔。收到退貨確認無誤後，7 個工作天內退款。瑕疵或寄錯由店家負擔運費。'],
        ['想改門市、合併訂單或加購？', '出貨前私訊官方 LINE @tingmi20，告訴我們訂單編號。'],
        ['忘記訂單編號？', '下單完成頁、付款資訊和 Email 裡都有；會員登入後在會員頁也看得到。']
      ];
      return '<p>大部分問題這裡都有答案，找不到再私訊官方 LINE @tingmi20。</p>' + qa.map(function (x) {
        return '<details class="faq"><summary>' + x[0] + '</summary><p>' + x[1] + '</p></details>';
      }).join('');
    } },
    shopping: { t: '購物須知', h: function () {
      return '<h2>如何下單</h2><p>在官網把商品加入購物車，填寫收件資料（7-11 門市）後送出。也可以私訊官方 LINE @tingmi20 下單。</p>' +
        flowBox() +
        '<h2>付款方式</h2><ul><li>網銀／ATM 轉帳（台灣銀行）</li><li>無卡匯款（中國信託、台新銀行，擇一）</li><li>LINE Pay</li></ul>' +
        '<p>帳號會在訂單送出後的頁面顯示。付款後請到<a href="#/pay"><u>付款回報</u></a>填寫訂單編號與下單手機。</p>' +
        (SETTINGS.cod ? '<p>目前也提供 7-11 取貨付款。</p>' : '<p>目前不提供貨到付款。</p>') +
        '<h2>商品顏色</h2><p>商品照片可能因螢幕設定與實品有些微色差，以實品為準。首頁「穿搭示範」為固定模特的示意照。</p>';
    } },
    shipping: { t: '配送與運費', h: function () {
      return '<h2>配送方式</h2><p>7-11 店到店，請在結帳時填寫門市名稱與 6 位數店號。</p>' +
        '<h2>運費</h2><p>' + shipRule() + '（以折扣後的商品合計計算）。</p>' +
        (mergeText() ? '<h2>併單</h2><p>' + mergeText() + '結帳時選「要併單」，這次買的會加進您同一期的原訂單，等這期結束一起寄，運費合併計算；原訂單付過款的只要補差額，逾期沒補只取消加買的商品。結帳時請登入會員或填原訂單編號。選「不併單」就付款後直接出貨、運費各算。</p>' : '') +
        '<h2>出貨時間</h2><ul><li>現貨：確認入帳後一週內出貨。</li><li>預購：約 7～30 天，依廠商到貨時間。</li>' +
        '<li>現貨和預購一起買，可以選「一起寄」（等預購到貨，不加運費）或「分開寄」（現貨先寄，加收運費 ' + money(SETTINGS.splitFee) + '）。</li></ul>' +
        '<h2>取貨</h2><p>到店後請在 7 天內取貨，取貨需核對姓名。</p>';
    } },
    preorder: { t: '預購說明', h: function () {
      return '<p>標示「預購」的商品需向廠商叫貨，付款後依商品頁寫的「預計到貨」時間出貨（一般約 7～30 天），實際時間依廠商出貨狀況。若遇缺貨或延遲，我們會私訊通知您；若廠商確定缺貨無法出貨，將全額退款。</p>' +
        '<h2>付款後取消</h2><p>預購商品付款後即向廠商叫貨，<b>付款後無法取消訂單</b>。收到商品後一樣享有 7 天猶豫期，可依<a href="#/info/returns"><u>退換貨說明</u></a>辦理。</p>' +
        '<h2>逾期未付款</h2><p>下單 12 小時後還沒付款，會寄 Email 提醒一次；超過付款期限仍未付款，系統會自動取消訂單。</p>';
    } },
    returns: { t: '退換貨說明', h: function () {
      return '<p>依《消費者保護法》，網路購物享有收到商品後 7 天的猶豫期（非試用期）。</p>' +
        '<h2>申請方式</h2><p>收到商品 7 天內，私訊官方 LINE @tingmi20，提供訂單編號與想換貨或退貨的商品，我們會回覆寄回方式。</p>' +
        '<h2>商品條件</h2><p>退回的商品需<b>吊牌完整、未穿洗、無異味</b>，並連同原包裝寄回。</p>' +
        '<h2>換貨</h2><p>每筆商品可更換尺寸或顏色<b>一次</b>（需有庫存），換貨的寄回與寄出運費由客人負擔。</p>' +
        '<h2>退貨與退款</h2><p>退貨寄回運費由客人負擔。店家收到退貨並確認商品狀況後，<b>7 個工作天內</b>退款到您提供的帳戶。</p>' +
        '<h2>瑕疵或寄錯</h2><p>收到商品請先檢查，若有瑕疵或寄錯，請在 7 天內拍照私訊官方 LINE。<b>運費由店家負擔</b>，可換貨或全額退款。</p>';
    } },
    member: { t: '會員條款', h: function () {
      return '<h2>加入會員</h2><p>用 Email 收驗證碼即可註冊與登入，不需要密碼。加入會員免費，同一支手機登入後會記住 30 天。</p>' +
        '<h2>會員可以做什麼</h2><p>結帳時自動帶入姓名、手機、Email 與常用門市；在「會員」頁查看用同一個 Email 下單的歷史訂單與狀態。</p>' +
        '<h2>新品與優惠訊息</h2><p>勾選訂閱後，我們會不定期把新品上架、會員優惠寄到您的 Email。不想收時，在會員頁取消勾選並按儲存即可。沒勾選不會寄送行銷信，但訂單與出貨通知仍會寄出。</p>' +
        '<h2>會員資料</h2><p>請填寫真實姓名與手機，取貨時需核對。資料可隨時在會員頁修改，使用方式請見<a href="#/info/privacy"><u>隱私政策</u></a>。</p>' +
        '<h2>停用會員</h2><p>想刪除會員資料，請私訊官方 LINE @tingmi20，我們會在 7 天內處理。</p>' +
        '<h2>其他</h2><p>購物、退換貨規則與一般顧客相同，請見<a href="#/info/shopping"><u>購物須知</u></a>。TingMi 庭秘保留修改本條款的權利，修改後會公告在本頁。</p>';
    } },
    privacy: { t: '隱私政策', h: function () {
      return '<h2>我們收集的資料</h2><p>姓名、手機、7-11 門市、Email 與備註。加入會員時另外記錄是否訂閱新品與優惠訊息。</p>' +
        '<h2>用途</h2><p>只用於處理訂單、出貨、付款核對、客服聯繫，以及寄送您同意訂閱的新品與優惠訊息，不會提供給與訂單無關的第三方。寄件時，姓名與手機會提供給物流（7-11）用於取貨核對。</p>' +
        '<h2>資料存放</h2><p>訂單資料存放在店家的 Google 帳號，只有店家可以查看。顧客只能用「訂單編號＋下單手機」回報付款，無法查看其他人的訂單。</p>' +
        '<h2>保存期限與刪除</h2><p>訂單資料依會計法規作為交易憑證，保存至訂單完成後 <b>5 年</b>，期滿刪除。會員資料保存到您要求刪除為止。</p>' +
        '<h2>查詢或刪除您的資料</h2><p>請私訊官方 LINE @tingmi20。</p>';
    } }
  };
  function viewInfo(key) {
    var nav = Object.keys(INFO).map(function (k) { return '<a href="#/info/' + k + '"' + (k === key ? ' class="on"' : '') + '>' + INFO[k].t + '</a>'; }).join('');
    return '<div class="info"><nav class="info-nav">' + nav + '</nav><h1>' + INFO[key].t + '</h1>' + INFO[key].h() + '</div>';
  }

  // 示範模式（網址加 ?demo=1）：放幾個示範優惠，讓店主試用；不能真的下單
  var demoApplied = false;
  function applyDemo() {
    demoApplied = true;
    PROMOS = [{ name: '示範・滿額折', type: 'amount', min: 3000, off: 300 }, { name: '示範・兩件 9 折', type: 'qty', min: 2, off: 9 }];
    PRODUCTS.slice(0, 3).forEach(function (p) { if (!p.listPrice) { p.listPrice = p.price; p.price = p.price - 100; } });
  }
  // 記住這一頁是進站後的第幾頁：商品頁「← 返回」有上一頁才退回，直接從連結打開的就回這個網站的首頁
  var DEPTH = 0;
  function markDepth() {
    var st = history.state;
    if (st && typeof st.d === 'number') DEPTH = st.d;
    else { DEPTH = st === null && routed ? DEPTH + 1 : 0; try { history.replaceState({ d: DEPTH }, ''); } catch (e) { } }
    routed = true;
  }
  var routed = false;
  document.addEventListener('click', function (e) {
    if (e.target.closest && e.target.closest('#backLink') && DEPTH > 0) { e.preventDefault(); history.back(); }
  });
  // LOGO、下方「首頁」「分類」：主播網站都回她的頁面
  if (REF) [].forEach.call(document.querySelectorAll('.wordmark, .tabbar a[data-tab="home"], .tabbar a[data-tab="shop"]'), function (a) { 
    a.setAttribute('href', HOME);
    a.addEventListener('click', function () { if (location.hash === HOME) window.scrollTo(0, 0); }); // 已經在她的頁面就回到最上面（分類按鈕在那裡）
  });
  function route() {
    markDepth();
    // 主播網站裡碰到主網站的頁面（舊連結、手動改網址）一律換成她的頁面；在主網站打開 #/by/主播 就轉到她的網站
    var hm = location.hash.match(/^#\/?([^\/?]*)(?:\/([^\/?]*))?/) || ['', '', ''], byCode = hm[1] === 'by' ? hm[2].toLowerCase() : '';
    if (byCode && STAFF[byCode] && (!REF || byCode !== REF.code)) return location.replace(location.pathname + '?by=' + byCode + location.hash);
    if (REF && (hm[1] === '' || hm[1] === 'live')) swapHash(HOME);
    if (REF && hm[1] === 'shop') swapHash(HOME + (hm[2] ? '/' + hm[2] : ''));
    if (DEMO && !demoApplied) applyDemo();
    if (DEMO && !document.getElementById('demoBar')) {
      var bar = document.createElement('div'); bar.id = 'demoBar'; bar.className = 'demo-bar';
      bar.innerHTML = '示範模式：前 3 款示範特價、滿 3,000 折 300、兩件 9 折，優惠碼可試 LIVE100、VIP9、ONLY5923（限 #5923 折 200）。不會真的下單。';
      document.querySelector('.notice-bar').insertAdjacentElement('afterend', bar);
    }
    var h = location.hash.replace(/^#\/?/, '');
    var qi = h.indexOf('?'); var path = qi >= 0 ? h.slice(0, qi) : h; var query = qi >= 0 ? h.slice(qi + 1) : '';
    var parts = path.split('/').map(function (s) { try { return decodeURIComponent(s); } catch (e) { return s; } });
    var params = {}; query.split('&').forEach(function (kv) { if (!kv) return; var a = kv.split('='); params[decodeURIComponent(a[0])] = decodeURIComponent((a[1] || '').replace(/\+/g, ' ')); });
    var tab = 'home', title = 'TingMi 庭秘｜質感女裝';
    closeGo();

    if (parts[0] === 'p' && parts[1]) {
      var p = bySku(parts[1]); tab = '';
      app.innerHTML = viewProduct(parts[1]);
      if (p && pStatus(p) !== 'hidden') { bindProduct(p); title = titleOf(p) + ' #' + p.sku + '｜TingMi 庭秘'; }
    } else if (parts[0] === 'live') {
      if (markLive() && LAST_RES) applySheet(LAST_RES);
      tab = 'home'; app.innerHTML = viewLive(); title = '直播專區｜TingMi 庭秘';
    } else if (parts[0] === 'by' && parts[1]) {
      tab = 'home'; app.innerHTML = viewStaff(String(parts[1]).toLowerCase(), (CATEGORIES.indexOf(parts[2]) >= 0 || parts[2] === '現貨') ? parts[2] : ''); title = (STAFF[String(parts[1]).toLowerCase()] || '') + ' 推薦｜TingMi 庭秘';
    } else if (parts[0] === 'shop') {
      var cat = (CATEGORIES.indexOf(parts[1]) >= 0 || parts[1] === '現貨') ? parts[1] : '';
      tab = 'shop'; app.innerHTML = viewShop(cat); title = (cat || '全部商品') + '｜TingMi 庭秘';
    } else if (parts[0] === 'search') {
      tab = 'search'; app.innerHTML = viewSearch(params.q || ''); title = '搜尋｜TingMi 庭秘';
      var form = document.getElementById('searchForm'); var input = document.getElementById('q');
      form.addEventListener('submit', function (e) {
        e.preventDefault(); var v = input.value.trim();
        location.hash = '#/search' + (v ? '?q=' + encodeURIComponent(v) : ''); input.blur();
      });
      if (!params.q) input.focus();
    } else if (parts[0] === 'cart') {
      tab = 'cart'; app.innerHTML = viewCart(); bindCart(); title = '購物車｜TingMi 庭秘';
    } else if (parts[0] === 'done' && parts[1]) {
      tab = 'cart'; app.innerHTML = viewDone(parts[1]); title = '訂單已送出｜TingMi 庭秘';
      var dl = document.getElementById('doneLine');
      if (dl) dl.addEventListener('click', function () { openLine(document.getElementById('doneText').textContent); });
      bindPay();
    } else if (parts[0] === 'member' && parts[1] === 'perks' && MEMBER) {
      tab = 'member'; app.innerHTML = viewPerks(); bindPerks(); title = '我的優惠｜TingMi 庭秘';
    } else if (parts[0] === 'member') {
      if (parts[1] === 'perks') sessionStorage.setItem('tingmi_back', '#/member/perks');
      tab = 'member'; app.innerHTML = viewMember(); bindMember(); title = '會員｜TingMi 庭秘';
    } else if (parts[0] === 'track') {
      tab = ''; app.innerHTML = viewTrack(params); bindTrack(); title = '查訂單｜TingMi 庭秘';
    } else if (parts[0] === 'staff') {
      tab = ''; app.innerHTML = viewStaffOrder(); bindStaffOrder(); title = '代客下單｜TingMi 庭秘';
    } else if (parts[0] === 'pay') {
      tab = 'cart'; app.innerHTML = viewPay(params); bindPay(); title = '付款回報｜TingMi 庭秘';
    } else if (parts[0] === 'info' && INFO[parts[1]]) {
      tab = ''; app.innerHTML = viewInfo(parts[1]); title = INFO[parts[1]].t + '｜TingMi 庭秘';
    } else {
      app.innerHTML = viewHome();
    }
    document.title = title;
    if (livePaused() && parts[0] !== 'staff') app.insertAdjacentHTML('afterbegin', '<div style="margin:10px 14px 0">' + livePauseBox(false) + '</div>');
    livePausePop();
    [].forEach.call(document.querySelectorAll('.tabbar a[data-tab]'), function (a) { a.classList.toggle('on', a.dataset.tab === tab); });
    updateCartBadge();
  }
  function offlineMsg() {
    return SHEET_API ? '暫時連不到網站後台，訂單沒有送出。請稍後再試，或改用下面的 LINE 下單。'
      : '現在是預覽模式，沒有連到網站後台，送不出訂單。請用「手機預覽.bat」開啟，或改用下面的 LINE 下單。';
  }
  // 試算表的商品資料 → 網站用的格式。照片沒填時，沿用 products.js 裡同貨號的照片。
  function applySheet(res) {
    if (res !== LAST_RES) { LAST_RES = res; LIVE_STATE = res.live || {}; LIVE_T0 = Date.now(); }
    var local = {};
    (window.TINGMI_PRODUCTS || []).forEach(function (p) { local[p.sku.toUpperCase()] = p; });
    var inv = {};
    PRODUCTS = (res.products || []).map(function (sp) {
      var lp = local[String(sp.sku).toUpperCase()], notes = {};
      if (lp) lp.variants.forEach(function (v) { notes[v.label] = v.note; });
      var colors = [], sizes = [];
      inv[sp.sku] = {};
      var variants = sp.variants.map(function (v) {
        if (colors.indexOf(v.color) < 0) colors.push(v.color);
        if (v.size && sizes.indexOf(v.size) < 0) sizes.push(v.size);
        inv[sp.sku][v.label] = { mode: v.mode, qty: v.qty };
        return { label: v.label, color: v.color, size: v.size, note: notes[v.label] || '' };
      });
      sizes.sort(function (a, b) { var x = SIZE_ORDER.indexOf(a), y = SIZE_ORDER.indexOf(b); return (x < 0 ? 99 : x) - (y < 0 ? 99 : y); });
      // 從主播專屬連結進來：有她自己拍的照片就用她的，沒有就沿用官網照片
      var hp = REF && sp.hostPhotos && sp.hostPhotos[REF.name];
      var photos = hp && hp.length
        ? hp.map(function (x) { return { src: x.src, color: x.color || '', flat: false }; })
        : sp.photos && sp.photos.length
        ? sp.photos.map(function (x) { return { src: x.src, color: x.color || '', flat: false }; })
        : (lp ? lp.photos : []);
      // 價格：優惠價 → 推薦價（專屬連結）→ 直播價（直播專區＋直播時段），取最便宜；後台結帳會再算一次
      var price = sp.price, listPrice = sp.listPrice > sp.price ? sp.listPrice : 0, tag = '', lv = sp.live || null;
      if (REF && sp.refPrice > 0 && sp.refPrice < price) { listPrice = listPrice || price; price = sp.refPrice; tag = REF.name + ' 推薦價'; }
      if (LIVE && lv && lv.price > 0 && lv.price < price && liveOn()) { listPrice = listPrice || price; price = lv.price; tag = '直播價'; }
      return { sku: sp.sku, name: sp.name, category: sp.category, price: price, priceTag: tag, listPrice: listPrice, shopPrice: sp.price, shopList: sp.listPrice > sp.price ? sp.listPrice : 0,
        isLive: !!lv, liveNo: lv ? lv.no || 0 : 0, livePrice: lv ? lv.price || 0 : 0, desc: sp.desc || '', eta: sp.eta || '', sizeChart: sp.sizeChart || '', fit: sp.fit || '', by: sp.by || [], cover: hp && hp.length ? 1 : sp.cover || 1, colors: colors, sizes: sizes, variants: variants, photos: photos };
    });
    INV = inv;
    var rs = res.settings || {};
    SETTINGS = { acceptOrders: rs.acceptOrders !== false, cod: !!rs.cod,
      shipFree: typeof rs.shipFree === 'number' ? rs.shipFree : 2000, shipFee: typeof rs.shipFee === 'number' ? rs.shipFee : 60,
      payDeadlineText: rs.payDeadlineText || '下單後 24 小時內', splitFee: typeof rs.splitFee === 'number' ? rs.splitFee : 60, pickupDays: rs.pickupDays || 7, liveLimit: typeof rs.liveLimit === 'number' ? rs.liveLimit : 2, liveDue: rs.liveDue || '隔日12:00', welcomeOff: rs.welcomeOff || 0, welcomeMin: rs.welcomeMin || 0, bdayOff: rs.bdayOff || 0,
      preorderEta: rs.preorderEta || '約 7～30 天', models: rs.models || MODELS_DEFAULT, mergeGroups: Array.isArray(rs.mergeGroups) ? rs.mergeGroups : [],
      livePause: rs.livePause !== false, liveHost: rs.liveHost || (/直播中/.test(rs.liveMode || '') ? rs.liveMode : '') };
    PROMOS = Array.isArray(res.promos) ? res.promos : [];
    demoApplied = false;
    ONLINE = true;
  }
  function loadInventory() {
    if (SHEET_API) {
      return fetch(SHEET_API, { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (res) {
        if (res && res.ok) applySheet(res); else ONLINE = false;
      }).catch(function () { ONLINE = false; });
    }
    if (location.protocol === 'file:') return Promise.resolve();
    return fetch(API + '/inventory', { cache: 'no-store' }).then(function (r) { return r.json(); }).then(function (res) {
      if (res && res.ok) { INV = res.inventory || {}; ONLINE = true; }
    }).catch(function () { ONLINE = false; });
  }
  window.addEventListener('hashchange', function () { route(); window.scrollTo(0, 0); });
  // 主播頁／直播專區開著時，每分鐘更新一次商品和直播狀態（開播、下播會自動切換價格）
  setInterval(function () {
    if (!SHEET_API || document.hidden) return;
    var onLive = function () { return /^#\/(live|by\/)/.test(location.hash); };
    // 直播中官網暫停結帳：其他頁也每分鐘看一次狀態，下播就恢復結帳；狀態沒變就不重畫（不會打斷正在選的商品）
    // 代客下單、會員、查訂單、付款頁不重畫，避免填到一半被清掉
    var busy = /^#\/(staff|member|track|pay|done)/.test(location.hash);
    if (!onLive() && (busy || !livePaused() && !/^#\/cart/.test(location.hash))) return;
    var was = livePaused();
    loadInventory().then(function () {
      if (onLive() || livePaused() !== was) { var y = window.scrollY; route(); window.scrollTo(0, y); }
    });
  }, 60000);
  if (SHEET_API) {
    // 等試算表的商品載入，避免先顯示已下架的商品；8 秒內沒回應就先用內建資料顯示
    app.innerHTML = '<p class="empty">商品載入中…</p>';
    var fallback = setTimeout(route, 8000);
    loadInventory().then(function () { clearTimeout(fallback); route(); });
  } else {
    loadInventory().then(route);
    route();
  }
})();
