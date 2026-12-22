/*! Mendeez Engage tracking script. Async, non-blocking, no dependencies.
 *  <script async src="https://engage.mendeez.com/api/engage.js" data-key="pk_..."></script>
 *  API: engage.track(name, props) | engage.identify({email, phone, name, shopify_id}) | engage.registerPush(token)
 *
 *  Endpoints (relative to the script's own origin + /api, override with data-api="https://host/api"):
 *    POST /v1/track  GET /v1/popups  POST /v1/popup-events  POST /v1/forms/submit  POST /v1/push/subscribe
 *    GET /v1/livechat/config  POST /v1/livechat/start-or-send  GET /v1/livechat/messages   (live chat widget; off unless LIVECHAT_ENABLED=true on the server)
 *  Bodies are sent as text/plain (JSON string) so the browser never needs a CORS pre-flight, using
 *  navigator.sendBeacon when the page is closing and fetch({keepalive:true}) otherwise.
 *  Every visitor gets a random anonymous id (localStorage, 1st-party). When identify() is called (form, login, pop-up)
 *  the server stitches all earlier events of that anonymous id onto the customer profile.
 */
(function (w, d) {
  'use strict';
  if (w.engage && w.engage._loaded) return;
  var s = d.currentScript || d.querySelector('script[src*="engage.js"]');
  var KEY = s && s.getAttribute('data-key');
  if (!KEY) return;
  // script is served from <app>/api/engage.js, so the API base is the script URL without "/engage.js"
  var API = (s.getAttribute('data-api') || s.src.replace(/\/engage\.js.*$/, '')).replace(/\/$/, '');
  var MAX_QUEUE = 200, BATCH = 50;
  var q = [], timer = null, ls = null, ss = null, mem = {}, identity = null, failures = 0;
  try { ls = w.localStorage; } catch (e) {}
  try { ss = w.sessionStorage; } catch (e) {}

  function rid() {
    try { if (w.crypto && w.crypto.randomUUID) return w.crypto.randomUUID(); } catch (e) {}
    return Math.random().toString(36).slice(2, 10) + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  // storage with an in-memory fallback (private mode, blocked storage): tracking keeps working for the page view
  function get(k, store) { try { var v = (store === undefined ? ls : store).getItem(k); return v === null ? (mem[k] || null) : v; } catch (e) { return mem[k] || null; } }
  function set(k, v, store) { mem[k] = String(v); try { (store === undefined ? ls : store).setItem(k, v); } catch (e) {} }
  var anon = get('_mdz_aid') || (function () { var id = rid(); set('_mdz_aid', id); return id; })();
  var sess = get('_mdz_sid', ss) || (function () { var id = rid(); set('_mdz_sid', id, ss); return id; })();
  var device = /Mobi|Android|iPhone/i.test(navigator.userAgent) ? 'mobile' : 'desktop';
  var params = new URLSearchParams(location.search);
  var utm = {};
  ['utm_source', 'utm_medium', 'utm_campaign'].forEach(function (k) { if (params.get(k)) utm[k] = params.get(k); });
  if (Object.keys(utm).length) set('_mdz_utm', JSON.stringify(utm), ss); else try { utm = JSON.parse(get('_mdz_utm', ss) || '{}'); } catch (e) {}
  var source = utm.utm_source || (function () { try { return d.referrer ? new URL(d.referrer).hostname : 'direct'; } catch (e) { return 'direct'; } })();

  // Non-blocking transport. Returns true when the browser accepted the request (beacon queued or fetch started).
  function send(path, body, beacon, onFail) {
    var json = JSON.stringify(body);
    try {
      if (beacon && navigator.sendBeacon && navigator.sendBeacon(API + path, new Blob([json], { type: 'text/plain' }))) return;
      fetch(API + path, { method: 'POST', body: json, keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'text/plain' } })
        .then(function (r) { if (r.ok) failures = 0; else if (r.status >= 500 && onFail) onFail(); })
        .catch(function () { if (onFail) onFail(); });
    } catch (e) { if (onFail) onFail(); }
  }
  function flush(beacon) {
    if (!q.length && !identity) return;
    var evs = q.splice(0, BATCH), idn = identity;
    identity = null;
    var body = { key: KEY, anonymous_id: anon, session_id: sess, events: evs, identify: idn || undefined,
      context: { url: location.href, referrer: d.referrer, device: device, utm: utm, ua: navigator.userAgent } };
    // On a network/5xx failure put the events back once; each event carries an id so the server de-duplicates retries.
    send('/v1/track', body, beacon, function () {
      if (++failures > 3) return; // stop retrying on a dead endpoint; never loop
      q = evs.concat(q).slice(0, MAX_QUEUE); if (idn && !identity) identity = idn;
      clearTimeout(timer); timer = setTimeout(flush, 5000 * failures);
    });
    if (q.length) { clearTimeout(timer); timer = setTimeout(flush, 300); }
  }
  function track(name, props, url) {
    if (!name) return;
    if (q.length >= MAX_QUEUE) q.shift();
    q.push({ id: rid(), name: name, ts: Date.now(), properties: props || {}, url: url || location.href });
    clearTimeout(timer);
    if (q.length >= 20) flush(); else timer = setTimeout(flush, 1500);
  }
  // identify: the visitor becomes known; the server attaches the earlier anonymous activity to the profile
  function identify(p) {
    if (p && (p.email || p.phone || p.shopify_id)) {
      identity = p; set('_mdz_known', '1');
      clearTimeout(timer); timer = setTimeout(flush, 300);
    }
  }

  // ---- Shopify context
  var meta = (w.ShopifyAnalytics && w.ShopifyAnalytics.meta) || w.meta || {};
  var page = location.pathname;
  var pageType = (meta.page && meta.page.pageType) || (page === '/' ? 'home' : /^\/products\//.test(page) ? 'product' : /^\/collections\//.test(page) ? 'collection' : /^\/cart/.test(page) ? 'cart' : /^\/search/.test(page) ? 'search' : 'other');
  var cid = (meta.page && meta.page.customerId) || (w.__st && w.__st.cid);
  if (cid) identify({ shopify_id: String(cid) });

  track('Page Viewed', { page_type: pageType, traffic_source: source, device: device, title: d.title });
  if (pageType === 'product') {
    var pm = meta.product || {};
    var v = (pm.variants && pm.variants[0]) || {};
    track('Product Viewed', { product_id: String(pm.id || (w.__st && w.__st.rid) || ''), variant: v.public_title || v.name || null, category: pm.type || null,
      collection: (page.match(/\/collections\/([^/]+)/) || [])[1] || null, price: v.price ? v.price / 100 : null, handle: (page.match(/\/products\/([^/?]+)/) || [])[1] });
  }
  if (pageType === 'collection') track('Collection Viewed', { collection: (page.match(/\/collections\/([^/?]+)/) || [])[1] });
  if (pageType === 'search') track('Searched', { search_term: params.get('q'), results: d.querySelectorAll('[data-product-id], .product-card, .grid__item').length });

  // ---- cart events: watch Shopify's cart endpoints without blocking them
  function cartTotal(cb) { fetch('/cart.js').then(function (r) { return r.json(); }).then(cb).catch(function () { cb(null); }); }
  var ofetch = w.fetch;
  w.fetch = function (input) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var p = ofetch.apply(this, arguments);
    if (/\/cart\/(add|change|update)/.test(url)) p.then(function () { cartEvent(url); }).catch(function () {});
    return p;
  };
  function cartEvent(url) {
    cartTotal(function (c) {
      if (!c) return;
      var last = {}; try { last = JSON.parse(get('_mdz_cart') || '{"n":0}'); } catch (e) { last = { n: 0 }; }
      var n = c.item_count, added = n > (last.n || 0);
      set('_mdz_cart', JSON.stringify({ n: n }));
      var it = c.items && c.items[0] || {};
      track(added ? 'Added to Cart' : 'Removed from Cart', { product_id: String(it.product_id || ''), variant: it.variant_title, quantity: Math.abs(n - (last.n || 0)) || 1,
        price: it.price ? it.price / 100 : null, cart_total: c.total_price / 100, category: it.product_type });
      if (added) d.dispatchEvent(new CustomEvent('engage:addtocart'));
    });
  }
  d.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[name="checkout"], a[href^="/checkout"]');
    if (t) cartTotal(function (c) { track('Checkout Started', { cart_total: c ? c.total_price / 100 : null, items: c ? c.items.map(function (i) { return { product_id: i.product_id, quantity: i.quantity, price: i.price / 100 }; }) : [] }); flush(true); });
  }, true);

  // ---- identify on forms (newsletter, account, contact): the visitor becomes known, earlier activity is stitched
  d.addEventListener('submit', function (e) {
    var f = e.target; if (!f || !f.querySelector || f.hasAttribute('data-engage-form')) return;
    var em = f.querySelector('input[type=email], input[name*="email" i]'), ph = f.querySelector('input[type=tel], input[name*="phone" i]');
    var nm = f.querySelector('input[name*="first_name" i], input[name="name"]');
    if ((em && em.value) || (ph && ph.value)) { identify({ email: em && em.value, phone: ph && ph.value, name: nm && nm.value }); track('Signed Up', { source: 'form' }); flush(true); }
  }, true);

  // ---- pop-ups (loaded after the page is idle; nothing runs when no pop-up is live)
  function idle(fn) { (w.requestIdleCallback || function (f) { setTimeout(f, 2000); })(fn); }
  idle(function () {
    fetch(API + '/v1/popups?key=' + encodeURIComponent(KEY) + '&anon=' + encodeURIComponent(anon), { credentials: 'omit' }).then(function (r) { return r.json(); }).then(function (j) { (j.popups || []).forEach(setupPopup); }).catch(function () {});
  });
  function setupPopup(p) {
    var k = '_mdz_pop_' + p.id, st = {}; try { st = JSON.parse(get(k) || '{"shown":0,"closed":0}'); } catch (e) { st = { shown: 0, closed: 0 }; }
    var tg = p.triggers || {}, vis = p.visitors || {};
    if (st.signed) return;
    if (p.pages && p.pages.length && p.pages[0] !== 'all' && !p.pages.some(function (x) { return x === pageType || (x.charAt(0) === '/' && page.indexOf(x) === 0); })) return;
    if (vis.device && vis.device !== 'all' && vis.device !== device) return;
    if (vis.type === 'new' && get('_mdz_seen')) return; if (vis.type === 'returning' && !get('_mdz_seen')) return;
    if (vis.source && source.indexOf(vis.source) < 0) return;
    var fq = p.frequency || { mode: 'once_visitor' };
    if (fq.mode === 'once_visitor' && st.shown) return;
    if (fq.mode === 'once_session' && get(k + '_s', ss)) return;
    if (fq.mode === 'every_days' && st.last && Date.now() - st.last < fq.days * 864e5) return;
    if (p.max_closes && st.closed >= p.max_closes) return;
    var fired = false;
    function show() { if (fired) return; fired = true; render(p, st, k); }
    if (tg.on === 'arrival') show();
    else if (tg.on === 'delay') setTimeout(show, (tg.seconds || 5) * 1000);
    else if (tg.on === 'scroll') w.addEventListener('scroll', function f() { if ((w.scrollY + w.innerHeight) / d.body.scrollHeight * 100 >= (tg.percent || 50)) { w.removeEventListener('scroll', f); show(); } }, { passive: true });
    else if (tg.on === 'exit_intent') { d.addEventListener('mouseout', function f(e) { if (e.clientY <= 0) { d.removeEventListener('mouseout', f); show(); } }); if (device === 'mobile') w.addEventListener('popstate', show); }
    else if (tg.on === 'pages_viewed') { var n = +(get('_mdz_pv', ss) || 0) + 1; set('_mdz_pv', n, ss); if (n >= (tg.count || 3)) show(); }
    else if (tg.on === 'add_to_cart') d.addEventListener('engage:addtocart', show);
  }
  function render(p, st, k) {
    var box = d.createElement('div'), fmt = p.format || 'center';
    var pos = { center: 'top:50%;left:50%;transform:translate(-50%,-50%);max-width:92vw', full: 'inset:0', slide: 'bottom:16px;right:16px;max-width:92vw', top: 'top:0;left:0;right:0', bottom: 'bottom:0;left:0;right:0', teaser: 'bottom:16px;left:16px' }[fmt] || '';
    box.setAttribute('role', 'dialog');
    box.style.cssText = 'position:fixed;z-index:2147483000;background:#fff;box-shadow:0 8px 40px rgba(0,0,0,.25);' + pos;
    box.innerHTML = '<button aria-label="Close" data-x style="position:absolute;top:6px;right:10px;border:0;background:none;font-size:22px;cursor:pointer">&times;</button>' + (p.html || '');
    d.body.appendChild(box);
    d.dispatchEvent(new CustomEvent('engage:popup', { detail: { box: box, open: true } }));
    st.shown++; st.last = Date.now(); set(k, JSON.stringify(st)); set(k + '_s', '1', ss);
    var ev = function (type) { send('/v1/popup-events', { key: KEY, anonymous_id: anon, events: [{ campaign_id: p.id, type: type, url: location.href }] }, true); };
    ev('impression');
    box.addEventListener('click', function (e) {
      if (e.target.hasAttribute('data-x')) { st.closed++; set(k, JSON.stringify(st)); box.remove(); d.dispatchEvent(new CustomEvent('engage:popup', { detail: { box: box, open: false } })); ev('close'); }
      else if (e.target.closest('a,button[data-cta]')) ev('click');
    });
    var form = box.querySelector('[data-engage-form]');
    if (form) form.addEventListener('submit', function (e) {
      e.preventDefault();
      var f = {}, c = {}; new FormData(form).forEach(function (v, n) { if (n.indexOf('consent_') === 0) c[n.slice(8)] = true; else f[n] = v; });
      fetch(API + '/v1/forms/submit', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ key: KEY, anonymous_id: anon, campaign_id: p.id, source: 'pop-up', fields: f, consents: c }) })
        .then(function (r) { return r.json(); }).then(function (j) {
          if (!j.ok) { var m = box.querySelector('[data-error]'); if (m) m.textContent = j.error || 'Please check your details'; return; }
          st.signed = true; set(k, JSON.stringify(st)); identify({ email: f.email, phone: f.phone });
          box.querySelector('[data-engage-body]').innerHTML = (p.success_html || '<p>Thank you!</p>').replace('{{code}}', j.discount_code || '');
        }).catch(function () {});
    });
  }

  // ---- live chat widget (only when the server says it is switched on; nothing is added to the page otherwise)
  // Shadow DOM keeps the store theme's CSS out. Accessible: labelled launcher button, dialog with focus management, Escape closes,
  // polite live region for new messages, dir="auto" on every message (Urdu / RTL), no animation under prefers-reduced-motion.
  function chatWidget() {
    var CHAT_MAX = 1000, host = null, root, btn, dot, panel, logEl, form, ta, details, errEl, sendBtn, open = false, poll = null, last = null;
    var seen = {}, mine = {}, started = get('_mdz_chat') === '1', unseen = false, popups = [];
    var CSS = ':host{all:initial}*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,"Noto Nastaliq Urdu",sans-serif}' +
      '.btn{position:fixed;right:16px;bottom:16px;z-index:2147482000;width:56px;height:56px;border-radius:50%;border:0;background:#2558c7;color:#fff;cursor:pointer;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(15,23,42,.3)}' +
      '.btn:hover{background:#1f4ba8}.btn:focus-visible,.x:focus-visible,.send:focus-visible,textarea:focus-visible,input:focus-visible,summary:focus-visible{outline:3px solid #93b4f5;outline-offset:2px}' +
      '.dot{position:absolute;top:6px;right:6px;width:12px;height:12px;border-radius:50%;background:#dc2626;border:2px solid #fff}.dot[hidden]{display:none}' +
      '.panel{position:fixed;right:16px;bottom:84px;z-index:2147482000;width:340px;max-width:calc(100vw - 32px);height:460px;max-height:calc(100vh - 110px);background:#fff;color:#0f172a;border:1px solid #cbd5e1;border-radius:12px;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 8px 30px rgba(15,23,42,.25)}.panel[hidden]{display:none}' +
      '.hd{background:#2558c7;color:#fff;padding:12px 14px;display:flex;align-items:center;justify-content:space-between;gap:8px}.hd strong{font-size:15px}.hd small{display:block;font-size:12px;opacity:.9}' +
      '.x{background:transparent;border:0;color:#fff;font-size:24px;line-height:1;cursor:pointer;padding:2px 8px;border-radius:6px}.x:hover{background:rgba(255,255,255,.18)}' +
      '.log{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:#f8fafc}' +
      '.m{max-width:82%;padding:8px 11px;border-radius:12px;font-size:14px;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere}.m.v{align-self:flex-end;background:#2558c7;color:#fff;border-bottom-right-radius:4px}.m.a{align-self:flex-start;background:#e2e8f0;color:#0f172a;border-bottom-left-radius:4px}.m.f{opacity:.65}' +
      '.hint{font-size:13px;color:#475569;text-align:center;padding:6px 4px}' +
      'form{border-top:1px solid #cbd5e1;padding:10px;background:#fff;display:flex;flex-direction:column;gap:8px}details{font-size:13px;color:#334155}summary{cursor:pointer}' +
      'details input{width:100%;margin-top:6px;padding:7px 9px;border:1px solid #94a3b8;border-radius:8px;font-size:14px}.row{display:flex;gap:8px;align-items:flex-end}' +
      'textarea{flex:1;resize:none;height:44px;padding:8px 10px;border:1px solid #94a3b8;border-radius:8px;font-size:14px;color:#0f172a;background:#fff}' +
      '.send{background:#2558c7;color:#fff;border:0;border-radius:8px;padding:0 14px;height:44px;font-size:14px;cursor:pointer}.send:hover{background:#1f4ba8}.send[disabled]{opacity:.6;cursor:default}' +
      '.err{font-size:12px;color:#b91c1c;min-height:0}.err:empty{display:none}.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}' +
      '@media (prefers-reduced-motion:no-preference){.btn{transition:background-color .15s}.m{animation:in .15s ease-out}@keyframes in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}}' +
      '@media (max-width:480px){.panel{right:8px;left:8px;width:auto;max-width:none;bottom:80px}}';
    function el(tag, cls, text) { var n = d.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; }
    function mount() {
      if (host) return;
      host = el('div'); root = host.attachShadow({ mode: 'open' });
      var st = el('style'); st.textContent = CSS; root.appendChild(st);
      btn = el('button', 'btn'); btn.type = 'button'; btn.setAttribute('aria-label', 'Chat with us'); btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', 'mdz-chat-panel');
      btn.innerHTML = '<svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>';
      dot = el('span', 'dot'); dot.hidden = true; btn.appendChild(dot);
      panel = el('div', 'panel'); panel.id = 'mdz-chat-panel'; panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Chat with us'); panel.hidden = true;
      var hd = el('div', 'hd'), t = el('div'); t.appendChild(el('strong', '', 'Chat with us')); t.appendChild(el('small', '', 'We usually reply within a few minutes'));
      var x = el('button', 'x', '\u00d7'); x.type = 'button'; x.setAttribute('aria-label', 'Close chat');
      hd.appendChild(t); hd.appendChild(x);
      logEl = el('div', 'log'); logEl.setAttribute('role', 'log'); logEl.setAttribute('aria-live', 'polite'); logEl.setAttribute('aria-label', 'Chat messages');
      form = el('form'); form.setAttribute('aria-label', 'Send a message');
      details = el('details'); details.appendChild(el('summary', '', 'Your details (optional)'));
      [['name', 'Name', 'text', 'name'], ['phone', 'Phone number', 'tel', 'tel'], ['email', 'Email', 'email', 'email']].forEach(function (f) {
        var i = el('input'); i.name = f[0]; i.type = f[2]; i.placeholder = f[1]; i.autocomplete = f[3]; i.maxLength = f[0] === 'email' ? 320 : 100; i.setAttribute('aria-label', f[1]); details.appendChild(i);
      });
      var row = el('div', 'row'); ta = el('textarea'); ta.setAttribute('aria-label', 'Your message'); ta.setAttribute('dir', 'auto'); ta.maxLength = CHAT_MAX; ta.placeholder = 'Type your message';
      sendBtn = el('button', 'send', 'Send'); sendBtn.type = 'submit';
      row.appendChild(ta); row.appendChild(sendBtn);
      errEl = el('div', 'err'); errEl.setAttribute('role', 'alert');
      form.appendChild(details); form.appendChild(row); form.appendChild(errEl);
      panel.appendChild(hd); panel.appendChild(logEl); panel.appendChild(form);
      root.appendChild(btn); root.appendChild(panel); d.body.appendChild(host);
      btn.addEventListener('click', function () { toggle(!open); });
      x.addEventListener('click', function () { toggle(false); });
      panel.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.stopPropagation(); toggle(false); } });
      ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); form.requestSubmit ? form.requestSubmit() : sendMsg(); } });
      form.addEventListener('submit', function (e) { e.preventDefault(); sendMsg(); });
      if (started) details.hidden = true;
      logEl.appendChild(el('p', 'hint', 'Hi! Ask us anything about your order or our products.'));
      d.addEventListener('engage:popup', function (e) { var b = e.detail && e.detail.box; if (!b) return; popups = popups.filter(function (p) { return p !== b; }); if (e.detail.open) popups.push(b); avoid(); });
      w.addEventListener('resize', avoid);
      if (started) startPolling();
    }
    // keep clear of a visible pop-up in the bottom-right corner: the launcher (and panel) move up above it
    function avoid() {
      var lift = 0;
      popups.forEach(function (b) { if (!b.isConnected) return; var r = b.getBoundingClientRect(); if (r.width && r.right > w.innerWidth - 80 && r.bottom > w.innerHeight - 80 && r.top > 0 && r.height < w.innerHeight * 0.6) lift = Math.max(lift, w.innerHeight - r.top + 12); });
      btn.style.bottom = (16 + lift) + 'px'; panel.style.bottom = (84 + lift) + 'px';
    }
    function bubble(m) {
      if (seen[m.id]) return; seen[m.id] = 1;
      if (m.cid && mine[m.cid]) { mine[m.cid].classList.remove('f'); delete mine[m.cid]; last = m.at; return; }
      var b = el('div', 'm ' + (m.from === 'agent' ? 'a' : 'v'), m.text); b.setAttribute('dir', 'auto');
      if (m.from === 'agent' && !open) { unseen = true; dot.hidden = false; }
      logEl.appendChild(b); logEl.scrollTop = logEl.scrollHeight; last = m.at;
    }
    function fetchMsgs() {
      if (d.visibilityState === 'hidden') return;
      var u = API + '/v1/livechat/messages?key=' + encodeURIComponent(KEY) + '&anon=' + encodeURIComponent(anon) + (last ? '&since=' + encodeURIComponent(last) : '');
      fetch(u, { credentials: 'omit' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j && j.messages) { var h = logEl.querySelector('.hint'); if (h && j.messages.length) h.remove(); j.messages.forEach(bubble); } }).catch(function () {});
    }
    // 5 s while the chat is open, 30 s in the background (only to show the "new reply" dot)
    function startPolling() { stopPolling(); fetchMsgs(); poll = setInterval(fetchMsgs, open ? 5000 : 30000); }
    function stopPolling() { if (poll) { clearInterval(poll); poll = null; } }
    function toggle(v) {
      open = v; panel.hidden = !v; btn.setAttribute('aria-expanded', v ? 'true' : 'false');
      if (v) { unseen = false; dot.hidden = true; if (started) startPolling(); avoid(); setTimeout(function () { (started || !details.open ? ta : details.querySelector('input')).focus(); }, 0); }
      else { if (started) startPolling(); btn.focus(); }
    }
    function sendMsg() {
      var text = ta.value.trim(); if (!text || sendBtn.disabled) return;
      var cid = rid(), body = { key: KEY, anonymous_id: anon, text: text, client_id: cid, page_url: location.href };
      if (!started) ['name', 'phone', 'email'].forEach(function (k) { var v = details.querySelector('[name=' + k + ']').value.trim(); if (v) body[k] = v; });
      var b = el('div', 'm v f', text); b.setAttribute('dir', 'auto'); logEl.appendChild(b); logEl.scrollTop = logEl.scrollHeight;
      var h = logEl.querySelector('.hint'); if (h) h.remove();
      mine[cid] = b; ta.value = ''; errEl.textContent = ''; sendBtn.disabled = true;
      fetch(API + '/v1/livechat/start-or-send', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(body) })
        .then(function (r) { sendBtn.disabled = false; if (r.ok) { b.classList.remove('f'); if (!started) { started = true; set('_mdz_chat', '1'); details.hidden = true; startPolling(); } return; } throw new Error(String(r.status)); })
        .catch(function (e) { sendBtn.disabled = false; b.remove(); delete mine[cid]; ta.value = text; errEl.textContent = e && e.message === '429' ? 'Please wait a moment before sending again.' : 'Could not send your message. Please try again.'; });
    }
    mount();
    return { open: function () { toggle(true); } };
  }
  var chat = null;
  idle(function () {
    fetch(API + '/v1/livechat/config?key=' + encodeURIComponent(KEY), { credentials: 'omit' }).then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { if (j && j.enabled) chat = chatWidget(); }).catch(function () {});
  });
  set('_mdz_seen', '1');

  w.addEventListener('pagehide', function () { flush(true); });
  d.addEventListener('visibilitychange', function () { if (d.visibilityState === 'hidden') flush(true); });
  w.engage = { _loaded: true, track: track, identify: identify, openChat: function () { if (chat) chat.open(); }, registerPush: function (token) { send('/v1/push/subscribe', { key: KEY, anonymous_id: anon, token: token, browser: navigator.userAgent.slice(0, 60), device: device }); } };
})(window, document);
