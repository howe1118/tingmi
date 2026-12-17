/* TingMi 加入購物車動畫：商品飛進購物袋，袋子縮進購物車 */
(function () {
  var BAG = 'images/bag/bag.webp?v=1', ROPE = 'images/bag/bag-rope.webp?v=1';
  var AR = 382 / 598, RIM_L = 26.6, RIM_R = 24.3, IW = 0.40;
  [BAG, ROPE].forEach(function (s) { var i = new Image(); i.src = s; });
  var reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var running = 0, finalCounts = null;

  function visibleCart() {
    var list = [].slice.call(document.querySelectorAll('[data-cart-count]'));
    for (var i = 0; i < list.length; i++) {
      var a = list[i].closest('a') || list[i], r = a.getBoundingClientRect();
      if (r.width && r.height && r.bottom > 0 && r.top < innerHeight && getComputedStyle(a).visibility !== 'hidden') return a;
    }
    return null;
  }
  function bump() {
    [].forEach.call(document.querySelectorAll('[data-cart-count]'), function (b) {
      b.classList.remove('bag-bump'); void b.offsetWidth; b.classList.add('bag-bump');
    });
  }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function anim(el, frames, opt) {
    opt.fill = 'forwards';
    var a = el.animate(frames, opt);
    return a.finished || new Promise(function (r) { a.onfinish = r; });
  }

  // srcEl：要飛進袋子的商品圖（或其外框）；oldCount：加入前的購物車件數
  window.tmBag = function (srcEl, oldCount) {
    if (reduce || !srcEl || !document.body.animate) { bump(); return; }
    var badges = [].slice.call(document.querySelectorAll('[data-cart-count]'));
    finalCounts = badges.map(function (b) { return [b.textContent, b.hidden]; });
    badges.forEach(function (b) { b.textContent = oldCount; b.hidden = !oldCount; });
    running++;

    var src = srcEl.getBoundingClientRect();
    var img = srcEl.tagName === 'IMG' ? srcEl : srcEl.querySelector('img');
    var layer = document.createElement('div');
    layer.className = 'bag-fx';
    layer.innerHTML = '<div class="bag-veil"></div><div class="bag-box"><img class="bag-back" src="' + BAG + '" alt="">' +
      '<img class="bag-front" src="' + BAG + '" alt="" style="clip-path:polygon(0 ' + RIM_L + '%,100% ' + RIM_R + '%,100% 100%,0 100%)">' +
      '<img class="bag-rope" src="' + ROPE + '" alt=""></div>';
    document.body.appendChild(layer);
    var veil = layer.querySelector('.bag-veil'), bag = layer.querySelector('.bag-box');

    function finish() {
      layer.remove(); running--;
      if (!running && finalCounts) badges.forEach(function (b, i) { if (finalCounts[i]) { b.textContent = finalCounts[i][0]; b.hidden = finalCounts[i][1]; } });
      bump();
    }

    (async function () {
      anim(veil, [{ opacity: 0 }, { opacity: 1 }], { duration: 250 });
      await anim(bag, [
        { transform: 'translate(-50%,-10%) scale(.4)', opacity: 0 },
        { transform: 'translate(-50%,-44%) scale(1.06)', opacity: 1, offset: .7 },
        { transform: 'translate(-50%,-40%) scale(1)', opacity: 1 }
      ], { duration: 420, easing: 'cubic-bezier(.2,.8,.3,1)' });

      var b = bag.getBoundingClientRect();
      var w = b.width * IW, h = w * 4 / 3, rim = b.height * (RIM_L + RIM_R) / 200;
      var fw = src.width || w, fh = src.height || h;
      var fly = document.createElement('div');
      fly.className = 'bag-fly';
      fly.style.cssText = 'width:' + fw + 'px;height:' + fh + 'px';
      if (img && img.currentSrc) fly.innerHTML = '<img src="' + img.currentSrc.replace(/"/g, '&quot;') + '" alt="">';
      bag.insertBefore(fly, bag.querySelector('.bag-front'));
      var sx = src.left - b.left, sy = src.top - b.top, s = w / fw;
      h = fh * s;
      var ex = b.width / 2 - w / 2, ey = rim - h * 0.9, dy = rim - h * 0.22;
      var mx = (sx + ex) / 2, my = Math.min(sy, ey) - b.height * 0.45;
      await anim(fly, [
        { transform: 'translate(' + sx + 'px,' + sy + 'px) scale(1) rotate(0deg)', borderRadius: '14px' },
        { transform: 'translate(' + mx + 'px,' + my + 'px) scale(' + (1 + s) / 2 + ') rotate(-8deg)', offset: .55 },
        { transform: 'translate(' + ex + 'px,' + ey + 'px) scale(' + s + ') rotate(4deg)', borderRadius: '26px' }
      ], { duration: 560, easing: 'cubic-bezier(.45,0,.4,1)' });
      anim(fly, [
        { transform: 'translate(' + ex + 'px,' + ey + 'px) scale(' + s + ') rotate(4deg)' },
        { transform: 'translate(' + ex + 'px,' + dy + 'px) scale(' + s + ') rotate(0deg)' }
      ], { duration: 220, easing: 'cubic-bezier(.5,0,.9,.5)' });

      await wait(170);
      for (var j = 0; j < 7; j++) {
        var sp = document.createElement('i'); sp.className = 'bag-spark';
        sp.style.left = b.width / 2 + 'px'; sp.style.top = rim + 'px';
        bag.appendChild(sp);
        var a = Math.PI * (1.1 + j * 0.13), r = 46 + Math.random() * 28;
        anim(sp, [{ transform: 'translate(-50%,-50%) scale(1)', opacity: 1 },
          { transform: 'translate(' + (Math.cos(a) * r - 4) + 'px,' + (Math.sin(a) * r - 4) + 'px) scale(.3)', opacity: 0 }], { duration: 520, easing: 'ease-out' });
      }
      await anim(bag, [
        { transform: 'translate(-50%,-40%) rotate(0)' },
        { transform: 'translate(-50%,-38%) rotate(-7deg) scaleY(.96)' },
        { transform: 'translate(-50%,-41%) rotate(6deg)' },
        { transform: 'translate(-50%,-40%) rotate(-3deg)' },
        { transform: 'translate(-50%,-40%) rotate(0)' }
      ], { duration: 520, easing: 'ease-out' });
      await wait(200);

      var cart = visibleCart();
      anim(veil, [{ opacity: 1 }, { opacity: 0 }], { duration: 380 });
      if (cart) {
        var c = cart.getBoundingClientRect(), bb = bag.getBoundingClientRect();
        var tx = c.left + c.width / 2 - (bb.left + bb.width / 2), ty = c.top + c.height / 2 - (bb.top + bb.height / 2);
        await anim(bag, [
          { transform: 'translate(-50%,-40%) scale(1)', opacity: 1 },
          { transform: 'translate(calc(-50% + ' + tx + 'px), calc(-40% + ' + ty + 'px)) scale(.12)', opacity: .9 }
        ], { duration: 480, easing: 'cubic-bezier(.55,0,.3,1)' });
      } else {
        await anim(bag, [{ opacity: 1 }, { opacity: 0, transform: 'translate(-50%,-40%) scale(.8)' }], { duration: 300 });
      }
      finish();
    })().catch(finish);
  };
})();
