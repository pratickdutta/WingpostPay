/* Home: pinned horizontal unfold, countersignature, hero stamp parallax. */
(function () {
  'use strict';
  const { $, $$, reduce } = PA;
  const hh = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--hh')) || 68;
  $$('[data-sig]').forEach((e) => { e.innerHTML = PA.signature; });

  /* ---- hero stamp parallax at 0.85x ---- */
  const stamp = $('.stamp-hero');
  if (stamp && !reduce) {
    let q = 0;
    addEventListener('scroll', () => { if (q) return; q = requestAnimationFrame(() => { q = 0; if (scrollY < innerHeight * 1.5) stamp.style.setProperty('--par', (scrollY * 0.15).toFixed(1) + 'px'); }); }, { passive: true });
  }

  /* ---- the unfold ---- */
  const U = $('.unfold'), stick = $('.unfold__stick'), track = $('.unfold__track'), folds = $$('.fold', track);
  const prev = $('#fold-prev'), next = $('#fold-next'), pg = $('#fold-pg');
  const mq = matchMedia('(min-width: 768px) and (prefers-reduced-motion: no-preference)');
  let pinned = false, travel = 0, pw = 0, ml = 0, x = 0, io;
  function measure() {
    pinned = mq.matches;
    U.classList.toggle('unfold--pinned', pinned);
    if (io) { io.disconnect(); io = null; }
    if (!pinned) {
      track.style.transform = '';
      if (reduce) folds.forEach((f) => f.classList.add('is-on'));
      else { io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-on'); io.unobserve(e.target); } }), { threshold: 0.35 }); folds.forEach((f) => io.observe(f)); }
      return;
    }
    pw = folds[0].getBoundingClientRect().width;
    ml = parseFloat(getComputedStyle(track).marginLeft) || 0;
    const pad = ml;
    travel = Math.max(0, folds.length * pw + ml + pad - innerWidth);
    update();
  }
  function progress(el, inner) {
    const r = el.getBoundingClientRect();
    const range = r.height - inner.offsetHeight;
    return range <= 0 ? 0 : Math.min(1, Math.max(0, (hh() - r.top) / range));
  }
  function update() {
    if (!pinned) return;
    const p = progress(U, stick);
    x = p * travel;
    track.style.transform = 'translate3d(' + (-x).toFixed(1) + 'px,0,0)';
    folds.forEach((f, i) => { if (i * pw + ml - x < innerWidth * 0.6) f.classList.add('is-on'); });
    const idx = Math.min(folds.length, Math.max(1, Math.round(p * (folds.length - 1)) + 1));
    pg.textContent = 'Fold ' + idx + ' of ' + folds.length;
    prev.disabled = idx === 1; next.disabled = idx === folds.length;
    update.idx = idx;
  }
  function goFold(i) {
    const r = U.getBoundingClientRect();
    const range = r.height - stick.offsetHeight;
    const p = Math.min(1, Math.max(0, i / (folds.length - 1)));
    const top = scrollY + r.top - hh() + p * range;
    scrollTo({ top, behavior: reduce ? 'auto' : 'smooth' });
  }
  prev.addEventListener('click', () => goFold((update.idx || 1) - 2));
  next.addEventListener('click', () => goFold(update.idx || 1));
  mq.addEventListener('change', measure);
  addEventListener('resize', measure);

  /* ---- the countersignature ---- */
  const C = $('.counter'), cs = $('.counter__stick'), flip = $('#flip');
  const cmq = matchMedia('(min-width: 1100px) and (prefers-reduced-motion: no-preference)');
  function setFlip(on) {
    flip.classList.toggle('on', on);
    $('.side.front', flip).setAttribute('aria-hidden', String(on));
    $('.side.back', flip).setAttribute('aria-hidden', String(!on));
  }
  function cMeasure() {
    C.classList.toggle('counter--pinned', cmq.matches);
    if (!cmq.matches) setFlip(true); else cUpdate();
  }
  function cUpdate() { if (cmq.matches) setFlip(progress(C, cs) > 0.42); }
  cmq.addEventListener('change', cMeasure);

  let q = 0;
  addEventListener('scroll', () => { if (q) return; q = requestAnimationFrame(() => { q = 0; update(); cUpdate(); }); }, { passive: true });
  addEventListener('resize', cMeasure);
  document.fonts && document.fonts.ready.then(() => { measure(); cMeasure(); if (PA.footRefresh) PA.footRefresh(); });
  measure(); cMeasure();
})();
