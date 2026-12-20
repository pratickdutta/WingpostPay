/* App pages. Everything shown comes from the API; every user-supplied string goes through esc(). */
(function () {
  'use strict';
  const chainLink = (tx) => tx ? '<a class="link" href="' + PA.explorer(tx) + '" target="_blank" rel="noopener noreferrer">' + esc(PA.midTrunc(tx, 8, 6)) + '</a>' : '<span class="muted">Not recorded</span>';
  const { $, $$, esc, nm, n2, amt, api, mark, say, reduce, time, SIM } = PA;
  const page = document.body.dataset.page;
  const view = $('#view');
  let me;

  /* ---------- shared pieces ---------- */
  const usdc = (v) => n2(v) + '<span class="cur">USDC</span>';
  const simRow = (p) => p.outcome !== 'default';
  const RAIL = { VN: 'VietQR', BR: 'PIX', TH: 'PromptPay', PH: 'QR Ph', AR: 'Argentina QR', PE: 'Yape / Plin', ID: 'QRIS', CO: 'Colombia QR' };
  const due = (b) => b.payouts.filter((p) => p.payable !== false);
  const qrLink = (b, p) => '<a class="link" href="/api/batches/' + encodeURIComponent(b.id) + '/qr/' + encodeURIComponent(p.id) + '.svg" target="_blank" rel="noopener">QR<span class="vh"> code for ' + esc(p.name) + '</span></a>';
  const BSTAT = { Draft: 'Queued', Approved: 'Pending', Rejected: 'Failed', Running: 'Processing', Done: 'Queued' };
  // "Done" means the run ended, not that every payout settled.
  const batchMark = (s) => mark(s === 'Done' ? 'Run finished' : s, { icon: BSTAT[s] });
  const url = (pg, id) => pg + '.html?batch=' + encodeURIComponent(id);
  // Where a batch goes next, by its state.
  const next = (b) => b.status === 'Draft' ? (b.totalUSDC ? ['approve', 'Go to approval'] : ['review', 'Review and quote'])
    : b.status === 'Rejected' ? ['review', 'View batch'] : b.status === 'Done' ? ['report', 'Open report'] : ['run', 'Go to run'];

  // Replace the view, keeping keyboard focus on the same control.
  function show(html) {
    const id = document.activeElement && view.contains(document.activeElement) ? document.activeElement.id : '';
    view.innerHTML = html;
    view.removeAttribute('aria-busy');
    if (id) { const el = document.getElementById(id); if (el) el.focus({ preventScroll: true }); }
  }
  const notice = (msg, extra, info) => '<div class="notice' + (info ? ' notice--info' : '') + '" role="' + (info ? 'status' : 'alert') + '"><span>' + esc(msg) + '</span>' + (extra || '') + '</div>';
  const actError = (msg) => {
    const old = $('#act-err'); if (old) old.remove();
    view.insertAdjacentHTML('afterbegin', '<div id="act-err">' + notice(msg) + '</div>');
    $('#act-err').scrollIntoView({ block: 'nearest' });
  };
  const empty = (title, text, action) => '<section class="sheet empty"><h2>' + title + '</h2><p>' + text + '</p>' + (action || '') + '</section>';
  const noBatch = () => empty('No batch yet', 'Add people or upload a CSV to start the first one. Batches that name you as approver appear here too.', '<a class="btn" href="upload.html">New batch</a>');
  const fail = (e) => {
    show(notice(e.message, '<button type="button" class="btn btn--sm btn--ghost" id="retry">Try again</button>') + '<p><a class="link" href="dashboard.html">Back to the dashboard</a></p>');
    $('#retry').addEventListener('click', () => location.reload());
  };

  function linkDesks(id) { $$('a[data-desk]').forEach((a) => { if (a.dataset.desk !== 'upload') a.href = url(a.dataset.desk, id); }); }
  // ?batch=<id>, else the newest. null when there is none.
  async function currentBatch(list) {
    let id = new URLSearchParams(location.search).get('batch');
    if (!id) { const l = list || (await api('/api/batches')); if (!l.length) return null; id = l[0].id; }
    const b = await api('/api/batches/' + encodeURIComponent(id));
    linkDesks(b.id);
    return b;
  }
  // One action at a time: disable the button, show the failure on the page.
  async function act(btn, busyText, fn) {
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = busyText;
    const old = $('#act-err'); if (old) old.remove();
    try { await fn(); }
    catch (e) { btn.disabled = false; btn.textContent = label; actError(e.message); }
  }
  const batchHead = (b) => '<div class="row spread" style="margin-bottom:1rem"><p class="note wrapany">Batch ' + esc(b.id) + ', uploaded by ' + esc(b.uploaderName) + ' (' + esc(PA.short(b.uploader)) + '), ' + time(b.createdAt) + '</p>' + batchMark(b.status) + '</div>';

  async function treasurySafe() { try { return await api('/api/treasury'); } catch (e) { return { error: e.message }; } }
  function treasuryBlock(t) {
    if (t.error) return '<p class="rowerr">Treasury unavailable. ' + esc(t.error) + '</p>';
    return '<p class="balance fig">' + n2(t.balanceUSDC) + '<span class="cur">USDC</span></p><p class="muted" style="margin-top:.5rem">' + esc(t.network) + ', ' + n2(t.balanceXLM) + ' XLM</p>' +
      '<div class="addr" style="margin-top:1rem"><code title="' + esc(t.address) + '">' + esc(PA.midTrunc(t.address, 6, 8)) + '</code><button type="button" class="btn btn--ghost btn--sm" id="copy" data-v="' + esc(t.address) + '">Copy address</button></div>';
  }
  function wireCopy() {
    const c = $('#copy'); if (!c) return;
    const full = () => { c.parentNode.querySelector('code').textContent = c.dataset.v; say('Copy failed. The full address is shown.'); };
    c.addEventListener('click', () => (navigator.clipboard ? navigator.clipboard.writeText(c.dataset.v).then(() => { c.textContent = 'Copied'; say('Address copied'); }, full) : full()));
  }
  async function kycBlock() {
    let list;
    try { list = await api('/api/kyc'); } catch (e) { return '<p class="rowerr">KYC state unavailable. ' + esc(e.message) + '</p>'; }
    const err = list.find((k) => k.error);
    return '<ul class="kyc">' + list.map((k) => '<li><span><b>' + esc(k.name) + '</b> <span class="muted">' + esc(k.rail) + ', paid in ' + esc(k.currency) + '</span></span>' +
      (k.state === 'APPROVED' ? mark('Approved', { icon: 'Settled' }) : k.state === 'UNKNOWN' ? mark('Unknown', { icon: 'Queued' }) : mark(k.state, { icon: 'Pending' })) + '</li>').join('') + '</ul>' +
      (err ? '<p class="rowerr">' + esc(err.error) + '</p>' : '');
  }

  const H = {};

  /* ---------------- dashboard ---------------- */
  H.dashboard = async () => {
    const list = await api('/api/batches');
    const [b, t, kyc] = await Promise.all([currentBatch(list), treasurySafe(), kycBlock()]);
    let cur = '<h2 class="h3">No batch yet</h2><p class="muted" style="margin-top:.5rem">Add people or upload a CSV to start.</p>';
    const welcome = me.approver ? '' : '<div class="notice notice--info" role="status"><span>' + (me.approverOfMine ? 'You are an approver for another wallet. To send your own batches, name your approver too.' : 'Welcome. Name an approver wallet so your batches can be approved.') + '</span><a class="btn btn--sm btn--ghost" href="settings.html">Open settings</a></div>';
    const account = '<p class="wrapany" style="margin-bottom:1.25rem"><b>' + esc(me.name || 'Your wallet') + '</b><br><code id="my-address">' + esc(me.address) + '</code></p>';
    if (b) {
      const counts = ['Settled', 'Pending', 'Failed', 'Needs review', 'Processing', 'Queued', 'QR only'].map((s) => { const rows = b.payouts.filter((p) => p.status === s); return rows.length ? '<div class="count"><b>' + rows.length + '</b>' + mark(s, { sim: rows.some(simRow), icon: s === 'QR only' ? 'Queued' : s }) + '</div>' : ''; }).join('');
      const n = next(b);
      cur = '<p class="note">Current batch</p><h2 class="h3 wrapany" style="margin:.15rem 0 .5rem">' + esc(b.id) + '</h2>' + batchMark(b.status) +
        '<p class="muted" style="margin-top:.5rem">' + b.payouts.length + (b.payouts.length === 1 ? ' payout, ' : ' payouts, ') + (b.totalUSDC ? n2(b.totalUSDC) + ' USDC quoted' : 'not quoted yet') + '</p><div class="counts">' + counts + '</div><p class="row"><a class="btn btn--sm" href="' + url(n[0], b.id) + '">' + n[1] + '</a></p>';
    }
    const earlier = list.filter((x) => !b || x.id !== b.id).slice(0, 3);
    show(welcome + '<div class="desk"><section class="sheet chev-top" style="padding-top:2.5rem">' + account + '<h2>Treasury</h2>' + treasuryBlock(t) +
      '<hr class="rule"><h3 style="font-size:1.35rem">Who can be paid</h3>' + kyc +
      '<p class="row" style="margin-top:1.75rem">' + '<a class="btn" href="upload.html">New batch</a><a class="link" href="help.html#csv">CSV format</a></p></section>' +
      '<div><section class="env env--cur" style="margin-top:0">' + cur + '</section>' +
      (earlier.length ? '<h2 class="h3" style="margin-top:2rem">Other batches</h2><ul>' + earlier.map((x) => '<li><a class="env" href="' + url(next(x)[0], x.id) + '"><span class="envl"><b class="wrapany">' + esc(x.id) + '</b><span class="fig">' + (x.totalUSDC ? usdc(x.totalUSDC) : 'Not quoted') + '</span></span><span class="envl" style="margin-top:.5rem"><span class="muted">' + x.recipients + ' recipients</span>' + batchMark(x.status) + '</span></a></li>').join('') + '</ul><p><a class="link" href="activity.html">All batches</a></p>' : '') +
      '</div></div>');
    wireCopy();
  };

  /* ---------------- upload ---------------- */
  H.upload = async () => {
    if (!operator()) return show(empty('Uploading is for the operator', 'You are signed in as the approver. The person who uploads a batch can never approve it.', '<a class="btn" href="approve.html">Go to approval</a>'));
    show('<section class="sheet"><div class="drop" id="drop"><h2>Drop your CSV here</h2><p class="muted">Columns: name, country (VN or BR), qr, amount, currency. <a href="help.html#csv">See the format</a>.</p>' +
      '<div class="rowtools"><button type="button" class="btn btn--ghost" id="pick">Choose a file</button><input type="file" id="file" accept=".csv,text/csv" class="vh" tabindex="-1" aria-label="CSV file"><button type="button" class="btn btn--ghost" id="sample">Load sample file</button></div></div>' +
      '<div class="field csvbox" style="margin-top:1.25rem"><label for="csv">CSV text</label><div class="frame"><textarea id="csv" maxlength="12000" spellcheck="false" wrap="off" placeholder="name,country,qr,amount,currency"></textarea></div><p class="hint">Edit a row here and check again. Each check saves a new draft batch.</p></div>' +
      '<p class="err" id="up-err" role="alert"></p><p style="margin-top:1rem"><button type="button" class="btn" id="check">Check rows</button></p></section><div id="parsed"></div>');
    const box = $('#csv'), err = $('#up-err'), file = $('#file'), check = $('#check'), parsed = $('#parsed');
    const bad = (m) => { err.textContent = m; err.classList.toggle('on', !!m); };
    async function submit() {
      if (check.disabled) return;
      bad('');
      if (!box.value.trim()) { bad('Choose a file or paste CSV text first.'); box.focus(); return; }
      check.disabled = true; check.textContent = 'Checking…';
      try {
        const b = await api('/api/batches', { csv: box.value });
        history.replaceState(null, '', url('upload', b.id));
        linkDesks(b.id); draw(b); say(b.payouts.length + ' rows accepted, ' + b.rejected.length + ' rejected, ' + b.flags.length + ' flagged');
        parsed.scrollIntoView({ block: 'start', behavior: reduce ? 'auto' : 'smooth' });
      } catch (e) { parsed.innerHTML = ''; bad(e.message); }
      check.disabled = false; check.textContent = 'Check rows';
    }
    function draw(b) {
      const rows = b.payouts.map((p) => {
        const flags = b.flags.filter((f) => f.row === p.row);
        return '<tr class="tall' + (flags.length ? ' flag' : '') + '"><td class="n" data-label="Row">' + p.row + '</td><th scope="row" class="nm" data-k="name"><span class="ell" title="' + esc(p.name) + '">' + nm(p.name, p.country) + '</span>' + flags.map((f) => '<span class="rowerr">' + esc(f.reason) + '</span>').join('') + '</th><td data-label="Country">' + esc(p.country) + '</td><td class="q" data-label="QR"><code class="ell" title="' + esc(p.qr) + '">' + esc(p.qr) + '</code></td><td class="n" data-k="amt">' + amt(p.amount) + '<span class="cur">' + esc(p.currency) + '</span></td><td data-k="mark">' + (flags.length ? mark('Needs review') : mark('Ready', { icon: 'Settled' })) + '</td></tr>';
      }).concat(b.rejected.map((r) => '<tr class="tall flag"><td class="n" data-label="Row">' + r.row + '</td><th scope="row" class="nm" data-k="name"><span class="ell" title="' + esc(r.name) + '">' + esc(r.name || 'No name') + '</span><span class="rowerr">' + esc(r.reason) + '</span></th><td></td><td></td><td></td><td data-k="mark">' + mark('Rejected', { icon: 'Failed' }) + '</td></tr>')).join('');
      const ok = b.payouts.length && !b.flags.length;
      parsed.innerHTML = '<section class="sheet" style="margin-top:1.5rem"><h2>Parsed rows</h2><p class="muted" style="margin-bottom:1rem">' + b.payouts.length + ' accepted, ' + b.rejected.length + ' rejected, ' + b.flags.length + ' flagged.</p>' +
        (rows ? '<div class="tablewrap"><table class="ledger"><caption class="vh">Rows read from the CSV</caption><thead><tr><th scope="col" class="n">Row</th><th scope="col">Recipient</th><th scope="col">Country</th><th scope="col">QR string</th><th scope="col" class="n">Amount</th><th scope="col">Status</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '<p>No data rows under the header.</p>') +
        '<div class="stickybar"><p class="reason" style="margin:0">' + (ok ? (b.rejected.length ? 'Rejected rows are left out of this batch.' : 'Every row is clear.') : b.flags.length ? 'Correct the flagged rows in the CSV text, then check again.' : 'There is no payable row in this file.') + '</p>' +
        '<div class="row">' + (ok ? '<a class="btn" href="' + url('review', b.id) + '">Continue to review</a>' : '') + '</div></div></section>';
    }
    async function readFile(f) {
      if (!f) return;
      if (f.size > 12000) { bad('That file is over 12 KB. A batch holds at most five rows.'); return; }
      try { box.value = await f.text(); } catch (e) { bad('That file could not be read.'); return; }
      submit();
    }
    check.addEventListener('click', submit);
    $('#pick').addEventListener('click', () => file.click());
    file.addEventListener('change', () => { readFile(file.files[0]); file.value = ''; });
    $('#sample').addEventListener('click', async () => {
      try { const r = await fetch('sample-payouts.csv'); if (!r.ok) throw new Error(); box.value = await r.text(); submit(); }
      catch (e) { bad('The sample file could not be loaded.'); }
    });
    const drop = $('#drop');
    ['dragenter', 'dragover', 'dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.toggle('over', ev === 'dragenter' || ev === 'dragover'); }));
    drop.addEventListener('drop', (e) => readFile(e.dataTransfer.files[0]));
    // A file dropped beside the target must not replace the page.
    ['dragover', 'drop'].forEach((ev) => addEventListener(ev, (e) => e.preventDefault()));
  };

  /* ---------------- review ---------------- */
  const OUTCOMES = [['default', 'Default'], ['pending', 'Pending'], ['fail', 'Fail'], ['paidbutfailed', 'Paid but failed']];
  const expiry = (v) => (typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v));
  H.review = async () => {
    let [b, t, cfg] = await Promise.all([currentBatch(), treasurySafe(), api('/api/config')]);
    if (!b) return show(noBatch());
    let timer;
    function draw() {
      clearInterval(timer);
      const draft = b.status === 'Draft', edit = draft && operator();
      const quoted = b.payouts.length && b.payouts.every((p) => p.quoteId);
      const tried = b.payouts.some((p) => p.quoteId || p.error);
      const failed = b.payouts.filter((p) => !p.quoteId && p.error);
      const over = b.payouts.filter((p) => p.usdc > cfg.thresholdUSDC);
      const xlm = cfg.sourceAsset === 'XLM';
      const check = (state, title, text) => '<li class="' + (state === null ? '' : state ? 'ok' : 'bad') + '">' + PA.pm(state === null ? 'Queued' : state ? 'Settled' : 'Needs review') + '<div><b>' + title + '</b><span>' + text + '</span></div></li>';
      const checks = [
        check(!b.flags.length, 'Duplicates', b.flags.length ? b.flags.length + ' flagged. Correct the CSV and upload again.' : 'No QR string or name is used twice.'),
        check(!b.rejected.length, 'Rows and QR checksums', b.rejected.length ? b.rejected.length + ' rejected and left out.' : b.payouts.length + ' of ' + b.payouts.length + ' rows passed.'),
        t.error ? check(null, 'Balance', 'Cannot check: ' + esc(t.error))
          : xlm ? check(null, 'Balance', 'Paid from XLM, converted on Stellar at send time.')
          : !quoted ? check(null, 'Balance', 'Checked once every row has a quote.')
          : check(b.totalUSDC <= t.balanceUSDC, 'Balance', n2(b.totalUSDC) + ' USDC against ' + n2(t.balanceUSDC) + ' in the treasury.'),
        check(quoted && !over.length ? true : null, 'Approval threshold', !quoted ? 'Checked once every row has a quote.' : over.length ? over.length + (over.length === 1 ? ' payout is' : ' payouts are') + ' above ' + amt(cfg.thresholdUSDC) + ' USDC. Look closely.' : 'No payout is above ' + amt(cfg.thresholdUSDC) + ' USDC.'),
      ].join('');
      const rows = b.payouts.map((p) => {
        const has = !!p.quoteId;
        const rate = (v) => (has && v != null ? amt(v) : '–');
        const gap = !has ? '–' : p.gap == null ? '<span class="na">Rate unavailable</span>' : n2(Math.abs(p.gap)) + '% ' + (p.gap > 0 ? 'below' : 'above') + ' mid';
        const sel = edit ? '<select id="o-' + esc(p.id) + '" data-id="' + esc(p.id) + '" aria-label="Sandbox outcome for ' + esc(p.name) + '">' + OUTCOMES.map((o) => '<option value="' + o[0] + '"' + (p.outcome === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>' : esc((OUTCOMES.find((o) => o[0] === p.outcome) || [0, p.outcome])[1]);
        return '<tr class="tall' + (p.error && !has ? ' flag' : '') + '"><th scope="row" class="nm" data-k="name"><span class="ell" title="' + esc(p.name) + '">' + nm(p.name, p.country) + '</span>' + (p.error && draft ? '<span class="rowerr">No quote: ' + esc(p.error) + '</span>' : '') + '</th><td class="n" data-k="amt">' + amt(p.amount) + '<span class="cur">' + esc(p.currency) + '</span></td><td class="n" data-label="USDC cost">' + (has ? n2(p.usdc) : '–') + '</td><td class="n" data-label="Fee, USD">' + (has ? n2(p.fee) : '–') + '</td><td class="n" data-label="Gaian rate">' + rate(p.eff) + '</td><td class="n" data-label="Reflector mid">' + rate(p.mid) + '</td><td class="gap-cell" data-label="Gap">' + gap + '</td><td data-label="Sandbox outcome">' + sel + (simRow(p) ? ' <span class="sim">' + SIM + '</span>' : '') + '</td></tr>';
      }).join('');
      const fee = b.payouts.reduce((s, p) => s + (p.fee || 0), 0);
      const totals = [['Recipients', b.payouts.length], ['Batch total, USDC', quoted ? n2(b.totalUSDC) : '–'], ['Of which fees', quoted ? n2(fee) : '–'], ['Treasury now', t.error ? '–' : n2(t.balanceUSDC)], ['Treasury after', quoted && !t.error && !xlm ? n2(t.balanceUSDC - b.totalUSDC) : '–']];
      const why = !draft ? 'This batch is no longer a draft, so quotes and outcomes are fixed.' : b.flags.length ? 'Fix the duplicate rows before approval.' : !quoted ? (operator() ? 'Every row needs a quote before approval.' : 'Waiting for the operator to get quotes.') : '';
      const n = next(b);
      show(batchHead(b) +
        (failed.length && draft ? notice(failed.length + ' of ' + b.payouts.length + ' rows have no quote. ' + failed[0].error) : '') +
        '<section class="sheet"><div class="row spread" style="align-items:flex-start"><h2>Pre-flight checks</h2>' +
        (draft && quoted ? '<div class="timer" id="timer"><div><p class="note">Quotes expire in</p><p class="big fig" id="clock">–</p></div></div>' : '') + '</div><ul class="pre">' + checks + '</ul>' +
        '<p class="note" id="expired" hidden style="margin-top:1rem">These quotes have expired. ' + (operator() ? 'Get fresh quotes to see current prices.' : 'The operator can fetch fresh ones.') + ' At execution every payout is quoted again and held if the price rose more than 2%.</p></section>' +
        '<section class="sheet"><div class="row spread"><h2>Quotes</h2>' + (edit && b.payouts.length ? '<button type="button" class="btn' + (tried ? ' btn--ghost' : '') + ' btn--sm" id="quote">' + (tried ? 'Get fresh quotes' : 'Get quotes') + '</button>' : '') + '</div>' +
        '<div class="tablewrap"><table class="ledger"><caption class="vh">Quote and sandbox outcome per payout</caption><thead><tr><th scope="col">Recipient</th><th scope="col" class="n">Gets</th><th scope="col" class="n">USDC cost</th><th scope="col" class="n">Fee, USD</th><th scope="col" class="n">Gaian rate</th><th scope="col" class="n">Reflector mid</th><th scope="col">Gap</th><th scope="col">Sandbox outcome</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<p class="note" style="margin-top:.75rem">Rates are local currency per USDC (Gaian) and per USD (Reflector). Outcomes other than Default are a <span class="sim">' + SIM + '</span>.</p></section>' +
        '<section class="sheet"><h2>Batch total against the treasury</h2><dl class="totals">' + totals.map((x) => '<div><dt>' + x[0] + '</dt><dd class="fig">' + x[1] + '</dd></div>').join('') + '</dl>' +
        '<div class="stickybar"><p class="reason" style="margin:0">' + why + '</p><div class="row">' + (edit ? '<a class="link" href="upload.html">Back to upload</a>' : '') +
        (draft ? (quoted && !b.flags.length ? '<a class="btn" href="' + url('approve', b.id) + '">Continue to approval</a>' : '') : '<a class="btn" href="' + url(n[0], b.id) + '">' + n[1] + '</a>') + '</div></div></section>');
      const q = $('#quote');
      if (q) q.addEventListener('click', () => act(q, 'Asking Gaian…', async () => { b = await api('/api/batches/' + b.id + '/quote', {}); draw(); say('Gaian replied'); }));
      $$('select[data-id]').forEach((s) => s.addEventListener('change', async () => {
        const id = s.id;
        s.disabled = true;
        try { b = await api('/api/batches/' + b.id + '/outcome', { payoutId: s.dataset.id, outcome: s.value }); draw(); document.getElementById(id).focus({ preventScroll: true }); say('Sandbox outcome saved'); }
        catch (e) { draw(); actError(e.message); }
      }));
      if ($('#clock')) {
        const end = Math.min(...b.payouts.map((p) => expiry(p.expiresAt)));
        const tick = () => {
          if (!Number.isFinite(end)) return;
          const left = Math.max(0, Math.round((end - Date.now()) / 1000));
          $('#clock').textContent = Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0');
          if (!left) { clearInterval(timer); $('#timer').classList.add('expired'); $('#expired').hidden = false; }
        };
        timer = setInterval(tick, 1000); tick();
      }
    }
    draw();
  };

  /* ---------------- approve ---------------- */
  H.approve = async () => {
    let [b, t] = await Promise.all([currentBatch(), treasurySafe()]);
    if (!b) return show(noBatch());
    function draw(fresh) {
      const draft = b.status === 'Draft';
      const second = me.role === 'approver' && me.name !== b.uploader;
      const quoted = b.payouts.length && b.payouts.every((p) => p.quoteId);
      const why = !draft ? (b.approvedBy ? 'Approved by ' + b.approvedBy + ', ' + time(b.approvedAt) + '.' : 'This batch was rejected.')
        : !second ? (me.name === b.uploader ? 'The uploader cannot approve their own batch. The approver has to sign in and decide.' : 'Only the approver can decide on a batch.')
        : !b.payouts.length ? 'This batch has no payable row.' : b.flags.length ? 'Duplicate rows are flagged. The operator has to fix them and upload again.'
        : !quoted ? 'Every payout needs a quote first. Ask the operator to get quotes.' : 'You are a second person and can approve.';
      const can = draft && second && quoted && !b.flags.length;
      const facts = [['Batch', esc(b.id)], ['Uploaded by', esc(b.uploader) + ', ' + time(b.createdAt)], ['Recipients', b.payouts.length],
        ['Treasury cost', quoted ? usdc(b.totalUSDC) : 'Not quoted yet'], ['Treasury now', t.error ? esc(t.error) : usdc(t.balanceUSDC)]];
      show('<div class="approve"><section class="sheet"><h2>Batch summary</h2><dl class="kv">' + facts.map((x) => '<dt>' + x[0] + '</dt><dd>' + x[1] + '</dd>').join('') + '</dl><hr class="rule"><ul>' +
        b.payouts.map((p) => '<li class="envl" style="padding:.4rem 0;border-bottom:1px solid var(--hair)"><span class="wrapany">' + nm(p.name, p.country) + (simRow(p) ? ' <span class="sim">' + SIM + '</span>' : '') + '</span><span class="fig" style="white-space:nowrap">' + amt(p.amount) + ' <span class="cur">' + esc(p.currency) + '</span></span></li>').join('') +
        '</ul><p><a class="link" href="' + url('review', b.id) + '">See quotes and checks</a></p></section>' +
        '<section class="sheet chev-top" style="padding-top:2.5rem"><h2>Countersignature</h2>' + batchMark(b.status) + '<p class="reason" id="why">' + esc(why) + '</p>' +
        '<div class="sign' + (b.approvedBy && !fresh ? ' drawn-now' : '') + '" id="sign">' + PA.signature + (b.approvedBy ? '<span class="cachet cachet--green' + (fresh ? ' stamp-in' : '') + '">Approved</span>' : '') + '</div>' +
        '<p class="sign-cap"><span class="wrapany">' + (b.approvedBy ? esc(b.approvedBy) + ', approver' : 'Signature line') + '</span><span>' + (b.approvedBy ? time(b.approvedAt) : '') + '</span></p>' +
        '<div class="row" style="margin-top:1.5rem">' + (draft && second ? '<button type="button" class="btn" id="approve" aria-describedby="why"' + (can ? '' : ' disabled') + '>Approve</button><button type="button" class="btn btn--red" id="reject">Reject</button>' : '') +
        (b.approvedBy ? '<a class="btn btn--ghost" href="' + url(b.status === 'Done' ? 'report' : 'run', b.id) + '">' + (b.status === 'Done' ? 'Open report' : operator() ? 'Continue to run' : 'Watch the run') + '</a>' : '') + '</div></section></div>' +
        '<dialog class="dlg" id="rej-dlg" aria-labelledby="rj-h"><form method="dialog"><h2 id="rj-h" class="h3">Reject this batch?</h2><p class="muted" style="margin:.5rem 0 1rem">It cannot be approved afterwards. The operator has to upload the CSV again.</p><div class="row" style="justify-content:flex-end"><button class="btn btn--ghost" value="cancel">Cancel</button><button class="btn btn--red" value="ok">Reject batch</button></div></form></dialog>');
      if (fresh) requestAnimationFrame(() => requestAnimationFrame(() => $('#sign').classList.add('drawn')));
      const a = $('#approve'), r = $('#reject'), dlg = $('#rej-dlg');
      if (a) a.addEventListener('click', () => act(a, 'Signing…', async () => { b = await api('/api/batches/' + b.id + '/approve', {}); draw(true); say('Batch approved'); }));
      if (r) r.addEventListener('click', () => { dlg.returnValue = ''; dlg.showModal(); });
      dlg.addEventListener('close', () => { if (dlg.returnValue === 'ok') act(r, 'Rejecting…', async () => { b = await api('/api/batches/' + b.id + '/reject', {}); draw(); say('Batch rejected'); }); });
    }
    draw();
  };

  /* ---------------- run ---------------- */
  // The server records an order id and a transaction hash; the steps show only what is recorded.
  function steps(p) {
    const s = (cls, text) => '<li class="step ' + cls + '"><i></i><span>' + text + '</span></li>';
    const bad = p.status === 'Failed' || p.status === 'Needs review';
    return '<ol class="steps" aria-label="Recorded steps">' +
      (p.orderId ? s('ok', 'Gaian order created') : s(bad ? 'no' : p.status === 'Processing' ? 'act' : '', 'Gaian order')) +
      (p.tx ? s('ok', 'Transfer signed: <a href="' + PA.explorer(p.tx) + '" target="_blank" rel="noopener noreferrer" title="Open on the testnet explorer">' + esc(PA.midTrunc(p.tx, 8, 6)) + '</a>') : s(bad && p.orderId ? 'no' : '', 'Testnet transfer')) +
      (p.status === 'Settled' ? s('ok', 'Settled by Gaian') : p.status === 'Pending' ? s('hold', 'Still pending at Gaian') : s(bad && p.tx ? 'no' : '', 'Gaian settlement')) +
      (p.error ? '<li class="rowerr">' + esc(p.error) + '</li>' : '') + '</ol>';
  }
  H.run = async () => {
    let [b, t] = await Promise.all([currentBatch(), treasurySafe()]);
    if (!b) return show(noBatch());
    let last = '', pollError = '', drawn = '';
    function draw() {
      drawn = JSON.stringify(b) + pollError;
      if (b.status === 'Draft' || b.status === 'Rejected') {
        const d = b.status === 'Draft';
        show(batchHead(b) + '<section class="locked"><h2 class="h3">' + (d ? 'Execution is locked until approval' : 'This batch was rejected') + '</h2><p class="muted" style="margin:.5rem 0 1rem">' + (d ? 'The approver, a second person, has to approve it first.' : 'Nothing was sent. Upload a corrected CSV to start again.') + '</p><a class="btn" href="' + (d ? url('approve', b.id) : 'upload.html') + '">' + (d ? 'Go to approval' : 'Upload payout CSV') + '</a></section>');
        return;
      }
      const sub = b.status === 'Approved' ? 'Approved by ' + esc(b.approvedBy) + ', ' + time(b.approvedAt) : b.status === 'Running' ? 'Running. This page updates every two seconds.' : 'Run finished.';
      show(batchHead(b) + (pollError ? notice(pollError + ' Retrying.') : '') + '<section class="sheet"><div class="runtop"><div><h2 style="margin:0">Execution</h2><p class="muted" style="margin-top:.4rem">' + sub + '</p></div>' +
        '<div><p class="note">Treasury balance</p><p class="balance fig" style="font-size:2.6rem">' + (t.error ? '–' : usdc(t.balanceUSDC)) + '</p>' + (t.error ? '<p class="rowerr">' + esc(t.error) + '</p>' : '') + '</div>' +
        '<div class="row">' + (b.status === 'Approved' && operator() ? '<button type="button" class="btn" id="start">Start execution</button>' : b.status === 'Approved' ? '<p class="note">The operator starts the run.</p>' : '') + (b.status === 'Done' ? '<a class="btn" href="' + url('report', b.id) + '">Open report</a>' : '') + '</div></div>' +
        '<p class="note" style="margin-top:1rem">Each transfer is a Stellar testnet transaction. The fiat leg of every payout is a <span class="sim">' + SIM + '</span>.</p><div style="margin-top:1.25rem">' +
        b.payouts.map((p) => '<div class="runrow"><div class="who2"><b title="' + esc(p.name) + '">' + nm(p.name, p.country) + '</b><span class="muted fig">' + amt(p.amount) + ' ' + esc(p.currency) + ', ' + n2(p.usdc) + ' USDC</span></div>' + steps(p) + mark(p.status, { sim: simRow(p) }) + '</div>').join('') + '</div></section>');
      const s = $('#start');
      if (s) s.addEventListener('click', () => act(s, 'Starting…', async () => { b = await api('/api/batches/' + b.id + '/run', {}); draw(); poll(); }));
      const sum = b.payouts.map((p) => p.name + ' ' + p.status).join(', ');
      if (last && sum !== last) say(sum);
      last = sum;
    }
    function poll() {
      if (b.status !== 'Running') return;
      setTimeout(async () => {
        try { b = await api('/api/batches/' + b.id); pollError = ''; if (b.status === 'Done') t = await treasurySafe(); }
        catch (e) { pollError = e.message; }
        // Rebuild only when something changed, so a focused link is left alone.
        if (JSON.stringify(b) + pollError !== drawn) draw();
        poll();
      }, 2000);
    }
    draw(); poll();
  };

  /* ---------------- report ---------------- */
  function receipt(b, p) {
    const rail = p.country === 'VN' ? 'VietQR' : 'PIX';
    const tx = p.tx ? '<code>' + esc(p.tx) + '</code><br><a href="' + PA.explorer(p.tx) + '" target="_blank" rel="noopener noreferrer">Open on the Stellar testnet explorer<span class="vh"> (opens in a new tab)</span></a>' : '<span class="muted">No transaction was broadcast for this payout.</span>';
    return '<article class="receipt chev-top" aria-label="Receipt for payout ' + esc(p.id) + '"><div class="head"><div style="min-width:0"><p class="note wrapany">Receipt, ' + esc(b.id) + '</p><h3 class="wrapany">' + nm(p.name, p.country) + '</h3></div>' + mark(p.status, { lg: true, sim: simRow(p) }) + '</div><dl>' +
      '<dt>Payout</dt><dd>' + esc(p.id) + '</dd><dt>Gaian order</dt><dd>' + (p.orderId ? '<code>' + esc(p.orderId) + '</code>' : '<span class="muted">No order</span>') + '</dd>' +
      '<dt>Amount</dt><dd class="fig">' + amt(p.amount) + '<span class="cur">' + esc(p.currency) + '</span> via ' + rail + '</dd>' +
      '<dt>Treasury cost</dt><dd class="fig">' + usdc(p.usdc) + (p.fee != null ? '<br><span class="muted">includes a fee of ' + n2(p.fee) + ' USD</span>' : '') + '</dd>' +
      '<dt>Stellar tx</dt><dd>' + tx + '</dd>' +
      '<dt>Approved by</dt><dd>' + (b.approvedBy ? esc(b.approvedBy) + ', ' + time(b.approvedAt) : '<span class="muted">Not approved</span>') + '</dd>' +
      '<dt>On-chain approval</dt><dd>' + chainLink(b.approvalTx) + '</dd><dt>On-chain receipt</dt><dd>' + chainLink(p.receiptTx) + '</dd>' +
      '<dt>Fiat leg</dt><dd>Local payout <span class="sim">' + SIM + '</span></dd>' +
      (p.error ? '<dt>Note</dt><dd>' + esc(p.error) + '</dd>' : '') + '</dl></article>';
  }
  H.report = async () => {
    const b = await currentBatch();
    if (!b) return show(noBatch());
    const count = (s) => b.payouts.filter((p) => p.status === s).length;
    const n = next(b);
    const sum = [['Payouts', b.payouts.length], ['Settled', count('Settled')], ['Pending', count('Pending')], ['Failed', count('Failed')], ['Needs review', count('Needs review')], ['Quoted total, USDC', b.totalUSDC ? n2(b.totalUSDC) : '–']];
    show('<div class="no-print">' + batchHead(b) + (b.status === 'Done' ? '' : notice('This batch has not finished running, so the report is not final.', '<a class="btn btn--sm btn--ghost" href="' + url(n[0], b.id) + '">' + n[1] + '</a>', true)) +
      '<section class="sheet"><h2 class="vh">Summary</h2><dl class="totals">' + sum.map((x) => '<div><dt>' + x[0] + '</dt><dd class="fig">' + x[1] + '</dd></div>').join('') + '</dl><p style="margin-top:1.25rem"><a class="btn" href="/api/batches/' + encodeURIComponent(b.id) + '/report.csv" download>Download CSV</a></p></section></div>' +
      (b.payouts.length ? '<div class="reportgrid"><section class="sheet picklist no-print"><h2>Payouts</h2>' + b.payouts.map((p, i) => '<button type="button" data-i="' + i + '" aria-pressed="' + !i + '"><span style="min-width:0"><b class="ell" title="' + esc(p.name) + '">' + nm(p.name, p.country) + '</b><span class="muted fig">' + amt(p.amount) + ' ' + esc(p.currency) + '</span></span>' + mark(p.status, { sim: simRow(p) }) + '</button>').join('') +
        '</section><div><div class="receipt-wrap" id="rwrap">' + receipt(b, b.payouts[0]) + '</div><p class="no-print" style="margin-top:1rem"><button type="button" class="btn btn--ghost btn--sm" id="print">Print receipt</button></p></div></div>' : ''));
    $$('.picklist button').forEach((x) => x.addEventListener('click', () => {
      $$('.picklist button').forEach((y) => y.setAttribute('aria-pressed', String(y === x)));
      $('#rwrap').innerHTML = receipt(b, b.payouts[+x.dataset.i]);
      if (innerWidth < 1024) $('#rwrap').scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    }));
    const pr = $('#print'); if (pr) pr.addEventListener('click', () => print());
  };

  /* ---------------- activity ---------------- */
  H.activity = async () => {
    const list = await api('/api/batches');
    if (!list.length) return show(noBatch());
    show('<section class="sheet"><h2>Batches</h2><div class="tablewrap"><table class="ledger"><caption class="vh">Batch history</caption><thead><tr><th scope="col">Batch</th><th scope="col">Uploaded</th><th scope="col" class="n">Recipients</th><th scope="col" class="n">USDC</th><th scope="col">Approved by</th><th scope="col">Status</th></tr></thead><tbody>' +
      list.map((b) => '<tr class="tall"><th scope="row" class="nm" data-k="name"><a class="link wrapany" href="' + url(next(b)[0], b.id) + '">' + esc(b.id) + '</a></th><td data-label="Uploaded">' + time(b.createdAt) + ', ' + esc(b.uploader) + '</td><td class="n" data-label="Recipients">' + b.recipients + '</td><td class="n" data-k="amt">' + (b.totalUSDC ? usdc(b.totalUSDC) : '–') + '</td><td data-label="Approved by">' + (b.approvedBy ? esc(b.approvedBy) : '–') + '</td><td data-k="mark">' + batchMark(b.status) + '</td></tr>').join('') +
      '</tbody></table></div></section>');
  };

  /* ---------------- settings ---------------- */
  H.settings = async () => {
    const [cfg, t, kyc] = await Promise.all([api('/api/config'), treasurySafe(), kycBlock()]);
    const kv = (rows) => '<dl class="kv">' + rows.map((x) => '<dt>' + x[0] + '</dt><dd>' + x[1] + '</dd>').join('') + '</dl>';
    show('<div class="setgrid"><section class="sheet"><h2>Signed in</h2>' + kv([['Name', esc(me.name)], ['Role', operator() ? 'Payout operator: uploads, quotes and runs' : 'Approver: approves or rejects']]) + '</section>' +
      '<section class="sheet"><h2>KYC by country</h2>' + kyc + '</section>' +
      '<section class="sheet"><h2>Treasury</h2>' + (t.error ? '<p class="rowerr">Treasury unavailable. ' + esc(t.error) + '</p>' : kv([['Address', '<code>' + esc(t.address) + '</code>'], ['Balance', usdc(t.balanceUSDC)], ['Network', esc(t.network)], ['Signing', 'Stellar testnet key held by the server. Fystack signing is not integrated.']])) + '</section>' +
      '<section class="sheet"><h2>Rules</h2>' + kv([['Approval', 'Every batch needs the approver, who did not upload it'], ['Threshold', 'Payouts above ' + amt(cfg.thresholdUSDC) + ' USDC are pointed out on review'], ['Treasury pays with', esc(cfg.sourceAsset)]]) + '</section></div>');
  };

  /* ---------------- help (public) ---------------- */
  H.help = () => {
    fetch('sample-payouts.csv').then((r) => (r.ok ? r.text() : Promise.reject())).then((t) => { $('#csvex').textContent = t; }, () => { $('#csvex').textContent = 'The sample file could not be loaded.'; });
    const D = { Queued: 'Waiting its turn. No money has moved.', Processing: 'The order exists and the transfer is being signed and verified. It is not sent a second time.', Settled: 'Gaian verified the Stellar transaction and reports the local payout complete (simulated in the sandbox).', Pending: 'Accepted, but not final yet.', Failed: 'The payout did not complete, and the reason is shown.', 'Needs review': 'A person has to check before anything is paid again: the price moved, or money may already have left.' };
    $('#stdefs').innerHTML = Object.keys(D).map((s) => '<div><dt>' + mark(s) + '</dt><dd>' + D[s] + '</dd></div>').join('');
    const links = $$('.helpnav a');
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) links.forEach((l) => l.setAttribute('aria-current', String(l.getAttribute('href') === '#' + e.target.id))); }), { rootMargin: '-20% 0px -70% 0px' });
    $$('.help section').forEach((s) => io.observe(s));
  };

  /* ---------------- connect wallet (public) ---------------- */
  H.signin = async () => {
    const list = $('#wallets'), err = $('#si-err');
    const bad = (m) => { err.textContent = m; err.classList.toggle('on', !!m); };
    if (new URLSearchParams(location.search).has('expired')) bad('Sign in to continue. Your session may have ended.');
    // Extensions inject themselves shortly after the page loads.
    await new Promise((r) => setTimeout(r, 300));
    const found = await Promise.all(PAWallets.map((w) => w.available().catch(() => false)));
    list.innerHTML = PAWallets.map((w, i) => '<li>' + (found[i] ? '<button type="button" class="btn' + (w.id === 'freighter' ? '' : ' btn--ghost') + '" data-w="' + w.id + '">Connect ' + w.name + '</button>'
      : '<a class="btn btn--ghost" href="' + w.install + '" target="_blank" rel="noopener noreferrer">Install ' + w.name + '</a>') + '</li>').join('');
    if (!found.some(Boolean)) bad('No supported wallet was found in this browser. Install one, then reload this page.');
    list.addEventListener('click', async (e) => {
      const btn = e.target.closest('button[data-w]');
      if (!btn) return;
      const wallet = PAWallets.find((w) => w.id === btn.dataset.w), buttons = $$('button', list), text = btn.textContent;
      bad(''); buttons.forEach((b) => { b.disabled = true; });
      try {
        btn.textContent = 'Waiting for ' + wallet.name + '…';
        const address = await wallet.connect();
        const c = await api('/api/auth/challenge', { address });
        btn.textContent = 'Sign the message in ' + wallet.name + '…';
        const user = await api('/api/auth/verify', { transaction: await wallet.sign(c.transaction, address) });
        try { localStorage.setItem('wp_wallet', wallet.id); } catch (x) { /* storage blocked */ }
        $('#franked').innerHTML = PA.postmarkSvg(user.isNew ? 'WELCOME' : 'SIGNED IN'); $('#letter').classList.add('sent'); say(user.isNew ? 'Account created' : 'Signed in');
        setTimeout(() => { location.href = 'dashboard.html'; }, reduce ? 0 : 780);
      } catch (x) {
        bad((x && x.message) || 'The wallet request was rejected or failed.');
        buttons.forEach((b) => { b.disabled = false; }); btn.textContent = text;
      }
    });
    // Back button restores this page from cache; show the form again.
    addEventListener('pageshow', (e) => { if (e.persisted) location.reload(); });
  };

  if (H[page]) {
    if (PA.me) PA.me.then((u) => { me = u; return H[page](); }).catch(fail);
    else H[page]();
  }
})();
