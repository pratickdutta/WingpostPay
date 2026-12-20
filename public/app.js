/* Par Avion shell: shared helpers, API client, nav, contents, running foot, preloader. */
(function () {
  'use strict';
  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const PA = (window.PA = { $, $$, reduce });
  const page = document.body.dataset.page;
  const mode = document.body.dataset.mode || 'operate';

  PA.esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const num = (v, min, max) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: min, maximumFractionDigits: max }) : '–');
  PA.n2 = (v) => num(v, 2, 2);
  PA.amt = (v) => num(v, 0, 2);
  PA.time = (v) => { const d = new Date(v); return isNaN(d) ? '–' : d.toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
  PA.nm = (name) => '<span dir="auto">' + PA.esc(name) + '</span>';
  PA.short = (a) => (a ? a.slice(0, 4) + '…' + a.slice(-4) : '');
  PA.say = (msg) => { const l = $('#live'); if (l) { l.textContent = ''; setTimeout(() => { l.textContent = msg; }, 30); } };
  PA.midTrunc = (s, a, b) => (s.length > a + b + 1 ? s.slice(0, a) + '…' + s.slice(-b) : s);
  PA.explorer = (tx) => 'https://stellar.expert/explorer/testnet/tx/' + encodeURIComponent(tx);
  PA.SIM = 'sandbox simulation';

  /* ---------- API: the server is the only source of data ---------- */
  PA.api = async (path, body) => {
    let r;
    try { r = await fetch(path, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
    catch (e) { throw new Error('Cannot reach the WingpostPay server. Check your connection and try again.'); }
    const data = await r.json().catch(() => null);
    if (r.status === 401 && !path.startsWith('/api/auth/')) { location.replace('signin.html?expired=1'); return new Promise(() => {}); }
    if (!r.ok || data === null) throw new Error((data && data.error) || 'The request failed (' + r.status + ').');
    return data;
  };

  /* ---------- marks: postmarks and cachets ---------- */
  const W = 'fill="none" stroke="currentColor"';
  const PM = {
    'queued': '<rect x="4" y="4" width="32" height="32" ' + W + ' stroke-width="2" stroke-dasharray="2 3.2"/>',
    'processing': '<circle cx="20" cy="20" r="15" ' + W + ' stroke-width="1.5" opacity=".3"/><circle class="pm__ink" cx="20" cy="20" r="15" ' + W + ' stroke-width="3" stroke-dasharray="47 47" stroke-linecap="round"/>',
    'settled': '<circle cx="20" cy="20" r="18" ' + W + ' stroke-width="1.6"/><circle cx="20" cy="20" r="14.2" ' + W + ' stroke-width=".9"/><path d="M13 20.5l4.8 4.8L27.5 15" ' + W + ' stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>',
    'pending': '<circle cx="20" cy="20" r="17" ' + W + ' stroke-width="1" stroke-dasharray="1 2.4"/><path d="M5 14c3.2-3 5.8 3 9 0s5.8 3 9 0 5.8 3 9 0 4 1 4 0M5 21c3.2-3 5.8 3 9 0s5.8 3 9 0 5.8 3 9 0 4 1 4 0M5 28c3.2-3 5.8 3 9 0s5.8 3 9 0 5.8 3 9 0 4 1 4 0" ' + W + ' stroke-width="1.5" stroke-linecap="round"/>',
    'failed': '<rect x="2.5" y="6" width="35" height="28" ' + W + ' stroke-width="2"/><rect x="5" y="8.5" width="30" height="23" ' + W + ' stroke-width=".8"/><path d="M14 14l12 12M26 14L14 26" ' + W + ' stroke-width="2.4" stroke-linecap="round"/>',
    'needs-review': '<rect x="2.5" y="6" width="35" height="28" ' + W + ' stroke-width="2"/><path d="M8 14h24M8 20h24M8 26h14" ' + W + ' stroke-width="1.6" stroke-linecap="round" stroke-dasharray="3 2"/>',
  };
  const key = (s) => String(s).toLowerCase().replace(' ', '-');
  PA.pm = (status) => '<svg class="pm" viewBox="0 0 40 40" aria-hidden="true" focusable="false">' + (PM[key(status)] || PM.queued) + '</svg>';
  // o.icon borrows another status's mark for a different word (batch and KYC states).
  PA.mark = (status, o) => {
    o = o || {};
    const icon = o.icon || status;
    return '<span class="mark mark--' + key(icon) + (o.lg ? ' mark--lg' : '') + '">' + PA.pm(icon) + '<span><span class="mark__t">' + PA.esc(status) + '</span>' + (o.sim ? '<span class="sim">' + PA.SIM + '</span>' : '') + '</span></span>';
  };
  PA.postmarkSvg = (word) => '<svg viewBox="0 0 120 120" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="60" cy="60" r="55" stroke-width="3"/><circle cx="60" cy="60" r="44" stroke-width="1.2"/><text x="60" y="56" font-family="Commissioner,system-ui,sans-serif" font-weight="600" font-size="13" text-anchor="middle" fill="currentColor" stroke="none">' + PA.esc(word) + '</text><text x="60" y="74" font-family="Commissioner,system-ui,sans-serif" font-weight="600" font-size="11" text-anchor="middle" fill="currentColor" stroke="none">PAR AVION</text><path d="M24 86h72M24 33h72" stroke-width="1" stroke-dasharray="2 3"/></svg>';
  PA.signature = '<svg viewBox="0 0 340 130" aria-hidden="true" focusable="false"><path d="M8 92C20 34 38 18 44 58S52 100 66 64C74 40 86 42 82 72C80 90 98 86 106 64S122 52 128 70C132 82 144 82 152 66M172 72C184 42 198 38 200 64S192 98 216 72C228 56 240 62 234 82C230 94 248 92 264 64L274 40C268 72 282 88 302 72M12 106C90 114 200 100 326 108" pathLength="900"/></svg>';

  /* ---------- header, contents, footer ---------- */
  const PAGES = [
    ['index', 'Home', 'one treasury, one approval', 'The letter'],
    ['product', 'How it works', 'checks, quotes, the gate', 'The letter'],
    ['dashboard', 'Dashboard', 'treasury and current batch', 'The desk'],
    ['upload', 'Upload', 'the payout CSV', 'The desk'],
    ['review', 'Review', 'quotes and checks', 'The desk'],
    ['approve', 'Approve', 'the countersignature', 'The desk'],
    ['run', 'Run', 'payouts in flight', 'The desk'],
    ['report', 'Report', 'receipts and export', 'The desk'],
    ['activity', 'Activity', 'every batch', 'The register'],
    ['help', 'Help', 'formats and statuses', 'The register'],
    ['settings', 'Settings', 'account, KYC, treasury', 'The register'],
    ['signin', 'Connect wallet', '', 'The post office'],
  ];
  const DESKS = ['upload', 'review', 'approve', 'run', 'report'];
  const label = (d) => d[0].toUpperCase() + d.slice(1);
  const deskNow = DESKS.indexOf(page);
  const tick = '<svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 6.5l2.6 2.6L10 3.5"/></svg>';
  const app = mode === 'operate';

  function buildHeader() {
    const h = document.createElement('header');
    h.className = 'top';
    let mid = '';
    if (app) {
      const li = (d, i, small) => '<li class="' + (deskNow < 0 ? '' : i < deskNow ? 'done' : i === deskNow ? 'now' : '') + '"><a href="' + d + '.html" data-desk="' + d + '"' + (i === deskNow ? ' aria-current="step"' : '') + '><span class="ring"' + (small ? ' style="width:24px;height:24px"' : '') + '>' + (deskNow >= 0 && i < deskNow ? tick : '') + '</span><span>' + label(d) + '</span></a></li>';
      const where = deskNow < 0 ? 'Batch route' : 'Desk ' + (deskNow + 1) + ' of 5 · ' + label(page);
      mid = '<nav class="route" aria-label="Batch route, five desks"><ol>' + DESKS.map((d, i) => li(d, i)).join('') + '</ol></nav>' +
        '<div class="route-m"><button type="button" aria-expanded="false" aria-controls="route-list">' + where + '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M2 4l4 4 4-4"/></svg></button><ol id="route-list" hidden>' + DESKS.map((d, i) => li(d, i, true)).join('') + '</ol></div>';
    }
    const who = app ? '<div class="who"><span><strong id="who-name"></strong></span><span><span id="who-role"></span> · <button type="button" class="signout">Disconnect</button></span></div>'
      : page === 'signin' ? '' : '<a class="link" href="dashboard.html">Open the desk</a><a class="btn btn--sm top-connect" href="signin.html">Connect wallet</a>';
    h.innerHTML = '<a class="brand" href="index.html" aria-label="WingpostPay, home"><img class="brand__mark" src="wingpost-mark.svg" alt="">Wingpost<b>Pay</b></a>' + mid + who +
      '<button type="button" class="menu-btn" aria-haspopup="dialog" id="toc-open" aria-label="Contents"><span>Contents</span><svg width="18" height="12" viewBox="0 0 18 12" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M0 1h18M0 6h18M0 11h18"/></svg></button>';
    document.body.insertBefore(h, $('main'));
    addEventListener('scroll', () => h.classList.toggle('is-stuck', scrollY > 4), { passive: true });
    const rm = $('.route-m button', h);
    if (rm) rm.addEventListener('click', () => { const o = rm.getAttribute('aria-expanded') === 'true'; rm.setAttribute('aria-expanded', String(!o)); $('#route-list').hidden = o; });
  }

  function buildToc() {
    const d = document.createElement('dialog');
    d.className = 'toc'; d.setAttribute('aria-labelledby', 'toc-h');
    let last = '';
    const li = PAGES.map((p, i) => {
      let g = '';
      if (p[3] !== last) { last = p[3]; g = '<li class="grp" role="presentation">' + p[3] + '</li>'; }
      return g + '<li><a href="' + p[0] + '.html" data-p="p. ' + (i + 1) + '"' + (p[0] === page ? ' aria-current="page"' : '') + '><span class="t">' + p[1] + '</span>' + (p[2] ? '<em>' + p[2] + '</em>' : '') + '<i class="lead-dots" aria-hidden="true"></i></a></li>';
    }).join('');
    d.innerHTML = '<div class="toc__in"><div class="toc__bar"><span class="brand" style="margin:0"><img class="brand__mark" src="wingpost-mark.svg" alt="">Wingpost<b>Pay</b></span><button type="button" class="menu-btn" id="toc-close"><span>Close</span><svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><path d="M1 1l12 12M13 1L1 13"/></svg></button></div><h2 id="toc-h">Contents</h2><nav aria-label="All pages"><ol>' + li + '</ol></nav>' + (app ? '<p style="margin-top:1.5rem"><button type="button" class="btn btn--ghost signout-btn">Disconnect wallet</button></p>' : '') + '</div>';
    document.body.appendChild(d);
    const open = $('#toc-open');
    open.addEventListener('click', () => d.showModal());
    $('#toc-close', d).addEventListener('click', () => d.close());
    d.addEventListener('close', () => open.focus());
  }

  function buildFooter() {
    const f = document.createElement('footer');
    f.className = 'colophon';
    f.innerHTML = '<p>WingpostPay pays your people from one USDC treasury on Stellar testnet, each in local currency on their own QR code. The fiat leg is a <span class="sim-note">sandbox simulation</span>.</p><nav aria-label="Footer">' +
      [['index', 'Home'], ['product', 'How it works'], ['dashboard', 'Dashboard'], ['activity', 'Activity'], ['help', 'Help'], ['settings', 'Settings']].map((x) => '<a href="' + x[0] + '.html">' + x[1] + '</a>').join('') + '</nav>';
    document.body.appendChild(f);
  }

  function buildFoot() {
    const secs = $$('[data-chapter]');
    if (!secs.length) return;
    document.body.dataset.foot = '1';
    const f = document.createElement('div');
    f.className = 'foot-run';
    f.innerHTML = '<span></span><span></span>';
    document.body.appendChild(f);
    let cur = -1;
    const upd = () => {
      const y = innerHeight * 0.45; let k = 0;
      secs.forEach((s, i) => { if (s.getBoundingClientRect().top <= y) k = i; });
      if (k === cur) return; cur = k;
      f.firstChild.textContent = 'WingpostPay · ' + secs[k].dataset.chapter;
      f.lastChild.textContent = 'p. ' + (k + 1) + ' of ' + secs.length;
    };
    let q = 0;
    addEventListener('scroll', () => { if (!q) q = requestAnimationFrame(() => { q = 0; upd(); }); }, { passive: true });
    addEventListener('resize', upd);
    upd(); PA.footRefresh = upd;
  }

  /* ---------- preloader: a letter unfolds, folds into the envelope, then flies to the hero ---------- */
  const FEATHER = 'M0-3C30-8 75-9 100-1.5Q102 0 99 1.5C72 6 28 6 0 3Z';
  const feather = (a, len, w, c) => '<g transform="translate(6 62) rotate(' + a + ')"><path class="' + c + '" transform="scale(' + len / 100 + ' ' + w + ')" d="' + FEATHER + '"/><path class="mw-q" d="M4 0L' + len * .9 + ' -.6"/></g>';
  // Airmail colours in layers: navy primaries, red secondaries, paper coverts.
  const WING = [[-40, 92], [-30, 92], [-20, 86], [-10, 76], [0, 64]].map((f) => feather(f[0], f[1], 1.15, 'mw-n')).join('') +
    [[10, 52], [20, 44], [30, 36]].map((f) => feather(f[0], f[1], 1.05, 'mw-r')).join('') +
    '<path class="mw-c" d="M0 46C12 38 30 36 46 44C44 50 40 53 35 53C33 59 28 62 23 61C21 67 15 70 10 68C7 74 3 77 0 78Z"/>';
  const wing = (s) => '<span class="mail-wing mail-wing--' + s + '"><svg viewBox="0 0 100 90" focusable="false"><g' + (s === 'l' ? ' transform="matrix(-1 0 0 1 100 0)"' : '') + '>' + WING + '</g></svg></span>';
  const FLAP = 'M0 0H152L83 46Q76 51.5 69 46Z';
  const BOTTOM = 'M0 100L70.5 43.5Q76 40 81.5 43.5L152 100Z';
  function makeMail() {
    const mail = document.createElement('button');
    mail.type = 'button'; mail.className = 'mail-object';
    mail.setAttribute('aria-label', 'Wingpost envelope. Activate to flap its wings.');
    mail.innerHTML = '<span class="mail-shadow"></span>' + wing('l') + wing('r') +
      '<svg class="mail-back" viewBox="0 0 152 100" preserveAspectRatio="none" focusable="false"><rect class="mb-in" width="152" height="100"/><path class="mb-sh" d="M0 0H152L76 40Z"/></svg>' +
      '<span class="mail-flap"><svg class="mf-out" viewBox="0 0 152 52" preserveAspectRatio="none" focusable="false"><path class="mf-sh" transform="translate(0 2.2)" d="' + FLAP + '"/><path class="mf-pa" d="' + FLAP + '"/></svg><svg class="mf-in" viewBox="0 0 152 52" preserveAspectRatio="none" focusable="false"><path class="mf-pi" transform="matrix(1 0 0 -1 0 52)" d="' + FLAP + '"/></svg></span>' +
      '<span class="mail-letter"><span class="lt-word">Wingpost<b>Pay</b></span><span class="lt-sub">One treasury, one approval.</span><i class="lt-rule"></i><i class="lt-rule"></i>' +
        '<span class="lt lt-bot"><span class="lt-face"><i class="lt-rule"></i><i class="lt-rule"></i><span class="lt-sign">With care,</span></span><span class="lt-back"></span></span>' +
        '<span class="lt lt-top"><span class="lt-face"><span class="lt-kick">Par avion</span><span class="lt-pm">' + PA.postmarkSvg('TESTNET') + '</span><i class="lt-rule"></i></span><span class="lt-back"></span></span></span>' +
      '<svg class="mail-pocket" viewBox="0 0 152 100" preserveAspectRatio="none" focusable="false"><path class="mp-l" d="M0 0L71 55.5Q76 58.5 81 55.5L152 0V100H0Z"/><path class="mp-r" d="M152 0V100H76V58Q78.5 57.4 81 55.5Z"/><path class="mp-d" transform="translate(0 -1.4)" d="' + BOTTOM + '"/><path class="mp-b" d="' + BOTTOM + '"/><path class="mp-e" d="M0 0L71 55.5M152 0L81 55.5"/></svg>' +
      '<span class="mail-edge"></span>' +
      '<span class="mail-stamp"><span>USDC</span></span>' +
      '<svg class="mail-waves" viewBox="0 0 60 26" fill="none" stroke="currentColor" focusable="false"><path d="M2 5q6-5 12 0t12 0 12 0 12 0 8 0M2 13q6-5 12 0t12 0 12 0 12 0 8 0M2 21q6-5 12 0t12 0 12 0 12 0 8 0"/></svg>' +
      '<span class="mail-pmark">' + PA.postmarkSvg('TESTNET') + '</span>';
    let flap;
    mail.addEventListener('click', () => {
      clearTimeout(flap); mail.classList.remove('arrived', 'is-flapping');
      void mail.offsetWidth; // restart the beat on a repeat click
      mail.classList.add('is-flapping');
      flap = setTimeout(() => mail.classList.remove('is-flapping'), 1000);
    });
    return mail;
  }
  function preload() {
    const root = document.documentElement, target = $('.flight-target');
    const home = document.body.dataset.page === 'index';
    const seen = () => { try { sessionStorage.setItem('bf_seen_b', '1'); } catch (e) { /* storage blocked */ } };
    const shell = (mail) => {
      const p = document.createElement('div');
      p.className = 'preload'; p.setAttribute('aria-hidden', 'true'); p.inert = true;
      p.append(mail); document.body.appendChild(p);
      return p;
    };
    if (!home || !target) {
      // Other pages: the same letter unfolds, is franked, and fades.
      if (!root.classList.contains('pre')) return;
      seen();
      if (reduce) { root.classList.remove('pre'); return; }
      const legacy = shell(makeMail());
      requestAnimationFrame(() => requestAnimationFrame(() => { root.classList.remove('pre'); legacy.classList.add('go'); }));
      setTimeout(() => { legacy.classList.add('out'); setTimeout(() => legacy.remove(), 240); }, 1100);
      return;
    }
    const mail = makeMail();
    if (!root.classList.contains('pre') || reduce) {
      target.append(mail); mail.classList.add('is-open');
      root.classList.remove('pre');
      return;
    }
    seen();
    const p = shell(mail);
    let done = false, started = false;
    const timers = [];
    const later = (ms, fn) => timers.push(setTimeout(() => { if (!done) fn(); }, ms));
    const cleanup = () => {
      timers.forEach(clearTimeout);
      removeEventListener('keydown', interrupt); removeEventListener('pointerdown', interrupt);
      root.classList.remove('pre-run', 'pre');
    };
    const land = (flew) => {
      if (done) return; done = true; cleanup();
      mail.getAnimations().forEach((a) => a.cancel());
      mail.style.cssText = ''; mail.classList.remove('is-flying');
      target.append(mail); p.remove();
      if (flew) { mail.classList.add('arrived'); void mail.offsetWidth; setTimeout(() => mail.classList.remove('arrived'), 1500); }
      mail.classList.add('is-open'); // after a style flush, so the flap opens with its transition
    };
    const interrupt = () => land(false);
    const fly = () => {
      const from = mail.getBoundingClientRect(), to = target.getBoundingClientRect();
      if (!mail.animate || !to.width) { land(false); return; }
      const cx = from.left + from.width / 2, cy = from.top + from.height / 2;
      const dx = to.left + to.width / 2 - cx, dy = to.top + to.height / 2 - cy, s = to.width / from.width;
      const kx = innerWidth * .74 - cx, ky = innerHeight * .2 - cy;
      Object.assign(mail.style, { position: 'fixed', left: from.left + 'px', top: from.top + 'px', width: from.width + 'px', margin: '0' });
      p.classList.add('flight'); mail.classList.add('is-flying');
      const t = (x, y, rx, rz, sc) => 'translate3d(' + x + 'px,' + y + 'px,0) rotateX(' + rx + 'deg) rotateZ(' + rz + 'deg) scale(' + sc + ')';
      const a = mail.animate([
        { offset: 0, transform: t(0, 0, 0, 0, 1) },
        { offset: .43, transform: t(kx, ky, 16, 10, .6) },
        { offset: .62, transform: t(kx - innerWidth * .04, ky + 24, 10, 4, .64) },
        { offset: 1, transform: t(dx, dy, 0, 0, s) },
      ], { duration: 1700, easing: 'cubic-bezier(.2,.72,.18,1)', fill: 'forwards' });
      a.onfinish = () => land(true);
      a.oncancel = () => land(false);
    };
    addEventListener('keydown', interrupt, { once: true });
    addEventListener('pointerdown', interrupt, { once: true });
    const start = () => {
      if (done || started) return;
      started = true;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        root.classList.remove('pre'); root.classList.add('pre-run'); p.classList.add('go');
        later(780, () => p.classList.add('refold'));
        later(1220, () => p.classList.add('seal'));
        later(1760, fly);
      }));
    };
    if (document.readyState === 'complete') start();
    else addEventListener('load', start, { once: true });
    setTimeout(start, 1600);
    timers.push(setTimeout(() => land(false), 6500)); // never trap the page
  }

  /* ---------- boot ---------- */
  const live = document.createElement('div');
  live.id = 'live'; live.className = 'vh'; live.setAttribute('role', 'status');
  document.body.appendChild(live);
  buildHeader(); buildToc(); buildFooter(); buildFoot();
  $$('[data-mark]').forEach((e) => { const s = e.dataset.mark; e.innerHTML = PA.mark(s, { sim: s === 'Pending' || s === 'Failed' }); });
  preload();

  // Public pages do not require a session, but must not look signed out when there is one.
  if (!app && page !== 'signin') {
    fetch('/api/me').then((r) => (r.ok ? r.json() : null)).then((me) => {
      if (!me) return;
      $$('a[href="signin.html"]').forEach((a) => {
        a.href = 'dashboard.html';
        a.textContent = me.name || PA.short(me.address);
        a.title = 'Connected as ' + me.address;
        a.classList.add('wrapany');
      });
    }).catch(() => { /* stays as "Connect wallet" */ });
  }

  if (app) {
    const leave = async () => {
      await PA.api('/api/logout', {});
      try { localStorage.removeItem('wp_wallet'); } catch (e) { /* storage blocked */ }
      location.href = 'signin.html';
    };
    $$('.signout, .signout-btn').forEach((b) => b.addEventListener('click', async () => {
      b.disabled = true;
      try { await leave(); }
      catch (e) { b.disabled = false; PA.say(e.message); alert(e.message); }
    }));
    PA.me = PA.api('/api/me').then((me) => {
      const who = me.name || PA.short(me.address);
      $('#who-name').textContent = who; $('#who-name').title = who + ' ' + me.address;
      $('#who-role').textContent = PA.short(me.address);
      watchWallet(me.address, leave);
      return me;
    });
  }

  // If the extension switches to another account, this session no longer matches the wallet.
  function watchWallet(address, leave) {
    let id = '';
    try { id = localStorage.getItem('wp_wallet') || ''; } catch (e) { return; }
    if (id !== 'freighter') return;
    const load = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    load('/vendor/freighter-api.js').then(() => load('wallet.js')).then(() => {
      const check = async () => {
        const now = await window.PAWallets[0].current().catch(() => '');
        if (now && now !== address) await leave();
      };
      addEventListener('focus', check); check();
    }).catch(() => { /* the session stays valid without the watcher */ });
  }
})();
