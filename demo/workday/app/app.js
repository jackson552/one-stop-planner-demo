// One Stop Planner, Workday edition (demo copy of extension/app/app.js): degree progress, classes and registration
// all come from Workday, and registering happens right here.
(function () {
  const CL = window.OneStopCourseList;
  const $main = document.getElementById('main');
  const $fresh = document.getElementById('freshness');
  // Demo: nothing links out to other systems.
  const LINKS = { runAudit: '#', auditList: '#', banner: '#', requests: '#', courselist: '#', register: '#' };
  const S = { manual: {}, manualEdit: null, manualDraft: null, attrOpen: new Set(), view: 'audit', audits: {}, banner: null, overrides: {}, timeTickets: {}, declared: [], lastAudit: null, selected: null, open: new Set(), course: null, sections: {}, details: {}, filter: 'all', term: null,
    // term: whose offerings the audit marks (the registration term until the student picks another). regPick: the
    // term the Registration tab shows (one of the open terms; the registration term until picked).
    regPick: null,
    // Long course-option lists the student expanded (Show all).
    optAll: new Set(),
    // Workday demo: the first sync (booting), a later sync, when it last finished, the audit as shown, and course
    // descriptions being loaded.
    booting: true, syncing: true, syncedAt: null, lastA: null, detailsLoading: new Set() };

  // Recent errors on this page, for the diagnostic report.
  const ERRORS = [];
  window.addEventListener('error', (e) => ERRORS.push(`${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})`));
  window.addEventListener('unhandledrejection', (e) => ERRORS.push(`Unhandled: ${e.reason?.message || e.reason}`));

  // ───────── daily reminder ─────────
  // Once a day, a notice drops down asking the student to run a new audit: grades, advisor exceptions and other
  // changes reach the planner only through a newly run and opened audit. Not shown when the audit on screen was
  // already saved today; "Got it" or "Run new audit" hides it until tomorrow.
  const $reminder = Object.assign(document.createElement('div'), { className: 'daily-reminder', hidden: true });
  $reminder.setAttribute('role', 'status');
  $main.before($reminder);
  const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local time
  async function updateDailyReminder() {
    const a = current()?.a;
    const { auditReminderDay } = await chrome.storage.local.get('auditReminderDay');
    const savedToday = a?.capturedAt && new Date(a.capturedAt).toLocaleDateString('en-CA') === today();
    if (true || !a || savedToday || auditReminderDay === today()) { $reminder.hidden = true; $reminder.classList.remove('show'); return; }
    if (!$reminder.hidden) return;
    $reminder.innerHTML = `${icon('refresh')}<div class="dr-body"><b>Run a new audit to update your information</b>
        <span>The planner shows the audit you last opened, saved ${esc(ago(a.capturedAt))}. New grades and advisor exceptions appear here as soon as they're in Workday.</span></div>
      <a class="btn sm primary" href="${LINKS.runAudit}"  data-act="reminder-done">Run new audit</a>
      <button class="btn sm ghost" data-act="reminder-done">Got it</button>`;
    $reminder.hidden = false;
    setTimeout(() => $reminder.classList.add('show'), 30); // after layout, so it slides down
  }

  // ───────── helpers ─────────
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PATHS = {
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
    alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4.5"/><circle cx="12" cy="17.5" r=".6" fill="currentColor"/>',
    info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5"/><circle cx="12" cy="8" r=".6" fill="currentColor"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>', lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 018 0v3"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 00-1-1H5a1 1 0 00-1 1v10a1 1 0 001 1h3"/>',
    refresh: '<path d="M20 11a8 8 0 10-2.3 5.7M20 4v7h-7"/>', swap: '<path d="M7 7h12l-3-3M17 17H5l3 3"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>',
    book: '<path d="M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5z"/><path d="M4 20.5A2.5 2.5 0 016.5 18H20v3H6.5"/>',
    send: '<path d="M4 12l16-8-6 16-2.5-6.5z"/>',
    calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
    pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  };
  const icon = (n, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${PATHS[n] || ''}</svg>`;
  const ST = {
    complete: { cls: 'st-done', label: 'Complete', icon: 'check' },
    inProgress: { cls: 'st-ip', label: 'In progress', icon: 'clock' },
    notMet: { cls: 'st-open', label: 'Still needed', icon: 'alert' },
    planned: { cls: 'st-plan', label: 'Planned', icon: 'calendar' },
    manual: { cls: 'st-manual', label: 'Manually added', icon: 'pencil' },
    info: { cls: 'st-info', label: 'Info', icon: 'info' },
  };
  const dot = (s) => `<span class="sdot ${ST[s]?.cls || ''}" title="${ST[s]?.label || ''}">${icon(ST[s]?.icon || 'info')}</span>`;
  const pill = (s) => (s === 'info' ? '' : `<span class="pill ${ST[s].cls}">${icon(ST[s].icon)}${ST[s].label}</span>`);
  const ago = (iso) => {
    if (!iso) return 'never';
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} hr ago` : `${Math.round(m / 1440)} days ago`;
  };
  // Online / hybrid tag from the section's delivery mode.
  const modeTag = (s) => (s?.modeShort ? ` <span class="tag mode ${s.mode}" title="${esc(s.modeLabel || s.modeShort)}">${esc(s.modeShort)}</span>` : '');
  const fmtTime = (m) => `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')}${m >= 720 ? 'p' : 'a'}`;
  // A short notice in the corner. action: { label, act, ...data attributes } adds a link that goes there, e.g.
  // { label: 'View schedule', act: 'goto', v: 'register', target: 'reg-schedule' }.
  function toast(msg, action = null, kind = 'ok') {
    if (action?.act === 'goto' && action.v === S.view && !action.target && (action.v !== 'planner' || !action.tab || action.tab === window.PlannerView.currentTab())) action = null;
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    const data = action ? Object.entries(action).filter(([k]) => k !== 'label').map(([k, v]) => ` data-${k}="${esc(v)}"`).join('') : '';
    el.innerHTML = `${icon(kind === 'warn' ? 'alert' : 'check')}<span>${esc(msg)}</span>${action ? `<button class="toast-act"${data}>${esc(action.label)}</button>` : ''}`;
    document.getElementById('toasts').appendChild(el);
    // It stays while the pointer is on it, so its link can be clicked.
    const ms = action ? 7000 : 3800;
    let t1, t2;
    const arm = () => { t1 = setTimeout(() => el.classList.add('out'), ms - 400); t2 = setTimeout(() => el.remove(), ms); };
    el.addEventListener('mouseenter', () => { clearTimeout(t1); clearTimeout(t2); el.classList.remove('out'); });
    el.addEventListener('mouseleave', arm);
    arm();
  }
  // Workday takes a moment to answer; the demo waits about as long.
  const lag = (min, max) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));
  // While Workday works on a request (register, drop, override), the button that started it shows a spinner and
  // can't be clicked again, even when the page redraws in the meantime.
  const PENDING = new Map();
  const pendingKey = (d) => [d.act || d.pact, d.code || '', d.crn || '', d.term || ''].join('|');
  function markPending() {
    if (!PENDING.size) return;
    for (const el of document.querySelectorAll('[data-act], [data-pact]')) {
      const label = PENDING.get(pendingKey(el.dataset));
      if (label == null || el.classList.contains('busy')) continue;
      el.classList.add('busy'); el.disabled = true; el.setAttribute('aria-busy', 'true');
      el.innerHTML = `<span class="spinner" aria-hidden="true"></span>${esc(label)}`;
    }
  }
  async function busy(el, label, fn) {
    const k = pendingKey(el.dataset);
    if (PENDING.has(k)) return null;
    PENDING.set(k, label);
    markPending();
    try { return await fn(); } finally { PENDING.delete(k); softRender(); }
  }
  window.WdBusy = { run: busy };

  // ───────── data ─────────
  // Data saved by older versions is brought up to date once (the background script normally already did this).
  let migrated = null;
  async function load() {
    migrated ||= window.OneStopMigrate.run(chrome.storage.local)
      .then((r) => r?.problems?.forEach((p) => ERRORS.push(`Upgrade: ${p}`)))
      .catch((e) => ERRORS.push(`Upgrade failed: ${e.message}`));
    await migrated;
    const d = await chrome.storage.local.get(['audits', 'lastAudit', 'banner', 'declaredPrograms', 'selectedAudit', 'overrideRequests', 'timeTickets', 'manual']);
    S.manual = d.manual || {};
    Object.assign(S, { audits: d.audits || {}, banner: d.banner || null, overrides: d.overrideRequests || {}, timeTickets: d.timeTickets || {}, declared: d.declaredPrograms || [], lastAudit: d.lastAudit || null });
    // Recompute progress with the current rules so audits saved by older versions stay accurate.
    for (const [k, raw] of Object.entries(S.audits)) {
      const a = JSON.parse(JSON.stringify(raw));
      a.summary = window.OneStopAuditParser.summarize(a.requirements, (a.current || []).reduce((t, c) => t + (c.credits || 0), 0));
      S.audits[k] = a;
    }
    S.selected = d.selectedAudit && S.audits[d.selectedAudit] ? d.selectedAudit : null;
    softRender();
    refreshOfferings();
    updateDailyReminder();
  }
  // Re-render for background updates (data loads, storage changes). If the student is typing in a text box, wait
  // until they leave it so their text isn't wiped. Dropdowns don't wait: picking a section must redraw right away.
  let renderPending = false;
  function softRender() {
    const el = document.activeElement;
    if (el && $main.contains(el) && el.matches('input:not([type=checkbox]):not([type=radio]):not([type=number]), textarea')) { renderPending = true; return; }
    render();
  }
  document.addEventListener('focusout', () => setTimeout(() => { if (renderPending) { renderPending = false; softRender(); } }, 0));
  // Check next term's offerings for what the current audit needs: a few subjects, or the whole term.
  function refreshOfferings(force = false) {
    if (!S.term) return;
    const a = current()?.a;
    window.OneStopOfferings.refresh(S.term, { force, subjects: a ? window.OneStopOfferings.subjectsFor(a) : null });
  }
  window.addEventListener('onestop-overrides', () => load());
  window.addEventListener('onestop-registered', () => setTimeout(softRender, 50));
  chrome.storage.onChanged.addListener((changes, area) => {
    // The planner re-renders itself for its own keys; reload for new progress or registration status.
    if (area === 'local' && ['audits', 'banner', 'declaredPrograms', 'overrideRequests', 'timeTickets', 'manual'].some((k) => k in changes)) load();
  });

  // Manual notes belong to a program and catalog, so a what-if of your own program shows the same notes.
  const notesKey = (key) => String(key).replace(/\|whatif$/, '');
  const isDeclared = (a) => a.auditType === 'whatif' ? false : a.auditType === 'declared' ? true : (S.declared.length ? S.declared.some((p) => p.code === a.header.programCode && p.catalogYear === a.header.catalogYear) : null);
  function auditEntries() {
    return Object.entries(S.audits).map(([key, a]) => ({ key, a, declared: isDeclared(a) }))
      .sort((x, y) => (y.declared === true) - (x.declared === true) || Date.parse(y.a.capturedAt) - Date.parse(x.a.capturedAt));
  }
  function current() {
    if (S.selected) return { key: S.selected, a: S.audits[S.selected] };
    const list = auditEntries();
    return list.find((e) => e.declared) || list.find((e) => e.key === S.lastAudit) || list[0] || null;
  }
  const taken = (a) => {
    const m = new Map([...a.transcript, ...(a.current || [])].filter((c) => !c.excluded).map((c) => [c.code, c]));
    return m;
  };

  // ───────── render ─────────
  // Horizontal scrollers marked data-keep-scroll (the roadmap) keep their position across re-renders, so adding a
  // course doesn't jump the view back to the first semester.
  function render() {
    const kept = [...$main.querySelectorAll('[data-keep-scroll]')].map((el) => [el.dataset.keepScroll, el.scrollLeft]);
    draw();
    for (const [k, x] of kept) { const el = $main.querySelector(`[data-keep-scroll="${k}"]`); if (el) el.scrollLeft = x; }
    const rm = $main.querySelector('[data-keep-scroll="roadmap"]');
    if (rm && !kept.some(([k]) => k === 'roadmap')) {
      const col = rm.querySelector('.rm-col.current, .rm-col.future');
      if (col) rm.scrollLeft = Math.max(0, col.offsetLeft - rm.querySelector('.roadmap').offsetLeft - 8);
    }
    markPending();
  }
  // The audit as shown: classes registered for next semester count as In progress (registered.js), the rest of the
  // plan goes on top as Planned, then the student's own "covered" notes (counted separately as Manually added).
  function auditView(cur) {
    const P = window.PlannerView;
    P.watchRegistrations();
    const tagOpts = tagOptions(cur.a);
    // Every open term (Winter, Spring, Summer), oldest first, so a course registered twice counts once.
    let base = cur.a;
    const plan = P.getPlan(), terms = { ...plan.terms };
    for (const term of P.liveTerms()) {
      const regs = P.registered(term);
      if (!regs) continue;
      base = window.WdRegistered.apply(base, regs, term, { creditsFor: P.creditsFor, titleFor: P.titleFor, tagOpts: base === cur.a ? tagOpts : tagOptions(base) });
      const counted = window.WdRegistered.registeredCodes(regs);
      if (counted.size && terms[term]) terms[term] = terms[term].filter((c) => !counted.has(c.code));
    }
    const rest = { ...plan, terms };
    return window.OneStopManual.apply(window.OneStopPlanOverlay.apply(base, rest, P.creditsFor, base === cur.a ? tagOpts : tagOptions(base)), S.manual[notesKey(cur.key)] || {});
  }

  // First load: Workday is still answering, so the page's outline shows instead of empty cards.
  function skeleton() {
    const bar = (w, h = 12) => `<span class="sk" style="width:${w};height:${h}px"></span>`;
    return `<section class="profile card sk-card"><div class="pf-id"><span class="avatar lg sk"></span><div class="sk-lines">${bar('220px', 22)}${bar('320px')}${bar('160px')}</div></div></section>
      <div class="boot-note">${icon('refresh', 'spin')}Getting your degree progress, classes and registration from Workday…</div>
      <section class="dash">${['dash-progress', 'dash-next', 'dash-reg', 'dash-glance'].map((c) => `<div class="card ${c} sk-card"><div class="sk-lines">${bar('40%', 16)}${bar('90%')}${bar('75%')}${bar('82%')}${bar('60%')}</div></div>`).join('')}</section>`;
  }

  function draw() {
    const cur = current();
    $fresh.innerHTML = freshness();
    if (S.booting) { $main.innerHTML = skeleton(); drawDrawer(); return; }
    if (!cur) { $main.innerHTML = onboarding(); return; }
    const a = auditView(cur);
    S.lastA = a;
    const viewTabs = `<nav class="view-tabs" role="tablist">
        <button role="tab" class="${S.view === 'audit' ? 'on' : ''}" data-act="view" data-v="audit" aria-selected="${S.view === 'audit'}">${icon('book')}Degree progress</button>
        <button role="tab" class="${S.view === 'planner' ? 'on' : ''}" data-act="view" data-v="planner" aria-selected="${S.view === 'planner'}">${icon('calendar')}Planner</button>
        <button role="tab" class="${S.view === 'register' ? 'on' : ''}" data-act="view" data-v="register" aria-selected="${S.view === 'register'}">${icon('send')}Registration</button>
      </nav>`;
    if (S.view === 'planner') { $main.innerHTML = `${programBar(cur)}${viewTabs}${window.PlannerView.render(a)}`; drawDrawer(); return; }
    if (S.view === 'register') { $main.innerHTML = `${programBar(cur)}${viewTabs}${registrationView(a)}`; drawDrawer(); return; }
    $main.innerHTML = `
      ${programBar(cur)}
      ${viewTabs}
      ${dashboard(a)}
      ${actions(a)}
      <section class="req-wrap">
        <div class="req-toolbar">
          <h2>Requirements <span class="muted sm">· status from Workday</span></h2>
          <div class="seg" role="group" aria-label="Filter">
            <button class="${S.filter === 'all' ? 'on' : ''}" data-act="filter" data-v="all">All</button>
            <button class="${S.filter === 'left' ? 'on' : ''}" data-act="filter" data-v="left">Still needed</button>
          </div>
          <span class="grow"></span>
          ${offeringsStatus()}
          <button class="btn ghost sm" data-act="expand">Expand all</button>
          <button class="btn ghost sm" data-act="collapse">Collapse all</button>
          ${reqLegend()}
        </div>
        ${requirements(a)}
      </section>
      <section class="card privacy">${icon('lock')}<div><b>Signed in with your Miami account.</b> One Stop Planner reads your degree progress, classes and registration from Workday with your own permissions, and changes your registration only when you click Register, Drop or Request override.</div></section>`;
    drawDrawer();
  }

  // Top bar: when the page last heard from Workday. Click to sync again.
  function freshness() {
    if (S.syncing) return `<span class="term-pill syncing">${icon('refresh', 'spin')}Syncing with Workday…</span>`;
    return `<button class="term-pill sync-btn" data-act="resync" title="Sync with Workday again">${icon('check')}Synced with Workday · ${esc(ago(S.syncedAt))}</button>`;
  }
  setInterval(() => { if (!S.syncing) $fresh.innerHTML = freshness(); }, 30000);

  function onboarding() {
    return `<section class="card onboard">
      <h1>Sign in to see your degree progress</h1>
      <p class="muted">The planner reads pages you open in your own Miami sign-in. Nothing is sent anywhere, and nothing is changed on your record.</p>
      <ol>
        <li><b>Run your degree audit.</b> Sign in with your Miami account.
          <div class="ob-act"><a class="btn primary" href="${LINKS.runAudit}" >Sign in</a></div></li>
        <li><b>Then open it.</b> Running an audit only adds it to your audit list. In the list, click <i>View Audit</i> on the one you just ran so the full report is on screen. That's when the planner saves it, and an <i>Audit saved</i> notice appears in the corner.
          <div class="ob-act"><a class="btn" href="${LINKS.auditList}" >My audit list</a></div></li>
        <li><b>Check your registration status.</b> It loads from Workday automatically.
          <div class="ob-act"><a class="btn" href="${LINKS.banner}" >Refresh</a></div></li>
        <li><b>Come back here.</b> This page updates on its own.</li>
      </ol>
      <p class="muted sm">Opened your audit and nothing showed up? <button class="link" data-act="diagnostic">Copy a diagnostic report</button> and send it to whoever gave you the planner.</p></section>`;
  }

  function programBar(cur) {
    const list = auditEntries();
    const a = cur.a, decl = isDeclared(a);
    return `<section class="profile card">
      <div class="pf-id"><span class="avatar lg">${icon('book')}</span><div>
        <h1>${esc(a.header.programTitle)}</h1>
        <div class="muted">Catalog ${esc(a.header.catalogYear)} · Program ${esc(a.header.programCode)}${a.header.graduationDate && a.header.graduationDate !== 'UNKNOWN' ? ` · Graduation ${esc(a.header.graduationDate)}` : ''}</div>
        <div class="muted sm">${decl === true ? 'Your declared program' : decl === false ? 'What-if audit — not your declared program' : 'Open Workday’s Academic Progress once so the planner knows which program is declared'}</div>
      </div></div>
      <div class="pf-progs">${list.length > 1 ? `<label class="sm muted" for="pick">Audits saved on this device</label>
        <select id="pick" data-change="pick">${list.map((e) => `<option value="${esc(e.key)}" ${e.key === cur.key ? 'selected' : ''}>${esc(e.a.header.programTitle)} · ${esc(e.a.header.catalogYear)}${e.declared === true ? ' (declared)' : e.declared === false ? ' (what-if)' : ''}</option>`).join('')}</select>` : ''}</div>
      <div class="pf-actions"><button class="btn" data-act="whatif" title="Opens Workday's What-If Analysis">${icon('swap')}Run a what-if in Workday</button></div>
    </section>`;
  }

  function ring(done, ip, plan = 0, manual = 0) {
    const R = 52, C = 2 * Math.PI * R;
    const seg = (start, len, cls) => `<circle class="${cls}" r="${R}" cx="64" cy="64" stroke-dasharray="${Math.max(0, len * C)} ${C}" stroke-dashoffset="${-start * C}" transform="rotate(-90 64 64)"/>`;
    return `<svg class="ring" viewBox="0 0 128 128" role="img" aria-label="${Math.round(done * 100)}% of requirements complete">
      <defs><pattern id="manual-stripes" patternUnits="userSpaceOnUse" width="6" height="6" patternTransform="rotate(45)"><rect width="6" height="6" style="fill:var(--c-manual-2)"/><rect width="3" height="6" style="fill:var(--c-manual)"/></pattern></defs>
      <circle class="ring-bg" r="${R}" cx="64" cy="64"/>${seg(done + ip + manual, plan, 'ring-plan')}${seg(done + ip, manual, 'ring-manual')}${seg(done, ip, 'ring-ip')}${seg(0, done, 'ring-done')}
      <text x="64" y="62" class="ring-num">${Math.round(done * 100)}%</text><text x="64" y="80" class="ring-lbl">complete</text></svg>`;
  }

  function hoursInfo(a) {
    const uh = a.requirements.find((r) => /^UHOURS/.test(r.id || ''));
    const need = Number(((uh?.title + ' ' + (uh?.lines || []).join(' ')).match(/(\d{2,3})\s*Hours/) || [])[1]) || 124;
    const earned = uh?.earned?.hours ?? null;
    const gpa = uh?.subrequirements.map((s) => s.earned?.gpa).find((g) => g != null) ?? null;
    const ipHrs = (a.current || []).reduce((s, c) => s + (c.credits || 0), 0);
    return { need, earned, gpa, ipHrs };
  }

  // Whole percents, but never hide a small non-zero amount behind "0%".
  const pct = (x) => (!x ? '0%' : x < 0.005 ? '<1%' : `${Math.round(x * 100)}%`);

  // GPA checks from the audit: the major / department / division averages and the minor's GPA.
  function gpas(a) {
    const out = [];
    for (const r of a.requirements) {
      const g = r.earned?.gpa;
      if (g == null || /^UHOURS/.test(r.id || '')) continue;
      const isAve = /(^AVE|AVE$)/.test(r.id || '') || /GPA|Average/i.test(r.title || '');
      let label = null;
      if (isAve && /^BUS/.test(r.id || '')) label = 'Business GPA';
      else if (isAve && r.category === 'Major') label = 'Major GPA';
      else if (isAve) label = `${(r.id || '').replace(/^AVE-?/, '').trim() || 'Department'} GPA`;
      else if (r.category === 'Minor') label = 'Minor GPA';
      if (!label || out.some((o) => o.label === label)) continue;
      out.push({ label, gpa: g, min: Number((r.title.match(/(\d\.\d{2})/) || [])[1]) || null, title: r.title, id: r.id || r.title });
    }
    return out;
  }

  // Rough hours of coursework still needed for unmet requirements, leaving out parts the plan covers.
  // Requirements overlap (a "40 total hours for the major" check contains the major's course lists), so a category
  // with such an umbrella requirement counts the umbrella instead of adding up its parts.
  const UMBRELLA = /total hours|minimum of \d+ (semester )?hours/i;
  function requiredHoursLeft(a) {
    const hrs = (n) => (n ? n.hours || (n.courses || 0) * 3 : 0);
    const left = (x) => Math.max(0, hrs(x.needs) - (x.planned?.units || 0) * (x.needs?.hours ? 1 : 3));
    const cats = {};
    for (const r of a.requirements) {
      if (r.heading || /^UHOURS/.test(r.id || '') || !['notMet', 'inProgress'].includes(r.status) || r.planned?.covers || r.manual?.covers) continue;
      if (/GPA|Average|Residency|Hours Outside|Advanced Hours/i.test(r.title || '')) continue;
      const parts = r.subrequirements.filter((x) => x.status === 'notMet' && !x.planned?.covers && !x.manual);
      const umbrellaPart = Math.max(0, ...parts.filter((x) => UMBRELLA.test(x.title || '')).map(left));
      const rest = parts.filter((x) => !UMBRELLA.test(x.title || '')).reduce((t, x) => t + left(x), 0);
      const est = Math.max(umbrellaPart, rest) || (r.status === 'notMet' ? hrs(r.needs) : 0);
      const c = (cats[r.category || 'Other'] ||= { sum: 0, umbrella: 0 });
      if (UMBRELLA.test(r.title || '')) c.umbrella = Math.max(c.umbrella, est); else c.sum += est;
    }
    return Object.values(cats).reduce((t, c) => t + (c.umbrella || c.sum), 0);
  }

  // Graduation term: uAchieve's date if the audit has one, plus an estimate from remaining hours and the plan.
  function graduation(a) {
    const h = hoursInfo(a);
    const reg = window.PlannerView.regTerm() || S.term;
    const gd = (a.header.graduationDate || '').match(/^(\d{1,2})\/\d{1,2}\/(\d{2})/);
    // December graduation -> Fall, August -> Summer, May -> Spring.
    const official = gd ? (Number(gd[1]) >= 9 ? `20${Number(gd[2]) + 1}10` : Number(gd[1]) >= 6 ? `20${gd[2]}30` : `20${gd[2]}20`) : null;
    if (!reg || h.earned == null) return { official, estimate: null };
    const plan = window.PlannerView.getPlan().terms;
    const cr = (t) => (plan[t] || []).reduce((x, c) => x + window.PlannerView.creditsFor(c.code), 0);
    // Two things can hold graduation back: total hours, and coursework still needed for unmet requirements
    // (a what-if audit can have plenty of hours and still need a whole major). Parts your plan covers are left out.
    let hoursLeft = Math.max(0, h.need - h.earned);
    const reqLeft0 = requiredHoursLeft(a);
    const left0 = Math.max(hoursLeft, reqLeft0);
    let reqLeft = reqLeft0;
    const now = (a.current || []).map((c) => window.OneStopTerms.fromAudit(c.term)).filter(Boolean).sort().pop();
    const basis = [hoursLeft && `${hoursLeft} hours left`, reqLeft0 && `about ${reqLeft0} hours of required courses left`].filter(Boolean).join(' · ');
    if (!hoursLeft && !reqLeft) return { official, estimate: now || reg, note: 'Everything left is in progress now' };
    // Planned semesters as planned (topped up to 15 credits with required courses), then 15 credits a semester.
    // Summers and winters count only what's planned in them.
    let est = null;
    for (const t of window.PlannerView.upcomingTerms(12, (c) => cr(c) > 0)) {
      const load = window.PlannerView.isShort(t) ? cr(t) : Math.max(cr(t), 15);
      reqLeft -= load - cr(t);
      hoursLeft -= load;
      if (hoursLeft <= 0 && reqLeft <= 0) { est = t; break; }
    }
    // Credits a semester it would take to finish by Workday's date (fall and spring semesters from now until then).
    const sems = official ? window.PlannerView.upcomingTerms(12, () => false).filter((t) => t <= official).length : 0;
    const perTerm = sems ? Math.ceil(left0 / sems) : null;
    return { official, estimate: est, perTerm, note: basis.replace(' of required courses', ' of requirements'), detail: `${basis} · counts your plan, then 15 credits a semester` };
  }

  // Override requests for a term, from Workday.
  function overridesFor(term) {
    const lists = Object.values(S.overrides || {});
    return lists.find((l) => window.OneStopTerms.fromLabel(l.term) === term) || null;
  }

  function nextSemester(a) {
    const P = window.PlannerView, term = P.regTerm();
    const nextFall = term && window.OneStopTerms.isSummer(term) ? window.OneStopTerms.fallAfter(term) : null;
    const wd = '';
    const head = (extra = '') => `<div class="dash-h"><h3>Next semester${term ? ` · ${esc(window.OneStopTerms.label(term))}` : ''}</h3>${extra}</div>${wd}`;
    const sum = term && P.termSummary(a, term);
    if (!sum) return `<div class="card dash-next">${head()}${termProblem()}</div>`;
    const ors = overridesFor(term);
    const orFor = (code) => ors?.rows.find((r) => r.code === code);
    if (!sum.courses.length) {
      const sug = P.suggest(a, 5);
      return `<div class="card dash-next">${head()}
        <p class="muted">Nothing planned for ${esc(window.OneStopTerms.label(term))} yet.${sug.length ? ' Still needed from your audit:' : ' Your audit has no specific courses left to choose — add electives in the planner.'}</p>
        ${sug.length ? `<ul class="next-list">${sug.map(suggestRow(term)).join('')}</ul>` : ''}
        <div class="dash-f"><button class="btn sm" data-act="goto" data-v="planner" data-tab="${term}">${icon('calendar')}Open planner</button></div></div>`;
    }
    const over = sum.credits > sum.max;
    const regKnown = sum.registrations?.known;
    // Registration state per course: Registered / Waitlisted, or only planned (still needs registering).
    const regChip = (c) => {
      if (c.reg?.status === 'registered') return `<button class="rchip reg" data-act="goto" data-v="register" data-tab="${term}" data-target="reg-schedule" title="Registered · In progress on your audit">${icon('check')}Registered${c.reg.section ? ` · ${esc(c.reg.section)}` : ''}</button>`;
      if (c.reg?.status === 'waitlisted') return `<button class="rchip wait" data-act="goto" data-v="register" data-tab="${term}" data-target="reg-waitlists" title="${esc(c.reg.statusText)}">${icon('clock')}Waitlisted${c.reg.waitlistPosition ? ` #${esc(c.reg.waitlistPosition)}` : ''}</button>`;
      if (c.reg) return `<span class="rchip" title="${esc(c.reg.statusText)}">${esc(c.reg.statusText)}</span>`;
      return `<span class="rchip plan" title="${regKnown ? 'In your plan, not registered yet' : 'Registration status not checked yet'}">${icon('calendar')}Planned</span>`;
    };
    const rows = sum.courses.map((c) => {
      const s = c.section;
      // Once registered, show the section you hold (it may differ from the one planned).
      const regSec = '';
      const held = c.reg && (c.regSection || s);
      const when = c.reg ? `Section ${c.reg.section || '—'}${held && c.regSection ? ` · ${meetText(c.regSection)}` : ''}` : s ? `Section ${s.section} · ${meetText(s)}${s.open != null ? ` · ${s.open > 0 ? `${s.open} open` : 'full'}` : ''}` : c.loading ? 'Loading sections…' : '';
      const or = orFor(c.code);
      const bad = c.issues.length > 0;
      const notes = [...c.issues.map(esc), c.outsidePlan ? `${c.reg?.status === 'waitlisted' ? 'Waitlisted' : 'Registered'}, not in your plan` : '', or ? `<button class="link xs" data-act="goto" data-v="register" data-tab="${term}" data-target="reg-overrides">Override ${esc(or.status.toLowerCase())}${or.approvedSection ? ` (section ${esc(or.approvedSection)})` : ''}</button>` : ''].filter(Boolean);
      return `<li class="${bad ? 'has-issue' : ''} ${c.reg?.status === 'registered' ? 'is-reg' : ''}"><button class="code code-link" data-act="drawer" data-code="${esc(c.code)}" data-term="${term}" title="Description, requirements and sections">${esc(c.code)}</button>
        <span class="t" title="${esc(c.title)}">${esc(c.title || '')}<small title="${esc(when)}">${esc(when)}</small></span>
        ${regChip(c)}
        <span class="cr">${c.credits ?? '—'} cr</span>
        ${notes.length ? `<span class="nx-issue">${notes.join(' · ')}</span>` : ''}</li>`;
    }).join('');
    const toRegister = sum.courses.filter((c) => (!c.reg || c.reg.status === 'other') && !c.blocked).length;
    const waiting = sum.courses.filter((c) => c.reg?.status === 'waitlisted').length;
    const blocked = sum.courses.filter((c) => c.blocked).length;
    // More from the audit, so a second course is one click away too.
    const more = P.suggest(a, 3);
    const moreList = more.length ? `<div class="nx-more"><div class="nx-more-h">Add more from your audit</div><ul class="next-list">${more.map(suggestRow(term)).join('')}</ul></div>` : '';
    const regLine = !sum.registrations ? '<span class="muted xs">Loading your registration…</span>'
      : sum.registrations.error && !regKnown ? `<span class="muted xs">Couldn't load your registration (${esc(sum.registrations.error)}). <button class="link" data-act="refresh-reg" data-term="${term}">Retry</button></span>`
      : `<button class="link-quiet xs" title="Your schedule" data-act="goto" data-v="register" data-tab="${term}" data-target="reg-schedule"><b>${sum.registered} of ${sum.courses.length}</b> registered</button>`;
    return `<div class="card dash-next">${head(`<span class="credits ${over ? 'over' : ''}">${sum.credits} / ${sum.max} cr</span>`)}
      <div class="nx-reg">${regLine}</div>
      <ul class="next-list">${rows}</ul>
      ${sum.clashes.length ? `<div class="note bad sm">${icon('alert')}<div>${sum.clashes.map(([x, y]) => `${esc(x)} conflicts with ${esc(y)}`).join('<br>')}</div></div>` : ''}
      ${over ? `<div class="note warn sm">${icon('alert')}<div>${esc(P.overNote(term))}.</div></div>` : ''}
      ${moreList}
      <div class="dash-f"><button class="btn sm" data-act="goto" data-v="planner" data-tab="${term}">${icon('calendar')}Open planner</button>
        ${regKnown && !toRegister ? doneChip(waiting, term, blocked)
          : `<button class="btn sm ${sum.clashes.length ? 'warn' : 'primary'}" data-act="register-term" data-term="${term}" title="Registers you for the sections in your plan you don't have yet">${icon('send')}${sum.clashes.length ? 'Register anyway' : regKnown && toRegister < sum.courses.length ? `Register for remaining ${toRegister}` : `Register for ${toRegister} course${toRegister === 1 ? '' : 's'}`}</button>`}</div>
    </div>`;
  }

  // One suggested course: code (opens the course), the requirement it fills (opens the audit there), Plan.
  const suggestRow = (term) => (x) => `<li><button class="code code-link" data-act="drawer" data-code="${esc(x.code)}" data-term="${term}">${esc(x.code)}</button><button class="t link-t" data-act="jump" data-id="${esc(x.req)}" title="${esc(x.why)}">${esc(x.why)}</button><span></span>
    <button class="btn sm" data-act="plan" data-code="${esc(x.code)}" data-term="${term}">${icon('calendar')}Plan</button></li>`;
  // Nothing left to register: "All registered" only when every course really is; otherwise say what's waitlisted.
  const doneChip = (waiting, term, blocked = 0) => (blocked
    ? `<button class="rchip wait" data-act="goto" data-v="register" data-tab="${term}" data-target="reg-cart" title="Full with no waitlist room: request an override from the course">${icon('lock')}${blocked} need${blocked === 1 ? 's' : ''} an override${waiting ? ` · ${waiting} waitlisted` : ''}</button>`
    : waiting
    ? `<button class="rchip wait" data-act="goto" data-v="register" data-tab="${term}" data-target="reg-waitlists" title="Everything else is registered">${icon('clock')}Nothing left to register · ${waiting} waitlisted</button>`
    : `<span class="rchip reg">${icon('check')}All registered</span>`);
  // Credits in a term by where they stand: "6 cr registered · 3 cr waitlisted · 3 cr planned".
  function creditSplit(courses) {
    const cr = (f) => courses.filter(f).reduce((t, c) => t + (c.credits || 3), 0);
    return [[cr((c) => c.reg?.status === 'registered'), 'registered'], [cr((c) => c.reg?.status === 'waitlisted'), 'waitlisted'], [cr((c) => !c.reg || c.reg.status === 'other'), 'planned']]
      .filter(([n]) => n).map(([n, l]) => `${n} cr ${l}`).join(' · ');
  }

  // Registration appointment for a term, from Workday.
  function ticketFor(term) {
    const TT = window.OneStopTimeTicket, Tm = window.OneStopTerms;
    const saved = Object.values(S.timeTickets || {}).filter((t) => (t.term || Tm.fromLabel(t.termLabel)) === term)
      .sort((x, y) => Date.parse(y.capturedAt) - Date.parse(x.capturedAt))[0];
    if (saved) return { ...saved, source: 'Workday', at: saved.capturedAt };
    const b = S.banner;
    const fromPrep = b?.timeTicket && Tm.fromLabel(b.term) === term ? TT.parse(b.timeTicket) : null;
    return fromPrep ? { ...fromPrep, source: 'Workday', at: b.capturedAt } : null;
  }

  // One line of the dashboard's Registration card, as a link to where it's handled.
  const kvLink = (cls, ic, title, sub, v, target, extra = '') => `<button class="kv kv-link ${cls}" data-act="goto" data-v="${v}"${target ? ` data-target="${target}"` : ''} ${extra}>${icon(ic)}<div><b>${title}</b><span>${sub}</span></div>${icon('chevron', 'kv-go')}</button>`;
  function timeTicketLine(term) {
    const t = term && ticketFor(term);
    const fmt = (iso, withDay = true) => new Date(iso).toLocaleString([], { ...(withDay ? { weekday: 'short' } : {}), month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const line = (cls, ic, b, s) => kvLink(cls, ic, b, s, 'register', 'reg-status');
    if (!t) return line('', 'clock', 'Registration appointment', 'None set for this term yet.');
    if (t.none) return line('warn', 'clock', 'No registration appointment', `You don't have one for ${esc(window.OneStopTerms.label(term))}.`);
    const st = window.OneStopTimeTicket.state(t);
    if (st.phase === 'upcoming') return line('', 'clock', `Registration opens ${esc(fmt(t.start))}`, `${st.days === 0 ? 'Today' : st.days === 1 ? 'Tomorrow' : `In ${st.days} days`}${t.end ? ` · open until ${esc(fmt(t.end, false))}` : ''}`);
    if (st.phase === 'open') return line('good', 'check', 'Your registration window is open', `Since ${esc(fmt(t.start, false))}${t.end ? ` · until ${esc(fmt(t.end, false))}` : ''}`);
    return line('', 'clock', 'Registration window closed', `Ended ${esc(fmt(t.end, false))}`);
  }

  function registration(a) {
    const b = S.banner, term = window.PlannerView.regTerm();
    if (!b) return `<div class="card dash-reg"><div class="dash-h"><h3>Registration</h3></div><p class="muted">Loading…</p></div>`;
    const problems = b.statuses.filter((x) => x.kind === 'error' || x.kind === 'warning');
    const sum = term && window.PlannerView.termSummary(a, term);
    const ors = overridesFor(term) || overridesFor(window.OneStopTerms.fromLabel(b.term));
    const count = (re) => (ors?.rows || []).filter((r) => re.test(r.status)).length;
    const orLine = ors
      ? [[count(/approved/i), 'approved'], [count(/pending|submitted/i), 'pending'], [count(/denied/i), 'denied'], [count(/expired|withdrawn|cancel/i), 'expired']].filter(([n]) => n).map(([n, l]) => `${n} ${l}`).join(' · ') || 'None'
      : null;
    const pending = count(/pending|submitted/i);
    return `<div class="card dash-reg"><div class="dash-h"><h3>Registration</h3><span class="muted sm">${esc(window.OneStopTerms.label(term))}</span></div>
      ${kvLink(b.canRegister ? 'good' : 'bad', b.canRegister ? 'check' : 'lock', b.canRegister ? 'You can register' : 'Registration is blocked', problems.length ? problems.map((x) => esc(x.text)).join('<br>') : 'Student status, academic standing and holds are all clear', 'register', 'reg-status')}
      ${timeTicketLine(term)}
      ${sum ? kvLink(sum.credits > sum.max ? 'bad' : '', 'calendar', `${sum.credits} of ${sum.max} credits`, `${esc(window.OneStopTerms.label(term))}${sum.courses.length ? ` · ${esc(creditSplit(sum.courses))}` : ' · nothing planned yet'}${sum.credits > sum.max ? ` · ${esc(window.PlannerView.overNote(term).replace(/^Over \d+ (\w+ )?credits /, ''))}` : ''}`, 'planner', null, `data-tab="${term}"`) : ''}
      ${kvLink(count(/denied/i) ? 'warn' : pending ? 'pend' : '', 'send', 'Override requests', orLine != null ? esc(orLine) : 'None', 'register', 'reg-overrides')}
      </div>`;
  }

  function dashboard(a) {
    const s = a.summary, h = hoursInfo(a), b = S.banner;
    // Counts finished parts of sections that are still in progress (see summarize() in the parser).
    const done = s.pctComplete ?? (s.total ? s.complete / s.total : 0), ip = s.pctInProgress ?? (s.total ? s.inProgress / s.total : 0);
    const cur = b?.curriculum || {};
    const g = gpas(a), grad = graduation(a);
    // Credit hours behind each part of the ring: earned (minus this term), this term, planned courses that fill
    // something, and the student's manual entries.
    const plannedCourses = new Map();
    for (const r of a.requirements) {
      if (r.manual?.covers) continue;
      for (const sr of r.subrequirements) if (!sr.manual) for (const c of sr.planned?.courses || []) plannedCourses.set(c.code, c.credits || 3);
      for (const c of r.taggedPlan?.courses || []) plannedCourses.set(c.code, c.credits || 3);
    }
    const cr = { done: h.earned != null ? h.earned - h.ipHrs : null, ip: h.ipHrs, plan: [...plannedCourses.values()].reduce((t, x) => t + x, 0) };
    const gpaTile = (x) => `<button class="g-tile" data-act="jump" data-id="${esc(x.id)}" title="${esc(x.title)}"><span>${esc(x.label)}</span><b class="${x.min && x.gpa < x.min ? 'neg' : ''}">${x.gpa.toFixed(2)}</b>${x.min ? `<small class="muted xs">${esc(x.min.toFixed(2))} required</small>` : ''}</button>`;
    const reqOf = (cat) => a.requirements.find((r) => r.category === cat && !r.heading && r.status !== 'info');
    const T = window.OneStopTerms;
    return `<section class="dash">
      <div class="card dash-progress">
        <div class="dash-h"><h3>Degree progress</h3><span class="muted sm">Official status from Workday</span></div>
        <div class="prog-body">${ring(done, ip, s.pctPlanned || 0, s.pctManual || 0)}
          <div class="prog-stats">
            <div class="lg-row"><span class="key done"></span>Completed work<span class="lg-cr">${cr.done != null ? `${cr.done} cr` : ''}</span><b>${Math.round(done * 100)}%</b></div>
            <div class="lg-row" title="This semester's classes and the ones you're registered for next"><span class="key ip"></span>In progress<span class="lg-cr">${cr.ip} cr</span><b>+${Math.round(ip * 100)}%</b></div>
            ${s.pctManual ? `<div class="lg-row" title="Requirements you marked as covered. Workday doesn't count these until they're filed as exceptions."><span class="key manual"></span>Manually added<span class="lg-cr">${s.manualCredits} cr</span><b>+${pct(s.pctManual)}</b></div>` : ''}
            <button class="lg-row lg-link" data-act="goto" data-v="planner" data-tab="roadmap" title="Open your roadmap"><span class="key plan"></span>Planned<span class="lg-cr">${cr.plan} cr</span><b>+${pct(s.pctPlanned)}</b></button>
            <button class="lg-row lg-link" data-act="show-left" title="Show what's still needed"><span class="key open"></span>Not yet planned<span class="lg-cr"></span><b>${Math.max(0, 100 - Math.round(done * 100) - Math.round(ip * 100) - Math.round((s.pctManual || 0) * 100) - Math.round((s.pctPlanned || 0) * 100))}%</b></button>
            <div class="prog-req"><b>${s.complete}</b> of ${s.total} requirements complete · ${s.inProgress} in progress · ${s.notMet ? `<button class="link inline" data-act="show-left">${s.notMet} still needed</button>` : '0 still needed'}${s.coveredByPlan ? ` · <button class="link inline" data-act="goto" data-v="planner" data-tab="roadmap"><b>${s.coveredByPlan}</b> fully covered by your plan</button>` : ''}${s.coveredManually ? ` · <b>${s.coveredManually}</b> marked covered by you` : ''}
              <div class="muted xs">Finished parts of in-progress requirements count toward your %.</div></div>
          </div></div>
        ${h.earned != null ? `<div class="hours"><div class="hours-top"><span>Credit hours</span><span><b>${h.earned}</b> counted (includes ${h.ipHrs} in progress) <span class="muted">/ ${h.need}</span></span></div>
          <div class="hours-bar"><span class="h-done" style="width:${Math.min(100, ((h.earned - h.ipHrs) / h.need) * 100)}%"></span><span class="h-ip" style="width:${Math.min(100, (h.ipHrs / h.need) * 100)}%"></span></div></div>` : ''}
        ${minorsBlock(a)}
      </div>
      ${nextSemester(a)}
      ${registration(a)}
      <div class="card dash-glance"><div class="dash-h"><h3>At a glance</h3></div>
        <div class="glance">
          <div><span>Overall GPA</span><b>${h.gpa != null ? h.gpa.toFixed(2) : '—'}</b></div>
          ${g.map(gpaTile).join('')}
          <button class="g-tile" data-act="goto" data-v="planner" data-tab="roadmap" title="${esc([grad.official ? `Workday: ${a.header.graduationDate}` : '', grad.detail || grad.note || ''].filter(Boolean).join(' · '))} · open your roadmap"><span>Expected graduation</span><b class="sm-b">${grad.official || grad.estimate ? esc(T.label(grad.official || grad.estimate)) : '—'}</b>
            <small class="muted xs">${grad.official && grad.estimate && grad.estimate > grad.official ? `<span class="warn-t">Needs about ${grad.perTerm} cr a semester</span><br>At 15 a semester: ${esc(T.short(grad.estimate))}` : grad.official ? 'From Workday' : grad.estimate ? 'Estimate at 15 credits a semester' : ''}</small></button>
          <div><span>Class standing</span><b>${esc(b?.classStanding || '—')}</b></div>
          ${reqOf('Major') ? `<button class="g-tile" data-act="jump" data-id="${esc(reqOf('Major').id || reqOf('Major').title)}" title="Show your major's requirements">` : '<div>'}<span>Major</span><b class="sm-b">${esc((cur.Major || []).join(', ') || '—')}</b>${reqOf('Major') ? '</button>' : '</div>'}
          ${reqOf('Minor') ? `<button class="g-tile" data-act="jump" data-id="${esc(reqOf('Minor').id || reqOf('Minor').title)}" title="Show your minor's requirements">` : '<div>'}<span>Minor</span><b class="sm-b">${esc((cur.Minor || []).join(', ') || '—')}</b>${(cur['Major Concentration'] || []).includes('Met With Minor') ? '<small class="muted xs">Met with minor</small>' : ''}${reqOf('Minor') ? '</button>' : '</div>'}
        </div></div>
    </section>`;
  }

  // ───────── Registration tab ─────────
  // Registration page: the cart is next semester's plan minus what you're registered for. Registering, dropping,
  // waitlists and override requests all happen right here, through Workday.
  const meetText = (s) => [(s?.meetings || []).filter((m) => m.days).map((m) => `${m.days} ${fmtTime(m.start)}–${fmtTime(m.end)}`).join(', '), s?.modeShort].filter(Boolean).join(' · ') || s?.method || 'TBA';
  const roomText = (s) => [...new Set((s?.meetings || []).map((m) => m.room).filter(Boolean))].join(', ');

  // While the planner can't reach Workday, say so (with a retry) instead of "Loading…" forever.
  function termProblem() {
    const err = window.PlannerView.error();
    return err ? `<p class="muted">Couldn't reach Workday (${esc(err)}). <button class="btn sm" data-pact="retry">Try again</button></p>`
      : '<p class="muted">Loading the registration term…</p>';
  }

  function registrationStatus(term) {
    const b = S.banner, label = window.OneStopTerms.label(term);
    const readFor = b && window.OneStopTerms.fromLabel(b.term);
    if (!b) return '';
    if (!b.canRegister) {
      const problems = b.statuses.filter((x) => x.kind === 'error' || x.kind === 'warning');
      return `<div class="banner bad">${icon('lock')}<div><b>Something is blocking registration.</b> ${problems.map((x) => esc(x.text)).join(' ')} Contact the office named here (or your advisor) to clear it.</div></div>`;
    }
    const t = ticketFor(term), st = t && window.OneStopTimeTicket.state(t);
    const when = (iso) => new Date(iso).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    if (t?.none) return `<div class="banner warn">${icon('clock')}<div><b>You don't have a registration appointment for ${esc(label)}.</b> Nothing else is blocking you; ask your advisor or the Registrar if you expected one.</div></div>`;
    if (st?.phase === 'upcoming') return `<div class="banner warn">${icon('clock')}<div><b>Your registration window opens ${esc(when(t.start))}</b> (${st.days === 0 ? 'today' : st.days === 1 ? 'tomorrow' : `in ${st.days} days`}). Build your cart now so you can register the moment it opens. No holds are blocking you.</div></div>`;
    if (st?.phase === 'closed') return `<div class="banner warn">${icon('clock')}<div><b>Your registration window closed ${esc(when(t.end))}.</b> Changes now may need the Registrar or an override.</div></div>`;
    return `<div class="banner good">${icon('check')}<div><b>Nothing is blocking registration for ${esc(label)}.</b> ${esc(b.classStanding || '')}${b.classStanding ? ' · ' : ''}no holds${st?.phase === 'open' ? ` · your window opened ${esc(when(t.start))}` : ''}.</div></div>`;
  }

  // The term the Registration tab shows: the one picked there, if it's still open, else the registration term.
  function regViewTerm() {
    const P = window.PlannerView;
    return S.regPick && P.liveTerms().includes(S.regPick) ? S.regPick : P.regTerm();
  }
  // Open terms to switch between, each with how many classes you hold there.
  function regTermPicker(term) {
    const P = window.PlannerView, T = window.OneStopTerms, live = P.liveTerms();
    if (live.length < 2) return '';
    const counts = (t) => {
      const regs = P.registered(t) || [];
      const n = (st) => regs.filter((r) => r.status === st).length;
      const ors = (overridesFor(t)?.rows || []).filter((r) => /pending|submitted/i.test(r.status)).length;
      const parts = [[n('registered'), 'registered'], [n('waitlisted'), 'waitlisted'], [ors, ors === 1 ? 'override' : 'overrides']].filter(([x]) => x).map(([x, l]) => `${x} ${l}`);
      return parts.join(' · ') || 'Nothing yet';
    };
    return `<div class="seg reg-terms" role="group" aria-label="Term to register for">${live.map((t) => `<button class="${t === term ? 'on' : ''}" data-act="reg-term" data-term="${t}" aria-pressed="${t === term}">${esc(T.label(t))}<small>${esc(counts(t))}</small></button>`).join('')}</div>`;
  }

  function registrationView(a) {
    const P = window.PlannerView, term = regViewTerm();
    if (!term) return `<div class="card pad">${termProblem()}</div>`;
    const sum = P.termSummary(a, term);
    if (!sum) return '<div class="card pad muted">Loading…</div>';
    const label = window.OneStopTerms.label(term);
    const known = sum.registrations?.known;
    const registered = sum.courses.filter((c) => c.reg?.status === 'registered');
    const waitlisted = sum.courses.filter((c) => c.reg?.status === 'waitlisted');
    // Anything you're not registered or waitlisted for still needs registering.
    const cart = sum.courses.filter((c) => !c.reg || c.reg.status === 'other');
    const regSecs = registered.filter((c) => c.regSection).map((c) => ({ code: c.code, section: c.regSection }));
    const regCredits = registered.reduce((t, c) => t + (c.credits || 0), 0);
    const cartCredits = cart.reduce((t, c) => t + (c.credits || 3), 0);
    const ors = overridesFor(term);
    // An override request for this course and section (requests name their sections).
    const orFor = (code, section) => ors?.rows.find((r) => r.code === code && (!section || !r.sections?.length || r.sections.some((y) => y.section === section)));
    // Course code (opens the course) and, under its title, the requirement it fills (opens the audit there).
    const courseCell = (c, extra = '') => {
      const ct = P.countsToward(a, c.code).find((x) => x.kind !== 'option');
      return `<td><button class="code-link" data-act="drawer" data-code="${esc(c.code)}" data-term="${term}">${esc(c.code)}</button><div class="muted xs">${esc(c.title)}${extra}</div>
        ${ct ? `<button class="link xs ct" data-act="jump" data-id="${esc(ct.id)}" title="${esc(ct.title)}${ct.part ? ` · ${esc(ct.part)}` : ''}">${ct.kind === 'ip' ? 'In progress · ' : ''}${esc(ct.title)}</button>` : ''}</td>`;
    };

    const cartRows = cart.map((c) => {
      const s = c.section;
      const clashReg = s ? regSecs.filter((r) => window.OneStopSchedule.overlaps(r.section, s)).map((r) => r.code) : [];
      const or = s ? orFor(c.code, s.section) : null;
      const flag = c.loading ? `<span class="pill">${icon('clock')}Loading</span>`
        : c.issues.find((x) => /Not offered/.test(x)) ? `<span class="pill st-open">Not offered ${esc(window.OneStopTerms.short(term))}</span>`
        : c.issues.find((x) => /^Needs/.test(x)) ? `<span class="pill st-partial">${icon('lock')}${esc(c.issues.find((x) => /^Needs/.test(x)))}</span>`
        : c.issues.find((x) => /completed|now/.test(x)) ? `<span class="pill st-partial">${esc(c.issues.find((x) => /completed|now/.test(x)))}</span>`
        : clashReg.length ? `<span class="pill st-partial">${icon('alert')}Overlaps ${esc(clashReg.join(', '))} (registered)</span>`
        : c.issues.find((x) => /^Conflicts/.test(x)) ? `<span class="pill st-partial">${icon('alert')}${esc(c.issues.find((x) => /^Conflicts/.test(x)))}</span>`
        : c.blocked ? `<span class="pill st-partial" title="Register can't get you a seat here">${icon('lock')}Full, no waitlist room</span>`
        : s && s.open != null && s.open <= 0 ? `<span class="pill st-partial" title="${s.waitCount} on the waitlist of ${s.waitCapacity}">Full · Register joins the waitlist</span>`
        : '<span class="pill ready">Ready to register</span>';
      const full = c.blocked;
      return `<tr>
        ${courseCell(c)}
        <td>${c.credits ?? '—'}</td>
        <td>${c.rows.length ? `<select data-change="cart-sec" data-code="${esc(c.code)}" data-term="${term}" aria-label="Section for ${esc(c.code)}">${c.rows.map((x) => `<option value="${esc(x.crn)}" ${s?.crn === x.crn ? 'selected' : ''}>${esc(x.section)} · ${esc(meetText(x))} · ${x.open == null ? '' : x.open > 0 ? `${x.open} open` : 'full'}</option>`).join('')}</select>` : '—'}</td>
        <td>${flag}${or ? `<div><button class="link xs" data-act="goto" data-v="register" data-tab="${term}" data-target="reg-overrides">Override ${esc(or.status.toLowerCase())}</button></div>` : full && !or ? `<div><button class="link xs" data-act="override" data-term="${term}" data-code="${esc(c.code)}" data-crn="${esc(s.crn)}" data-section="${esc(s.section)}">Request an override</button></div>` : ''}</td>
        <td class="act"><button class="icon-btn sm" data-act="unplan" data-code="${esc(c.code)}" data-term="${term}" aria-label="Remove ${esc(c.code)} from cart">${icon('x')}</button></td></tr>`;
    }).join('');

    const regRows = registered.map((c) => `<tr>
        ${courseCell(c, c.outsidePlan ? ' · not in your plan' : '')}<td>${c.credits ?? '—'}</td>
        <td><span class="nw">${esc(c.reg.section || '')}${c.regSection ? ` · ${esc(meetText(c.regSection))}` : ''}</span><div class="muted xs">CRN ${esc(c.reg.crn)}</div></td>
        <td class="nw">${esc(roomText(c.regSection))}</td><td>${c.regSection ? esc(c.regSection.instructor || 'Staff') : ''}</td>
        <td><span class="rchip reg">${icon('check')}${esc(c.reg.statusText || 'Registered')}</span></td>
        <td class="act"><button class="btn sm ghost" data-act="drop" data-code="${esc(c.code)}" data-crn="${esc(c.reg.crn)}" data-term="${term}">${icon('x')}Drop</button></td></tr>`).join('');

    const regMsg = !sum.registrations ? 'Loading your registration…'
      : sum.registrations.error && !known ? `Couldn't load your registration (${esc(sum.registrations.error)}).`
      : 'Up to date';

    return `
      <section class="page-h"><div><h1>Registration · ${esc(label)}</h1><p class="muted">Your cart, schedule, waitlists and override requests in one place. Register, drop, join a waitlist or ask for an override right here.</p></div>${regTermPicker(term)}</section>
      <div id="reg-status">${registrationStatus(term)}</div>
      <div class="reg-grid">
        <div class="card cart-card" id="reg-cart">
          <div class="card-h"><h3>${icon('send')}Cart</h3><span class="muted sm">Your ${esc(label)} plan, minus what you're registered for</span><span class="grow"></span>
            ${cart.length ? `<button class="btn sm ghost" data-act="cart-arrange" data-term="${term}" title="Pick sections with no time conflicts, around what you're registered for, preferring open seats">${icon('refresh')}Auto-arrange</button>` : ''}</div>
          ${cart.length ? `<div class="tbl-scroll"><table class="tbl"><thead><tr><th>Course</th><th>Cr</th><th>Section</th><th>Status</th><th></th></tr></thead><tbody>${cartRows}</tbody></table></div>`
            : `<p class="muted pad">${known && waitlisted.length ? `Nothing left to register. ${waitlisted.map((c) => `${esc(c.code)} is on the waitlist${c.reg.waitlistPosition ? ` (#${esc(c.reg.waitlistPosition)})` : ''}`).join(', ')}.`
              : known && registered.length && sum.courses.some((c) => !c.outsidePlan) ? 'Everything in your plan is registered.'
              : `Your cart is empty. Add courses from <a href="#" data-act="view" data-v="audit">Degree progress</a> or the <a href="#" data-act="goto" data-v="planner" data-tab="${term}">Planner</a>.`}</p>`}
          <div class="card-f">
            <div class="crn-add"><input id="cart-add" placeholder="Add a course, e.g. FIN 381" aria-label="Add a course to your cart"><button class="btn sm" data-act="cart-add" data-term="${term}">Add</button></div>
            <span class="grow"></span>
            <span class="muted sm ${sum.credits > sum.max ? 'neg' : ''}">${creditSplit(sum.courses) || '0 cr'} · ${sum.max} cr limit</span>
            ${cart.some((c) => c.section && !c.blocked) ? `<button class="btn primary" data-act="register-term" data-term="${term}" title="Registers you for these sections now. A full one with waitlist room puts you on its waitlist.">${icon('send')}Register for ${cart.filter((c) => c.section && !c.blocked).length} course${cart.filter((c) => c.section && !c.blocked).length === 1 ? '' : 's'}</button>`
              : known && registered.length && !waitlisted.length && !cart.length ? doneChip(0, term) : ''}
          </div>
        </div>

        <div class="card" id="reg-schedule">
          <div class="card-h"><h3>${icon('calendar')}Your ${esc(label)} schedule</h3><span class="muted sm">${esc(regMsg)} <button class="link" data-act="refresh-reg" data-term="${term}">Refresh</button></span><span class="grow"></span><span class="credits">${regCredits} credits</span></div>
          ${regRows ? `<div class="sched-body ${regSecs.length ? '' : 'one'}"><div class="tbl-scroll"><table class="tbl"><thead><tr><th>Course</th><th>Cr</th><th>Section &amp; time</th><th>Room</th><th>Instructor</th><th>Status</th><th></th></tr></thead><tbody>${regRows}</tbody></table></div>
            ${regSecs.length ? `<div class="mini-cal">${P.calendarFor(regSecs)}</div>` : ''}</div>`
            : `<p class="muted pad">${known ? `You're not registered for any ${esc(label)} courses yet.` : 'Registration not read yet.'}</p>`}
          <div class="card-f muted sm">${icon('info')}Registered classes count as In progress on your audit right away. To switch sections, open the course, drop your section, then register for the new one.</div>
        </div>

        <div class="reg-side">
        <div class="card" id="reg-waitlists">
          <div class="card-h"><h3>${icon('clock')}Waitlists</h3></div>
          ${waitlisted.length ? `<table class="tbl"><tbody>${waitlisted.map((c) => `<tr><td><button class="code-link" data-act="drawer" data-code="${esc(c.code)}" data-term="${term}">${esc(c.code)}</button><div class="muted xs nw">Section ${esc(c.reg.section || '')} · CRN ${esc(c.reg.crn)}</div></td>
            <td class="nw">${c.reg.waitlistPosition ? `<b>#${esc(c.reg.waitlistPosition)}</b> in line` : esc(c.reg.statusText)}</td>
            <td class="act"><button class="btn sm ghost" data-act="drop" data-code="${esc(c.code)}" data-crn="${esc(c.reg.crn)}" data-term="${term}">Leave waitlist</button></td></tr>`).join('')}</tbody></table>`
            : `<p class="muted pad">${known ? 'Not on any waitlists.' : 'Registration not read yet.'}</p>`}
          <div class="card-f muted sm">${icon('info')}You'll be notified if a seat opens, with how long you have to take it.</div>
        </div>

        <div class="card" id="reg-overrides">
          <div class="card-h"><h3>${icon('info')}Override requests</h3><span class="muted sm">${ors ? esc(ors.term || '') : ''}</span></div>
          ${ors?.rows.length ? `<div class="tbl-scroll"><table class="tbl"><thead><tr><th>Course</th><th>Sections</th><th>Status</th><th>Latest update</th></tr></thead><tbody>${ors.rows.map((r) => `<tr>
            <td><button class="code-link" data-act="drawer" data-code="${esc(r.code)}" data-term="${term}">${esc(r.code)}</button>${r.date ? `<div class="muted xs">${esc(r.date.kind)} ${esc(r.date.on)}</div>` : ''}</td>
            <td>${r.sections.map((x) => `${esc(x.section)} <span class="muted xs">${esc(x.status)}</span>`).join('<br>') || '—'}</td>
            <td><span class="pill ${/approved/i.test(r.status) ? 'st-done' : /denied|expired/i.test(r.status) ? 'st-open' : 'st-ip'}">${esc(r.status)}</span>${r.approvedSection ? `<div class="muted xs">Section ${esc(r.approvedSection)}</div>` : ''}</td>
            <td class="muted sm">${esc(r.comment || '')}</td></tr>`).join('')}</tbody></table></div>`
            : `<p class="muted pad">${ors ? 'No override requests for this term.' : 'No override requests yet.'}</p>`}
          <div class="card-f muted sm">${icon('info')}Request an override from any full section's Request override button. Once it's approved, register for that section here.</div>
        </div>
        </div>
      </div>`;
  }

  // Minors in the audit (each is its own "Minor" section), with the same progress colors as the
  // degree. A minor can span more than one section (e.g. a separate minor GPA check), so sections are grouped by name.
  function minorsOf(a) {
    const groups = new Map();
    for (const r of a.requirements) {
      if (r.heading || r.category !== 'Minor' || r.status === 'info') continue;
      // "Computer Science Minor ..." -> "Computer Science Minor"; "Minor in X" and untitled sections keep their own name.
      const t = r.title || r.id || 'Minor';
      const name = /^minor\b/i.test(t) ? t : (t.match(/^(.*?\bMinor)\b/i) || [])[1] || t;
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push(r);
    }
    return [...groups].map(([name, reqs]) => {
      const counted = reqs.filter((r) => r.progress);
      const W = counted.reduce((t, r) => t + (r.progress.weight || 1), 0) || 1;
      const part = (k) => counted.reduce((t, r) => t + (r.progress[k] || 0) * (r.progress.weight || 1), 0) / W;
      const courses = reqs.flatMap((r) => [...r.courses, ...r.subrequirements.flatMap((s) => s.courses)]).filter((c) => !c.excluded);
      const statuses = reqs.map(shown);
      return {
        name, id: reqs[0].id || reqs[0].title,
        status: statuses.every((s) => s === 'complete') ? 'complete' : statuses.includes('notMet') ? 'notMet' : statuses.includes('inProgress') ? 'inProgress' : statuses.includes('planned') ? 'planned' : statuses.includes('manual') ? 'manual' : 'notMet',
        progress: { done: part('done'), ip: part('ip'), plan: part('plan'), manual: part('manual') },
        earned: reqs.reduce((t, r) => t + (r.earned?.hours || 0), 0),
        need: reqs.reduce((t, r) => t + (r.needs?.hours || 0), 0),
        ipHrs: courses.filter((c) => c.inProgress).reduce((t, c) => t + (c.credits || 0), 0),
        courses: courses.length,
        gpa: reqs.map((r) => r.earned?.gpa).find((g) => g != null) ?? null,
      };
    });
  }

  function minorsBlock(a) {
    const list = minorsOf(a);
    // The student record names the declared minor(s); say so when this audit doesn't include one.
    const fromBanner = (S.banner?.curriculum?.Minor || []).filter((m) => !list.some((x) => x.name.toLowerCase().includes(m.toLowerCase())));
    if (!list.length && !fromBanner.length) return '';
    const rows = list.map((m) => {
      const p = m.progress, pc = (x) => Math.round(x * 100);
      const hrs = `${m.earned} hrs earned${m.ipHrs ? ` (${m.ipHrs} in progress)` : ''}${m.need ? ` · ${m.need} to go` : ''}`;
      return `<div class="minor-row">
        <div class="minor-h"><b>${esc(m.name)}</b>${pill(m.status)}<span class="grow"></span><button class="link sm" data-act="jump" data-id="${esc(m.id)}">Show</button></div>
        <div class="minor-bar" title="${pc(p.done)}% done, ${pc(p.ip)}% in progress${p.manual ? `, ${pc(p.manual)}% manually added` : ''}${p.plan ? `, ${pc(p.plan)}% planned` : ''}">
          <span class="b-done" style="width:${p.done * 100}%"></span><span class="b-ip" style="width:${p.ip * 100}%"></span><span class="b-manual" style="width:${p.manual * 100}%"></span><span class="b-plan" style="width:${p.plan * 100}%"></span></div>
        <div class="minor-stats"><span><b>${pc(p.done)}%</b> complete${p.ip ? ` · +${pc(p.ip)}% in progress` : ''}${p.manual ? ` · +${pc(p.manual)}% manually added` : ''}${p.plan ? ` · +${pc(p.plan)}% planned` : ''}</span><span class="muted">${esc(hrs)}${m.gpa != null ? ` · ${m.gpa.toFixed(2)} GPA` : ''}</span></div>
      </div>`;
    }).join('');
    const hint = fromBanner.length ? `<div class="muted xs minor-hint">Your record lists your minor${fromBanner.length > 1 ? 's' : ''} as ${esc(fromBanner.join(', '))}, but this audit doesn't include ${fromBanner.length > 1 ? 'them' : 'it'}. Open your declared audit, or add the minor when you run a what-if in Workday.</div>` : '';
    return `<div class="minors"><div class="minors-h">${list.length > 1 ? 'Minors' : 'Minor'}</div>${rows}${hint}</div>`;
  }

  function actions(a) {
    const items = [];
    const ageDays = (Date.now() - Date.parse(a.capturedAt)) / 864e5;
    // Plan notices first, so it's clear why the Planned % is what it is.
    if (a.alreadyDone?.length) items.push({ kind: 'warn', icon: 'calendar', html: `<b>${esc(a.alreadyDone.map((p) => p.code).join(', '))}</b> ${a.alreadyDone.length > 1 ? 'are' : 'is'} in your plan but already ${a.alreadyDone.every((p) => p.inProgress) ? 'in progress' : 'completed'}, so ${a.alreadyDone.length > 1 ? "they don't" : "it doesn't"} count again.`, view: 'planner' });
    const sharing = (a.unplacedPlanned || []).filter((p) => p.sharesSlotWith);
    const noFit = (a.unplacedPlanned || []).filter((p) => !p.sharesSlotWith);
    if (sharing.length) items.push({ kind: 'plan', icon: 'calendar', html: sharing.map((p) => `<b>${esc(p.code)}</b> and <b>${esc(p.sharesSlotWith)}</b> are alternatives for the same requirement — only one counts.`).join(' '), view: 'planner' });
    if (noFit.length) items.push({ kind: 'plan', icon: 'calendar', html: `<b>${esc(noFit.map((p) => p.code).join(', '))}</b> ${noFit.length > 1 ? "don't" : "doesn't"} fill a remaining requirement in this audit.`, view: 'planner' });
    if (false && ageDays > 7) items.push({ kind: 'warn', icon: 'clock', html: `This audit was saved ${Math.round(ageDays)} days ago. <a href="${LINKS.runAudit}" >Run a new one</a> to make sure it's current.` });
    // Requirement titles sometimes end in a colon ("Senior Capstone:").
    const clean = (t) => String(t || '').replace(/[\s:]+$/, '');
    // What's still needed is the requirements list's job; here it's one line that opens it.
    const left = [];
    for (const r of a.requirements.filter((x) => x.status === 'notMet' && !x.heading)) {
      if (r.manual?.covers) {
        items.push({ kind: 'info', icon: 'pencil', html: `<b>${esc(clean(r.title))}</b> — you marked this as covered${r.manual.entry ? ` (${esc(window.OneStopManual.describe(r.manual.entry))})` : ''}. Workday still shows it unmet until your advisor files it.`, jump: r.id });
        continue;
      }
      if (r.planned?.covers) {
        const last = [...r.subrequirements.flatMap((s) => s.planned?.courses || []), ...(r.taggedPlan?.courses || [])].map((c) => c.term).sort().pop();
        items.push({ kind: 'plan', icon: 'calendar', html: `<b>${esc(clean(r.title))}</b> — your plan finishes it${last ? ` by ${esc(window.OneStopTerms.label(last))}` : ''}.`, jump: r.id });
        continue;
      }
      const open = r.subrequirements.filter((s) => s.status === 'notMet' && (s.needs || s.selectFrom.length));
      const need = [...new Set(open.map((s) => needText(s.needs)).filter(Boolean))].slice(0, 1).join('');
      left.push({ id: r.id || r.title, title: clean(r.title), need, total: /Total Hours/i.test(r.category || '') || /^UHOURS/.test(r.id || '') });
    }
    const ts = a.requirements.find((r) => /Thematic Sequence/i.test(r.title || ''));
    if (ts && /minor/i.test(ts.lines.join(' '))) items.push({ kind: 'info', icon: 'swap', html: `<b>Thematic sequence:</b> ${esc(ts.lines.join(' '))}. Workday marks it complete once the minor is finished and all grades are final.` });
    const shown = items.slice(0, 5);
    if (left.length) {
      left.sort((x, y) => x.total - y.total);
      const SHOW = 4;
      const names = left.slice(0, SHOW).map((x) => `<button class="link inline" data-act="jump" data-id="${esc(x.id)}">${esc(x.title)}</button>${x.need ? ` <span class="muted">(${esc(x.need)})</span>` : ''}`).join(', ');
      shown.push({ kind: 'warn', icon: 'alert', wide: true, html: `<b>Still needed:</b> ${names}${left.length > SHOW ? ` and ${left.length - SHOW} more` : ''}.`, showLeft: true });
    }
    if (!shown.length) return '';
    return `<section class="insights">${shown.map((i) => `<div class="ins ${i.kind}${i.wide ? ' wide' : ''}">${icon(i.icon)}<span>${i.html}</span>${i.jump ? `<button class="btn sm ghost" data-act="jump" data-id="${esc(i.jump)}">Show</button>` : i.showLeft ? `<button class="btn sm ghost" data-act="show-left">Show in list</button>` : i.view ? `<button class="btn sm ghost" data-act="goto" data-v="planner">Open planner</button>` : ''}</div>`).join('')}</section>`;
  }

  // What the marks on course chips mean, once, above the requirements.
  function reqLegend() {
    const Off = window.OneStopOfferings;
    if (!Off.state.index || !S.term) return '';
    const label = esc(window.OneStopTerms.label(S.term));
    const sample = (cls, extra = '') => `<span class="opt ${cls}" aria-hidden="true">ABC 101${extra}</span>`;
    return `<div class="req-legend">${Off.seatsFresh() ? `<span><i class="seat ok"></i>Open seats</span><span><i class="seat full"></i>All sections full</span>` : ''}
      <span>${sample('off')}Not offered ${label}</span><span>${sample('planned', `<small>${esc(window.OneStopTerms.short(S.term))}</small>`)}In your plan</span>
      <span class="muted">Click a course for its description, sections and seats</span></div>`;
  }

  // Which term's offerings the audit marks: the registration term, or another posted one (Summer, next Fall…).
  function offeringsTermPicker() {
    const P = window.PlannerView, T = window.OneStopTerms, list = P.offeringTerms();
    if (!S.term || list.length < 2) return '';
    const opts = list.includes(S.term) ? list : [...list, S.term].sort();
    return `<label class="off-term">Offerings for <select data-change="off-term" aria-label="Show offerings for term">${opts.map((t) => `<option value="${t}" ${t === S.term ? 'selected' : ''}>${esc(T.label(t))} · ${P.isLive(t) ? 'registration open' : 'classes posted'}</option>`).join('')}</select></label>`;
  }

  function offeringsStatus() {
    return offeringsTermPicker() + offeringsLine();
  }
  function offeringsLine() {
    const st = window.OneStopOfferings.state;
    const label = S.term ? window.OneStopTerms.label(S.term) : 'next term';
    const toggle = `<label class="off-toggle"><input type="checkbox" data-change="hide-off" ${S.hideOff ? 'checked' : ''} ${st.index ? '' : 'disabled'}> Hide courses not offered ${esc(label)}</label>`;
    if (st.loading) {
      const p = st.progress?.total ? Math.round((st.progress.seen / st.progress.total) * 100) : 0;
      return `<span class="off-status">${icon('refresh')}Checking ${esc(label)} offerings${st.progress?.partial ? ` for the ${st.progress.total || ''} subjects your audit needs` : ''}… <span class="mini-bar"><span style="width:${p}%"></span></span></span>${toggle}`;
    }
    if (st.error) return `<span class="off-status warn">${icon('alert')}Couldn't check offerings <button class="link" data-act="refresh-off">Retry</button></span>`;
    if (!st.index) return '';
    const idx = st.index;
    if (idx.partial && !idx.subjects.length) return `<span class="off-status">${icon('check')}Nothing still needed in this audit has a course list, so there's nothing to check against the ${esc(label)} schedule.</span>`;
    const scope = idx.partial ? ` for ${idx.subjects.length} subject${idx.subjects.length === 1 ? '' : 's'}` : '';
    const seats = window.OneStopOfferings.seatsFresh() ? '' : ' · seat counts hidden until refreshed';
    return `<span class="off-status" title="${idx.partial ? `Only the subjects your audit still needs: ${esc(idx.subjects.join(', '))}` : 'Every course on the schedule'}">${icon('check')}${esc(label)} offerings checked${scope} ${ago(new Date(idx.fetchedAt).toISOString())}${seats} <button class="link" data-act="refresh-off">Refresh</button></span>${toggle}`;
  }

  // Progress line for a requirement or part. uAchieve counts the same work in courses and hours, so "6 courses,
  // 18 hours" is one amount, not alternatives; when something is still needed, say how much is done out of the total
  // ("6 of 10 courses done · 4 to go") so a part with earned work doesn't read as finished.
  function progressText(earned, needs, parts, status) {
    // A finished requirement (including one the planner counts via an equivalent course) has nothing left to go.
    if (status === 'complete') needs = null;
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const gpa = earned?.gpa != null ? `${earned.gpa.toFixed(2)} GPA` : '';
    const out = [];
    if (needs?.courses && earned?.courses != null) out.push(`${earned.courses} of ${plural(earned.courses + needs.courses, 'course')} done · ${needs.courses} to go`);
    else if (needs?.hours && earned?.hours != null) out.push(`${earned.hours} of ${earned.hours + needs.hours} hours done · ${needs.hours} to go`);
    else if (needs?.subgroups && parts?.length) {
      // uAchieve's count is the parts still needed (some sections ask for any 2 of 4), not the total.
      const done = parts.filter((x) => x.status === 'complete').length;
      out.push(done ? `${plural(done, 'part')} done · ${needs.subgroups} to go` : `${plural(needs.subgroups, 'part')} to go`);
      if (earned?.hours != null) out.push(`${earned.hours} hrs earned`);
    } else {
      const e = [earned?.courses != null && plural(earned.courses, 'course'), earned?.hours != null && `${earned.hours} hrs`].filter(Boolean);
      if (e.length) out.push(`Earned ${e[0]}${e[1] ? ` (${e[1]})` : ''}`);
      if (needText(needs)) out.push(`Needs ${needText(needs)}`);
    }
    if (gpa) out.push(gpa);
    return out.join(' · ');
  }

  function needText(n) {
    if (!n) return '';
    const parts = [];
    if (n.courses) parts.push(`${n.courses} course${n.courses > 1 ? 's' : ''}`);
    if (n.hours) parts.push(`${n.hours} hours`);
    if (n.sets) parts.push(`${n.sets} set${n.sets > 1 ? 's' : ''}`);
    return parts.join(' or ');
  }

  // Miami Plan (or Global Miami Plan) requirements are shown together in one collapsible section.
  const isMiamiPlan = (r) => r.category === 'Miami Plan' || (/Miami Plan/i.test(r.title || '') && (r.heading || r.status === 'info'));
  const visible = (r) => S.filter === 'all' || r.status === 'notMet' || r.status === 'inProgress';

  function requirements(a) {
    const have = taken(a);
    const mp = a.requirements.filter(isMiamiPlan);
    let out = '', mpDone = false;
    for (const r of a.requirements) {
      if (isMiamiPlan(r)) {
        if (!mpDone) { out += miamiPlanGroup(mp, have); mpDone = true; }
        continue;
      }
      if (r.heading) { out += `<div class="pgroup-h head-row"><div><small>Section</small><h3>${esc(r.title)}</h3></div></div>`; continue; }
      if (visible(r)) out += requirement(r, have);
    }
    return out;
  }

  function miamiPlanGroup(reqs, have) {
    const head = reqs.find((r) => r.heading || r.status === 'info');
    const items = reqs.filter((r) => r !== head && r.progress);
    if (!items.length) return '';
    const title = /Global/i.test(head?.title || '') ? 'Global Miami Plan' : 'Miami Plan';
    const done = items.reduce((t, r) => t + r.progress.done, 0) / items.length;
    const ip = items.reduce((t, r) => t + r.progress.ip, 0) / items.length;
    const plan = items.reduce((t, r) => t + (r.progress.plan || 0), 0) / items.length;
    const manual = items.reduce((t, r) => t + (r.progress.manual || 0), 0) / items.length;
    const complete = items.filter((r) => r.status === 'complete').length;
    const statuses = items.map(shown);
    const status = complete === items.length ? 'complete' : statuses.includes('notMet') ? 'notMet' : statuses.includes('inProgress') ? 'inProgress' : statuses.includes('planned') ? 'planned' : 'manual';
    if (S.filter === 'left' && status === 'complete') return '';
    const open = S.open.has('grp:mp');
    const notes = (head?.lines || []).filter((l) => !/^\*/.test(l));
    return `<div class="req-group ${ST[status].cls} ${open ? 'open' : ''}" id="grp-mp">
      <button class="req-head group-head" data-act="toggle" data-id="grp:mp" aria-expanded="${open}">
        ${dot(status)}<span class="rh-title">${title}<small class="rh-cat">Liberal education · ${items.length} requirements</small></span>
        <span class="rh-count">${complete} of ${items.length} complete</span>
        ${meter({ done, ip, plan, manual })}
        ${pill(status)}${icon('chevron', 'chev')}
      </button>
      ${open ? `<div class="group-body">${notes.length ? `<div class="req-lines">${notes.map(esc).join('<br>')}</div>` : ''}${items.filter(visible).map((r) => requirement(r, have)).join('')}</div>` : ''}
    </div>`;
  }

  // Status to show: uAchieve's, except unfinished sections the plan fully covers show as Planned.
  const shown = (r) => (!['notMet', 'inProgress'].includes(r.status) ? r.status : r.manual?.covers ? 'manual' : r.planned?.covers ? 'planned' : r.status);
  const meter = (p) => `<span class="rh-meter" title="${Math.round(p.done * 100)}% done, ${Math.round(p.ip * 100)}% in progress${p.manual ? `, ${Math.round(p.manual * 100)}% manually added` : ''}${p.plan ? `, ${Math.round(p.plan * 100)}% planned` : ''}"><span class="bar"><span class="b-done" style="width:${p.done * 100}%"></span><span class="b-ip" style="width:${p.ip * 100}%"></span><span class="b-manual" style="width:${(p.manual || 0) * 100}%"></span><span class="b-plan" style="width:${(p.plan || 0) * 100}%"></span></span><small>${Math.round(p.done * 100)}%</small></span>`;
  const planChip = (p) => (window.PlannerView.regOf(p.code, p.term)?.status === 'waitlisted'
    ? `<button class="achip wait" data-act="drawer" data-code="${esc(p.code)}" data-term="${esc(p.term)}" title="Waitlisted for ${esc(window.OneStopTerms.label(p.term))}"><b>${esc(p.code)}</b><span>Waitlisted</span><small>${esc(window.OneStopTerms.short(p.term))}</small></button>`
    : planChipPlain(p));
  const planChipPlain = (p) => `<button class="achip plan" data-act="drawer" data-code="${esc(p.code)}" data-term="${esc(p.term)}" title="Planned for ${esc(window.OneStopTerms.label(p.term))}"><b>${esc(p.code)}</b><span>Planned</span><small>${esc(window.OneStopTerms.short(p.term))}</small></button>`;

  function requirement(r, have) {
    const id = r.id || r.title;
    const open = S.open.has(id);
    const prog = progressText(r.earned, r.needs, r.subrequirements, r.status);
    const ds = shown(r);
    return `<div class="req-block ${ST[ds]?.cls || ''} ${open ? 'open' : ''}" id="req-${esc(id)}">
      <button class="req-head" data-act="toggle" data-id="${esc(id)}" aria-expanded="${open}">
        ${dot(ds)}<span class="rh-title">${esc(r.title)}${r.category && r.category !== 'None' ? `<small class="rh-cat">${esc(r.category)}</small>` : ''}</span>
        <span class="rh-count">${esc(prog)}</span>
        ${r.progress && r.status !== 'complete' ? meter(r.progress) : ''}
        ${pill(ds)}${icon('chevron', 'chev')}
      </button>
      ${open ? `<div class="req-body">
        ${r.lines.length ? `<div class="req-lines">${r.lines.map(esc).join('<br>')}</div>` : ''}
        ${manualBlock(id, r.manual?.entry, r.status !== 'complete' && r.status !== 'info' && !r.manual?.covers, 'the whole requirement')}
        ${r.taggedPlan && !r.manual?.covers ? taggedPlanNote(r.taggedPlan) : ''}
        ${r.courses.length ? `<div class="applied flush">${r.courses.map(chip).join('')}</div>` : ''}
        ${r.subrequirements.map((s, i) => sub(r, s, i, have)).join('')}
        ${attrBlock(r, have)}
      </div>` : ''}
    </div>`;
  }

  // Planned courses counted toward a tag-based requirement (e.g. Signature Inquiries).
  function taggedPlanNote(tp) {
    const parts = [`${tp.hours} of ${tp.needHours} hours`];
    if (tp.needDepts) parts.push(`${tp.depts} of ${tp.needDepts} new department${tp.needDepts === 1 ? '' : 's'}`);
    return `<div class="applied">${tp.courses.map(planChip).join('')}</div>
      <div class="note ${tp.covers ? 'plan' : 'info'} sm">${icon('calendar')}<div>${tp.covers ? 'Your plan finishes this requirement.' : `Your plan covers ${parts.join(' · ')} here.`}
        <span class="muted xs">Counted from the courses' Miami Plan tags; Workday decides once you take them.</span></div></div>`;
  }

  // ───────── manual coverage ─────────
  // "Mark as covered": the student's own note that a requirement or part is met (another course, a minor, a waiver…).
  // Shown as Manually added, counted separately in degree progress, never sent anywhere or changed in uAchieve.
  function manualBlock(key, entry, allowed, what) {
    if (S.manualEdit === key) return manualForm(key);
    if (entry) {
      const M = window.OneStopManual;
      return `<div class="note manual sm">${icon('pencil')}<div><b>Manually added:</b> ${esc(M.describe(entry))}${entry.credits ? ` · ${esc(entry.credits)} cr` : ''}${entry.note && entry.kind !== 'other' ? `<div class="muted xs">“${esc(entry.note)}”</div>` : ''}
        <div class="muted xs">Your note from ${esc(new Date(entry.savedAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }))}. Workday won't count it until your advisor files it as an exception.</div></div>
        <span class="grow"></span><button class="link" data-act="manual-edit" data-key="${esc(key)}">Edit</button><button class="link danger" data-act="manual-remove" data-key="${esc(key)}">Remove</button></div>`;
    }
    return allowed ? `<div class="manual-add"><button class="link" data-act="manual-edit" data-key="${esc(key)}">${icon('pencil')}Mark ${esc(what)} as covered</button></div>` : '';
  }

  function manualForm(key) {
    const M = window.OneStopManual, d = S.manualDraft || {};
    const a = current()?.a;
    const taken = [...new Map([...(a?.transcript || []), ...(a?.current || [])].filter((c) => !c.excluded).map((c) => [c.code, c])).values()];
    const programs = [...new Set([...(S.banner?.curriculum?.Minor || []).map((m) => `${m} Minor`), ...(S.banner?.curriculum?.Major || []).map((m) => `${m} Major`),
      ...(a?.requirements || []).filter((r) => r.category === 'Minor').map((r) => r.title), ...Object.values(S.audits).map((x) => x.header.programTitle)])];
    const field = (name, label, html) => `<label class="mf"><span>${label}</span>${html}</label>`;
    const input = (name, ph = '', type = 'text', list = '') => `<input type="${type}" data-mfield="${name}" value="${esc(d[name] || '')}" placeholder="${esc(ph)}"${list ? ` list="${list}"` : ''}${type === 'number' ? ' min="0" max="20" step="1"' : ''}>`;
    const k = d.kind || 'course';
    const fields = {
      course: [field('course', 'Course that covers it', input('course', 'e.g. CEC 111', 'text', 'mf-courses')), field('credits', 'Credit hours', input('credits', 'optional', 'number')), field('confirmedBy', 'Who told you (optional)', input('confirmedBy', 'e.g. Dr. Smith, advisor'))],
      substitution: [field('course', 'Course used instead (optional)', input('course', 'e.g. CEC 112', 'text', 'mf-courses')), field('confirmedBy', 'Approved by', input('confirmedBy', 'e.g. Dr. Smith, advisor')), field('credits', 'Credit hours', input('credits', 'optional', 'number'))],
      program: [field('program', 'Minor or major that covers it', input('program', 'e.g. Computer Science Minor', 'text', 'mf-programs'))],
      credit: [field('source', 'Where the credit comes from', input('source', 'e.g. AP Calculus BC (5), Sinclair CC MAT 2270')), field('credits', 'Credit hours', input('credits', 'optional', 'number'))],
      placement: [field('source', 'Which exam or placement', input('source', 'e.g. Spanish placement into SPN 202'))],
      waiver: [field('confirmedBy', 'Waived by', input('confirmedBy', 'e.g. CEC Dean’s office'))],
      other: [],
    }[k];
    return `<div class="manual-form" data-mkey="${esc(key)}">
      <div class="mf-h">${icon('pencil')}<b>Mark as covered</b><span class="muted xs">Saved only on this device, shown as Manually added.</span></div>
      ${field('kind', 'Why is it covered?', `<select data-mfield="kind">${Object.entries(M.KINDS).map(([v, x]) => `<option value="${v}" ${k === v ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}</select>`)}
      <div class="mf-row">${fields.join('')}</div>
      ${field('note', k === 'other' ? 'Explain' : 'Note (optional)', `<textarea data-mfield="note" rows="2" placeholder="${k === 'other' ? 'What covers it, and who said so' : 'e.g. Advisor said CEC 111/112 replaced CEC 101/102 (email, Oct 2026)'}">${esc(d.note || '')}</textarea>`)}
      <datalist id="mf-courses">${taken.map((c) => `<option value="${esc(c.code)}">${esc(c.code)}${c.title ? ` — ${esc(c.title)}` : ''}${c.inProgress ? ' (in progress)' : c.grade ? ` (${esc(c.grade)})` : ''}</option>`).join('')}</datalist>
      <datalist id="mf-programs">${programs.map((p) => `<option value="${esc(p)}"></option>`).join('')}</datalist>
      <div class="mf-f"><button class="btn sm primary" data-act="manual-save" data-key="${esc(key)}">Save</button><button class="btn sm ghost" data-act="manual-cancel">Cancel</button>
        <span class="muted xs">To make it official, ask your advisor to file it as an exception in Workday.</span></div>
    </div>`;
  }

  // "REQ#name" -> the old "REQ#<position>" key for the same part, if a note is still saved there.
  function legacyKeyFor(key) {
    const [id, part] = String(key).split('#');
    if (part == null || /^\d+$/.test(part)) return null;
    const r = current()?.a.requirements.find((x) => x.id === id);
    const i = r ? r.subrequirements.findIndex((_, j) => window.OneStopManual.partKey(r, j) === key) : -1;
    return i >= 0 ? `${id}#${i}` : null;
  }

  async function saveManual(key, entry) {
    const k = notesKey(current().key);
    const all = { ...S.manual, [k]: { ...(S.manual[k] || {}) } };
    // A note saved before parts were keyed by name moves to its new key.
    const legacy = legacyKeyFor(key);
    if (legacy) delete all[k][legacy];
    if (entry) all[k][key] = entry; else delete all[k][key];
    S.manual = all;
    await chrome.storage.local.set({ manual: all });
    render();
  }

  // A term the way the rest of the page writes it: "25FL" -> "Fa '24" (anything else as given).
  const auditTermShort = (t) => { const code = window.OneStopTerms.fromAudit(t); return code ? window.OneStopTerms.short(code) : t || ''; };
  function chip(c) {
    const cls = c.excluded ? 'excl' : c.inProgress ? 'ip' : 'done';
    const why = c.registered ? ` — registered for ${window.OneStopTerms.label(c.registered)}, counts as in progress` : '';
    // Next term's registrations say Registered (in the in-progress blue); this semester's classes say In progress.
    const state = c.registered ? 'Registered' : c.inProgress ? 'In progress' : c.grade;
    return `<button class="achip ${cls}" data-act="drawer" data-code="${esc(c.code)}" title="${esc(c.title || '')}${esc(why)}${c.matchedAs ? ` — counted as ${esc(c.matchedAs)}` : ''}${c.excluded ? ' — not counted' : ''}">
      <b>${esc(c.code)}</b><span>${esc(state)}</span><small>${esc(auditTermShort(c.term))}</small>${c.matchedAs ? `<small>→ ${esc(c.matchedAs)}</small>` : ''}</button>`;
  }

  function optionLabel(item) {
    if (item.code) return null;
    if (item.subject) return `Any ${item.subject} course`;
    if (item.range) return `${item.range.subject} ${item.range.from}–${item.range.to}`;
    return null;
  }

  // One course option chip: seat dot, planned term, not-offered styling, and Miami Plan areas in the tooltip.
  function optButton(c, key, have, off = false, summary = null) {
    const pt = !have.has(c) && window.PlannerView.plannedTermOf(c);
    const o = window.OneStopOfferings.lookup(c) || summary;
    const seat = o && !have.has(c) && window.OneStopOfferings.seatsFresh() ? `<i class="seat ${o.open > 0 ? 'ok' : 'full'}" title="${o.open > 0 ? `${o.open} open seats in ${o.sections} section${o.sections > 1 ? 's' : ''}` : 'All sections full'}"></i>` : '';
    const mp = o ? libEd(c, []).map((x) => x.short).join(', ') : '';
    const title = (pt ? `Planned for ${window.OneStopTerms.label(pt)}` : off ? `Not offered in ${window.OneStopTerms.label(S.term)}` : o ? `${o.title}${window.OneStopOfferings.seatsFresh() ? ` · ${o.open} open seats` : ''}` : '') + (mp ? ` · Counts toward: ${mp}` : '');
    return `<button class="opt ${have.has(c) ? 'had' : ''} ${pt ? 'planned' : ''} ${off ? 'off' : ''} ${S.course?.key === key && S.course.code === c ? 'on' : ''}" data-act="course" data-key="${esc(key)}" data-code="${esc(c)}"${title ? ` title="${esc(title)}"` : ''}>${have.has(c) ? icon('check') : ''}${seat}${esc(c)}${pt ? `<small>${esc(window.OneStopTerms.short(pt))}</small>` : ''}</button>`;
  }

  // uAchieve leaves some Miami Plan requirements without a course list ("See the General Bulletin"), e.g. Signature
  // Inquiries. Fill them from the term index: offered courses whose Banner attribute matches the requirement.
  // Attribute code -> name: from the whole-term index when it was loaded, else Banner's attribute list for the term
  // (one small request, fetched the first time it's needed).
  function attrNames() {
    const idx = window.OneStopOfferings.state.index;
    if (idx?.attrNames && !idx.partial) return idx.attrNames;
    const T = window.OneStopTagLists;
    // Attribute codes and names are the same every term, so names read for one term still serve after the
    // offerings term changes (the tag-list store forgets them when it switches terms).
    if (T.state.names) attrNamesSeen = T.state.names;
    else if (!attrNamesSeen && S.term) T.names(S.term).catch(() => {});
    return attrNamesSeen;
  }
  let attrNamesSeen = null;

  function attrAreas(r) {
    // Only where something is still needed: in-progress areas are already being filled by this term's courses.
    if (!isMiamiPlan(r) || r.heading || r.planned?.covers || r.manual?.covers) return [];
    if (r.status !== 'notMet' && !r.subrequirements.some((x) => x.status === 'notMet')) return [];
    if (r.subrequirements.some((x) => x.status !== 'complete' && x.selectFrom.length)) return [];
    const names = attrNames();
    if (!names) return [];
    const plan = auditPlan();
    const all = Object.entries(names).map(([c, n]) => [c, unescape(n)]).filter(([, n]) => plan.name.test(n));
    const text = [r.title, ...r.subrequirements.filter((x) => x.status !== 'complete').map((x) => x.title)].join(' ');
    if (/Signature Inquir/i.test(text)) return all.filter(([, n]) => /^SI\s*-/i.test(n));
    const lower = text.toLowerCase();
    return all.filter(([, n]) => {
      const area = n.replace(/^(PA|FND|SI)\s*-\s*/i, '').replace(/intercult'l/i, 'intercultural').toLowerCase();
      return area.length > 3 && lower.includes(area);
    });
  }

  // For the plan overlay: tag-based requirements (their Banner attribute codes) and each course's tags, from the
  // offerings index, any loaded tag list, and sections the planner has loaded.
  function tagOptions(audit) {
    const tagged = {};
    for (const r of audit.requirements) { const areas = attrAreas(r); if (areas.length) tagged[r.id] = areas.map(([c]) => c); }
    const tagsFor = (code) => {
      const set = new Set(window.OneStopOfferings.state.index?.courses?.[code]?.attrs || []);
      for (const [c, l] of Object.entries(window.OneStopTagLists.state.lists)) if (l.courses?.[code]) set.add(c);
      for (const x of window.PlannerView.attrsFor(code)) set.add(x);
      return [...set];
    };
    return { tagged, tagsFor };
  }

  function attrBlock(r, have) {
    const areas = attrAreas(r);
    if (!areas.length) return '';
    const idx = window.OneStopOfferings.state.index, T = window.OneStopTagLists;
    const full = idx && !idx.partial;
    // Without the whole-term index, load each area's courses with one attribute search (only for this open section).
    if (!full) T.ensure(S.term, areas.map(([code]) => code)).catch(() => {});
    const key = `${r.id}#attr`;
    const termShort = window.OneStopTerms.short(S.term);
    const list = areas.map(([code, name]) => {
      const source = full ? idx.courses : T.get(code)?.courses;
      const id = `${r.id}|${code}`;
      if (!source) {
        const err = T.state.errors[code];
        return `<div class="attr-area"><div class="attr-h"><b>${esc(name)}</b><small>${err ? `Couldn't load: ${esc(err)} <button class="link" data-act="tag-retry" data-code="${esc(code)}">Retry</button>` : 'Loading…'}</small></div></div>`;
      }
      const courses = Object.entries(source).filter(([c, v]) => (full ? v.attrs?.includes(code) : true) && !have.has(c)).map(([c]) => c).sort();
      if (!courses.length) return '';
      const open = S.attrOpen.has(id) || areas.length === 1;
      return `<div class="attr-area ${open ? 'open' : ''}">
        <button class="attr-h" data-act="attr-area" data-id="${esc(id)}" aria-expanded="${open}">${icon('chevron', 'chev')}<b>${esc(name)}</b><small>${courses.length} offered ${esc(termShort)}</small></button>
        ${open ? optList(id, courses.map((c) => optButton(c, key, have, false, source[c])).join(''), courses.length, S.course?.key === key) : ''}</div>`;
    }).join('');
    if (!list) return '';
    return `<div class="opts attr-opts"><div class="opts-h">Offered ${esc(window.OneStopTerms.label(S.term))} with a matching Miami Plan tag</div>
      ${list}${S.course?.key === key ? coursePanel(S.course.code) : ''}</div>`;
  }

  // A list of course chips. Past CLAMP chips it shows two rows and a "Show all" button (kept open per list), unless a
  // course from it is open below.
  const CLAMP = 24;
  function optList(key, html, count, keepOpen) {
    if (count <= CLAMP || S.optAll.has(key) || keepOpen) return `<div class="opt-list">${html}</div>${S.optAll.has(key) && count > CLAMP ? `<button class="link xs opt-more" data-act="opt-less" data-key="${esc(key)}">Show fewer</button>` : ''}`;
    return `<div class="opt-list clamped">${html}</div><button class="link xs opt-more" data-act="opt-all" data-key="${esc(key)}">Show all</button>`;
  }

  function sub(r, s, i, have) {
    const key = `${r.id || r.title}#${i}`;
    // Mark each option by next term's offerings (one cached whole-term Banner search, see lib/offerings.js).
    const Off = window.OneStopOfferings;
    const termShort = S.term ? window.OneStopTerms.short(S.term) : 'next term';
    let offered = 0, listed = 0, chips = 0;
    // How useful an option is right now, for ordering a long list: open seats, then full, then not offered or taken.
    // The order holds whether the list is clamped or shown in full.
    const rank = (item) => {
      if (optionLabel(item)) return 0;
      const ranks = (item.any || item.all || [item.code]).map((c) => {
        if (have.has(c)) return 4;
        if (window.PlannerView.plannedTermOf(c)) return 0;
        const o = Off.lookup(c);
        return o ? (o.open > 0 ? 1 : 2) : o === false ? 3 : 2;
      });
      return item.all ? Math.max(...ranks) : Math.min(...ranks);
    };
    const total = s.selectFrom.reduce((t, item) => t + (optionLabel(item) ? 1 : (item.any || item.all || [item.code]).length), 0);
    const items = total > CLAMP ?s.selectFrom.map((item, k) => [item, rank(item), k]).sort((x, y) => x[1] - y[1] || x[2] - y[2]).map(([item]) => item) : s.selectFrom;
    const opts = items.map((item) => {
      const label = optionLabel(item);
      if (label) {
        const inSub = item.subject ? Off.inSubject(item.subject) : item.range ? Off.inSubject(item.range.subject, item.range.from, item.range.to) : null;
        return `<span class="opt wild">${esc(label)}${item.note ? ` <small>${esc(item.note)}</small>` : ''}${inSub ? ` <small>· ${inSub.length} offered ${esc(termShort)}</small>` : ''}</span>`;
      }
      let codes = item.any || item.all || [item.code];
      const isOff = (c) => !have.has(c) && !window.PlannerView.plannedTermOf(c) && Off.lookup(c) === false;
      for (const c of codes) if (!have.has(c)) { listed++; if (Off.lookup(c)) offered++; }
      if (S.hideOff && !item.all) codes = codes.filter((c) => !isOff(c));
      if (!codes.length) return '';
      chips += codes.length;
      const joiner = item.all ? ' + ' : ' or ';
      return `<span class="opt-group">${codes.map((c) => optButton(c, key, have, isOff(c))).join(`<span class="joiner">${joiner}</span>`)}${item.note ? `<small class="muted"> (${esc(item.note)})</small>` : ''}</span>`;
    }).join('');
    const offSummary = Off.state.index && listed > 1 ? ` <span class="off-sum">· ${offered} of ${listed} offered ${esc(window.OneStopTerms.label(S.term))}</span>` : '';
    const panel = S.course?.key === key ? coursePanel(S.course.code) : '';
    const ss = s.status === 'complete' ? s.status : s.manual || r.manual?.covers ? 'manual' : s.planned?.covers ? 'planned' : s.status;
    // The part's own "covered" note or form shows in full; the link to add one sits quietly in the part's header.
    const pk = window.OneStopManual.partKey(r, i);
    const canMark = !r.manual?.entry && s.status !== 'complete' && s.status !== 'info';
    const partBlock = r.manual?.entry || (!s.manual && S.manualEdit !== pk) ? '' : manualBlock(pk, s.manual, canMark, 'this part');
    const partMark = canMark && !s.manual && S.manualEdit !== pk ? `<button class="link mark-part" data-act="manual-edit" data-key="${esc(pk)}" title="Note that something else covers this part (saved only on this device)">${icon('pencil')}Mark covered</button>` : '';
    return `<div class="rule ${ST[ss]?.cls || ''}">
      <div class="rule-h">${dot(ss)}<span class="rule-label">${s.number ? `${esc(s.number)}) ` : ''}${esc(s.title || 'Requirement')}</span>
        ${partMark}<span class="rule-prog">${esc(progressText(s.earned, s.needs, null, s.status))}</span></div>
      ${s.courses.length || s.planned ? `<div class="applied">${s.courses.map(chip).join('')}${(s.planned?.courses || []).map(planChip).join('')}</div>` : ''}
      ${s.planned && s.status !== 'complete' ? `<div class="note ${s.planned.covers ? 'plan' : 'info'} sm">${icon('calendar')}<div>${s.planned.covers ? 'Your plan finishes this part.' : s.needs ? `Your plan covers ${s.planned.units} of ${needText(s.needs)} here.` : "Planned here toward this requirement's hours."}</div></div>` : ''}
      ${partBlock}
      ${opts ? `<div class="opts"><div class="opts-h">${s.status === 'notMet' ? 'Choose from' : 'Options'}${offSummary}</div>${optList(key, opts, chips, !!panel)}
        ${s.notFrom.length ? `<div class="muted xs">Not from: ${s.notFrom.map(esc).join(', ')}</div>` : ''}${panel}</div>` : ''}
    </div>`;
  }

  // A course's sections, one term at a time. The term chips choose the term (the registration term first), and
  // Add to plan on a section is the way into the plan. A term with no published sections (later terms, Workday
  // terms) shows when the course last ran and lets the student plan it without a time. Banner Browse Classes first,
  // Course List as backup (same source as the planner), on the campuses the student chose.
  const courseKey = (c = S.course) => `${c.code}|${c.term}|${(c.extra || []).join(',')}`;
  const TERM_TAG = { live: 'Registration open', published: 'Classes posted', unpublished: 'Not posted', workday: 'Classes posted' };
  function termChips(code, view) {
    const P = window.PlannerView;
    const terms = P.ready() ? [...P.chipTerms()] : [view];
    if (!terms.includes(view)) terms.unshift(view);
    const plannedTerm = P.plannedTermOf(code);
    return `<div class="term-chips" role="tablist" aria-label="Term">${terms.map((t) => {
      const st = P.ready() ? P.termStatus(t) : 'live';
      return `<button role="tab" class="tchip ${t === view ? 'on' : ''} ${st} ${plannedTerm === t ? 'planned' : ''} ${P.isShort(t) ? 'short' : ''}" aria-selected="${t === view}" data-act="course-term" data-term="${t}">`
        + `<span>${esc(window.OneStopTerms.label(t))}</span><small>${P.ready() && P.regOf(code, t)?.status === 'registered' ? `${icon('check')}Registered` : P.ready() && P.regOf(code, t)?.status === 'waitlisted' ? `${icon('clock')}Waitlisted` : plannedTerm === t ? `${icon('check')}Planned` : esc(TERM_TAG[st])}</small></button>`;
    }).join('')}</div>`;
  }
  function campusPicker() {
    const Sec = window.OneStopSections;
    const mine = S.campuses || ['Oxford'];
    const extra = S.course?.extra || [];
    const label = mine.length === 1 ? mine[0] : mine.length === 2 ? mine.join(' and ') : `${mine.length} campuses`;
    return `<div class="campus-pick">
      <button class="btn sm ghost" data-act="campus-menu" aria-expanded="${!!S.campusOpen}">Campus: ${esc(label)}${extra.length ? ` <span class="muted">+ ${esc(extra.join(', '))}</span>` : ''} ${icon('chevron')}</button>
      ${S.campusOpen ? `<div class="campus-menu" role="group" aria-label="Campuses you'd take classes on">
        ${Sec.CAMPUSES.map((c) => `<label><input type="checkbox" data-campus="${esc(c)}" ${mine.includes(c) ? 'checked' : ''}> ${esc(c)}</label>`).join('')}
        <div class="muted xs">Applies to every course and the planner.</div></div>` : ''}
    </div>`;
  }
  // "TR 8:30a–9:50a, MWF 10:05a–10:55a" from a term's sections (distinct times).
  const timesOf = (rows) => [...new Set(rows.map((x) => x.meetings.filter((m) => m.days).map((m) => `${m.days} ${fmtTime(m.start)}–${fmtTime(m.end)}`).join(' + ') || x.modeShort || 'TBA'))];
  // drawer: { status, counts } HTML when the panel is the course drawer, which leads with what the course is and
  // where it counts, then its terms and sections.
  function coursePanel(code, drawer = null) {
    const P = window.PlannerView;
    const view = S.course.term || S.term;
    const label = view ? window.OneStopTerms.label(view) : 'the upcoming term';
    const data = S.sections[courseKey()];
    ensureDetails(code);
    const det = S.details[code];
    const title = data?.rows?.[0]?.title || det?.title || P.titleFor(code) || '';
    const descHtml = det === undefined ? `<div class="cp-desc muted sm"><span class="spinner"></span> Loading the course description…</div>`
      : det.desc || det.preText ? `<div class="cp-desc">${esc(det.desc || '')}${det.preText ? `<div class="cp-pre"><b>Prerequisites:</b> ${esc(det.preText)}</div>` : ''}${det.coreq ? `<div class="cp-pre"><b>Corequisites:</b> ${esc(det.coreq)}</div>` : ''}</div>` : '';
    const lead = (meta) => `<div class="cp-h"><b>${esc(code)}</b><span class="cp-title">${esc(title)}</span>${drawer ? '' : `<span class="muted">${meta}</span>`}
        ${campusPicker()}<button class="icon-btn sm" data-act="close-course" aria-label="Close">${icon('x')}</button></div>
      ${drawer ? `${drawer.status}${descHtml}${drawer.counts}<div class="dr-h">Sections${meta ? ` <span class="dr-meta">· ${meta}</span>` : ''}</div>` : ''}
      <div class="cp-terms">${termChips(code, view)}</div>`;
    if (!data) return `<div class="cpanel ${drawer ? 'in-drawer' : ''}">${lead('')}<div class="cp-loading"><span class="spinner"></span>Loading ${esc(label)} sections…</div>${drawer ? '' : descHtml}</div>`;
    if (data.error) return `<div class="cpanel ${drawer ? 'in-drawer' : ''}">${lead('')}<div class="cp-loading">Couldn't load sections: ${esc(data.error)} <button class="link" data-act="retry-course" data-code="${esc(code)}">Retry</button></div></div>`;
    const status = P.ready() ? P.termStatus(view) : 'live';
    const showRows = data.published && data.rows.length;
    const campuses = [...new Set([...(S.campuses || ['Oxford']), ...(S.course.extra || [])])];
    const wait = data.rows.some((x) => x.waitCapacity);
    // The section in the plan: the one picked, or the one the planner chose to avoid conflicts.
    const plannedTerm = P.plannedTermOf(code), plannedCrn = P.usedCrn(code, view);
    // Already registered (or waitlisted) in this term: that section says so, with Drop; no second registration.
    const mine = status === 'live' ? P.regOf(code, view) : null;
    const held = (r) => `<button class="rchip ${r.status === 'registered' ? 'reg' : 'wait'}" data-act="goto" data-v="register" data-tab="${view}" data-target="${r.status === 'registered' ? 'reg-schedule' : 'reg-waitlists'}">${icon(r.status === 'registered' ? 'check' : 'clock')}${r.status === 'registered' ? 'Registered' : `Waitlisted${r.waitlistPosition ? ` #${esc(r.waitlistPosition)}` : ''}`}</button>
      <button class="btn sm ghost" data-act="drop" data-code="${esc(code)}" data-crn="${esc(r.crn)}" data-term="${view}">${r.status === 'registered' ? 'Drop' : 'Leave waitlist'}</button>`;
    // Time-conflict check against the sections chosen for the other courses in this term's plan.
    const others = P.others(code, view);
    const clashOf = (x) => others.filter((o) => window.OneStopSchedule.overlaps(o.section, x)).map((o) => o.code);
    const planBtn = (x) => (mine ? '' : plannedCrn === x.crn
      ? `<button class="btn sm on" data-act="unplan" data-code="${esc(code)}" data-term="${view}" title="In your ${esc(label)} plan — click to remove">${icon('x')}Remove from plan</button>`
      : plannedTerm === view
        ? `<button class="btn sm" data-act="switch-section" data-code="${esc(code)}" data-crn="${esc(x.crn)}" title="${plannedCrn ? 'Switch your plan to' : 'Plan'} section ${esc(x.section)}">${icon('swap')}${plannedCrn ? 'Switch' : 'Use'}</button>`
        : `<button class="btn sm" data-act="plan-section" data-code="${esc(code)}" data-crn="${esc(x.crn)}">${icon('calendar')}Add to plan</button>`);
    // Open seats: Register. Full with room on the waitlist: Join waitlist (in Banner). Full with no waitlist room:
    // Request override, Miami's route for closed sections (a Registration Override Request in Course List).
    const regBtn = (x, clash) => {
      const full = x.open != null && x.open <= 0;
      // Course List (the backup source) doesn't say whether a section has a waitlist: keep the plain Register button.
      const waitKnown = x.waitCapacity != null;
      const waitRoom = (x.waitCapacity || 0) > 0 && (x.waitOpen ?? x.waitCapacity - (x.waitCount || 0)) > 0;
      if (full && waitKnown && !waitRoom) {
        const sent = (overridesFor(view)?.rows || []).find((r) => r.code === code && (!r.sections?.length || r.sections.some((y) => y.section === x.section)));
        if (sent) return `<button class="rchip ${/approved/i.test(sent.status) ? 'reg' : /denied|expired/i.test(sent.status) ? 'bad' : 'wait'}" data-act="goto" data-v="register" data-tab="${view}" data-target="reg-overrides" title="See it under Registration › Override requests">${icon('send')}Override ${esc(String(sent.status).toLowerCase())}</button>`;
        return `<button class="btn sm override" data-act="override" data-code="${esc(code)}" data-crn="${esc(x.crn)}" data-section="${esc(x.section)}" title="This section is full${x.waitCapacity ? ' and so is its waitlist' : ''}. Sends an override request to the department.">${icon('lock')}Request override</button>`;
      }
      const label = full && waitKnown ? 'Join waitlist' : clash.length ? 'Register anyway' : 'Register';
      const title = full && waitKnown ? 'Puts you on the waitlist now'
        : clash.length ? `Overlaps ${clash.join(', ')} in your plan — you can't hold both` : 'Registers you for this section now';
      return `<button class="btn sm ${clash.length && !full ? 'warn' : 'primary'}" data-act="register" data-code="${esc(code)}" data-crn="${esc(x.crn)}" data-clash="${esc(clash.join(', '))}" title="${esc(title)}">${icon('send')}${label}</button>`;
    };
    const rows = data.rows.map((x) => { const clash = mine ? [] : clashOf(x); return `<tr class="${mine?.crn === x.crn || (!mine && plannedCrn === x.crn) ? 'in-plan' : ''}">
      <td title="CRN ${esc(x.crn)}"><b>${esc(x.section)}</b></td>
      <td>${x.meetings.filter((m) => m.days).map((m) => `<span class="nw">${esc(m.days)} ${fmtTime(m.start)}–${fmtTime(m.end)}</span>`).join('<br>') || (x.mode ? '' : esc(x.method || 'TBA'))}${modeTag(x)}${clash.length ? `<div class="clash-note">${icon('alert')}Conflicts with ${esc(clash.join(', ')).replace(/ (\d)/g, '&nbsp;$1')}</div>` : ''}</td>
      <td class="nw">${esc([...new Set(x.meetings.map((m) => m.room).filter(Boolean))].join(', '))}</td>
      ${campuses.length > 1 ? `<td>${esc(x.campus || 'Oxford')}</td>` : ''}
      <td>${esc(x.instructor || 'Staff')}</td>
      <td class="nw">${x.capacity != null ? `${x.open <= 0 ? `<span class="neg">Full</span>${x.open < 0 ? ` <span class="muted xs" title="More students are enrolled than the section's capacity">${-x.open} over</span>` : ''}` : `${x.open} open`} <span class="muted">/ ${x.capacity}</span>${x.reserved ? ' <span class="muted xs" title="Some seats are reserved for specific students">reserved</span>' : ''}` : '—'}</td>
      ${wait ? `<td class="nw">${x.waitCapacity ? `${x.waitCount} <span class="muted">/ ${x.waitCapacity}</span>` : '—'}</td>` : ''}
      <td class="act">${planBtn(x)}
        ${status === 'live' ? (mine ? (mine.crn === x.crn ? held(mine) : '') : regBtn(x, clash)) : ''}</td></tr>`; }).join('');
    const badges = libEd(code, data.rows);
    const where = () => (campuses.length === 1 ? `at ${esc(campuses[0])}` : 'on your campuses');
    // Sections on campuses the student didn't choose: say where, and offer to show them for this course.
    const away = Object.entries(data.elsewhere || {});
    const awayHtml = away.map(([c, n]) => `${n} at ${esc(c)} <button class="link" data-act="campus-extra" data-campus="${esc(c)}">Show</button>`).join(' · ');
    // Planning without a time: the way in when there are no sections to pick.
    const untimedBtn = plannedTerm === view
      ? `<button class="btn sm on" data-act="unplan" data-code="${esc(code)}" data-term="${view}">${icon('x')}Remove from ${esc(label)}</button>`
      : `<button class="btn sm" data-act="plan-untimed" data-code="${esc(code)}" data-term="${view}">${icon('calendar')}${plannedTerm ? 'Move' : 'Add'} to ${esc(label)} without a time</button>`;
    let body;
    if (showRows) {
      body = `<div class="secs"><table><thead><tr><th>Sec</th><th>Days &amp; times</th><th>Room</th>${campuses.length > 1 ? '<th>Campus</th>' : ''}<th>Instructor</th><th>Seats</th>${wait ? '<th>Waitlist</th>' : ''}<th></th></tr></thead><tbody>${rows}</tbody></table></div>
        ${awayHtml ? `<div class="muted xs cp-away">Also offered: ${awayHtml}</div>` : ''}`;
    } else {
      const why = data.published ? `${esc(code)} isn't offered ${where()} in ${esc(label)}.`
        : `${esc(label)} sections aren't published yet.`;
      const last = data.published ? ''
        : !data.sourceTerm ? 'There is no earlier schedule for this season to compare with.'
        : data.rows.length ? `Last offered ${esc(window.OneStopTerms.label(data.sourceTerm))}: ${data.rows.length} section${data.rows.length === 1 ? '' : 's'} · ${esc(timesOf(data.rows).slice(0, 3).join(', '))}${timesOf(data.rows).length > 3 ? ', …' : ''}`
        : `Not offered ${where()} in ${esc(window.OneStopTerms.label(data.sourceTerm))} either, so it may not run this season.`;
      body = `<div class="cp-empty"><div>${why}${awayHtml ? ` Other campuses: ${awayHtml}.` : ''}</div>${last ? `<div class="muted sm">${last}</div>` : ''}
        <div class="cp-empty-f">${untimedBtn}${plannedTerm === view ? '' : `<span class="muted xs">${data.published ? 'It goes in your plan and roadmap with no time on the calendar.' : `It goes in your plan and roadmap now${status === 'workday' ? '' : ", and you pick a section once they're out"}.`}</span>`}</div></div>`;
    }
    const meta = showRows ? `${esc(label)} · ${data.rows.length} section${data.rows.length === 1 ? '' : 's'} · ${status === 'live' ? 'live seats' : 'posted'}` : '';
    return `<div class="cpanel ${drawer ? 'in-drawer' : ''}">
      ${lead(meta)}
      ${plannedTerm && plannedTerm !== view ? `<div class="muted xs cp-planned">${icon('calendar')}<button class="link xs inline" data-act="goto" data-v="planner" data-tab="${plannedTerm}">In your plan for ${esc(window.OneStopTerms.label(plannedTerm))}</button>${P.plannedEntry(code, plannedTerm)?.untimed ? ' (no time yet)' : ''}. Adding it here moves it.</div>` : ''}
      ${badges.length ? `<div class="mp-badges"><span class="muted xs">Miami Plan tags</span>${badges.map((x) => `<span class="tag mp" title="${esc(x.name)}${x.some ? ' — only some sections' : ''}">${esc(x.short)}${x.some ? '*' : ''}</span>`).join('')}</div>` : ''}
      ${data.note ? `<div class="muted xs">${esc(data.note)}</div>` : ''}
      ${drawer ? '' : descHtml}
      ${body}
      ${showRows && status === 'live' && mine ? `<div class="note info sm">${icon('info')}<div>${mine.status === 'registered'
        ? `You're registered in section ${esc(mine.section || '')}. To switch, drop it first, then register for the new section here.`
        : `You're on the waitlist for section ${esc(mine.section || '')}. To take an open section instead, leave the waitlist first, then register here.`}</div></div>` : ''}
      ${showRows && status === 'live' && !mine ? `<div class="muted xs"><b>Register</b> signs you up right away, and the class counts as In progress on your audit.${data.rows.some((x) => x.open != null && x.open <= 0) ? ' A full section puts you on its waitlist, or <b>Request override</b> asks the department for a seat.' : ''}</div>` : ''}
    </div>`;
  }

  // Course description, prerequisites and corequisites (the catalog text saved for the demo), loaded once.
  function ensureDetails(code) {
    if (code in S.details || S.detailsLoading.has(code)) return;
    S.detailsLoading.add(code);
    fetch(`/fake-banner/api/course-info?code=${encodeURIComponent(code)}`).then((r) => r.json())
      .then((d) => { S.details[code] = d.error ? {} : { title: d.title, desc: d.desc, preText: d.pre, coreq: d.coreq }; })
      .catch(() => { S.details[code] = {}; })
      .finally(() => { S.detailsLoading.delete(code); softRender(); });
  }

  // ───────── course drawer ─────────
  // Any course code on any page opens this: what the course is, where you stand with it, which requirements it
  // counts toward (each one opens the audit there), and its sections with Add to plan and Register.
  const $drawer = Object.assign(document.createElement('div'), { className: 'drawer-wrap', hidden: true });
  document.body.appendChild($drawer);
  function drawerParts(code) {
    const P = window.PlannerView, T = window.OneStopTerms, a = S.lastA;
    // A registration for the course in any open term (Winter, Spring or Summer).
    const live = P.ready() ? P.liveTerms() : [];
    const term = live.find((t) => P.regOf(code, t)?.status === 'registered') || live.find((t) => P.regOf(code, t)) || P.regTerm();
    const had = a ? taken(a).get(code) : null;
    const reg = term && P.ready() ? P.regOf(code, term) : null;
    const pt = P.plannedTermOf(code);
    const go = icon('chevron', 'kv-go');
    const termOf = (c) => (T.fromAudit(c.term) ? T.label(T.fromAudit(c.term)) : c.term);
    let status = '';
    if (had && !had.inProgress) status = `<div class="dr-status done">${icon('check')}<span>Completed · ${esc(had.grade || '')} · ${esc(termOf(had))}</span></div>`;
    else if (reg?.status === 'registered') status = `<button class="dr-status ip" data-act="goto" data-v="register" data-tab="${term}" data-target="reg-schedule">${icon('clock')}<span>Registered for ${esc(T.label(term))} · section ${esc(reg.section || '')} · <b>In progress</b> on your audit</span>${go}</button>`;
    else if (had?.inProgress) status = `<button class="dr-status ip" data-act="goto" data-v="planner" data-tab="${esc(T.fromAudit(had.term) || '')}">${icon('clock')}<span>You're taking it now · ${esc(termOf(had))}</span>${go}</button>`;
    else if (reg?.status === 'waitlisted') status = `<button class="dr-status wait" data-act="goto" data-v="register" data-tab="${term}" data-target="reg-waitlists">${icon('clock')}<span>On the ${esc(T.label(term))} waitlist${reg.waitlistPosition ? ` · #${esc(reg.waitlistPosition)}` : ''}</span>${go}</button>`;
    else if (pt) status = `<button class="dr-status plan" data-act="goto" data-v="planner" data-tab="${pt}">${icon('calendar')}<span>In your plan for ${esc(T.label(pt))}</span>${go}</button>`;
    const waitlisted = live.some((t) => P.regOf(code, t)?.status === 'waitlisted');
    const KIND = { done: 'Counted', ip: 'In progress', planned: waitlisted ? 'Waitlisted' : 'Planned', option: 'Can count' };
    const list = a ? P.countsToward(a, code) : [];
    const counts = `<div class="dr-counts"><div class="dr-h">Counts toward</div>${list.length
      ? list.map((x) => `<button class="ct-row" data-act="jump" data-id="${esc(x.id)}" title="Show it in your degree progress"><span class="ct-kind k-${x.kind === 'planned' && waitlisted ? 'wait' : x.kind}">${KIND[x.kind]}</span><span class="ct-t">${esc(x.title)}${x.part ? `<small>${esc(String(x.part).replace(/:$/, ''))}</small>` : ''}</span>${go}</button>`).join('')
      : '<p class="muted sm">No requirement left in this audit lists it, so it would count as an elective toward your total hours.</p>'}</div>`;
    return { status, counts };
  }
  function drawDrawer() {
    const open = S.course?.key === 'drawer' && !S.booting;
    document.body.classList.toggle('drawer-open', open);
    if (!open) { if (!$drawer.hidden) { $drawer.hidden = true; $drawer.innerHTML = ''; } return; }
    const scroll = $drawer.querySelector('.drawer')?.scrollTop || 0;
    $drawer.innerHTML = `<div class="drawer-scrim" data-act="close-course"></div>
      <aside class="drawer" role="dialog" aria-modal="true" aria-label="${esc(S.course.code)}">${coursePanel(S.course.code, drawerParts(S.course.code))}</aside>`;
    $drawer.hidden = false;
    $drawer.querySelector('.drawer').scrollTop = scroll;
  }
  function openDrawer(code, term) {
    const P = window.PlannerView;
    const chips = P.ready() ? P.chipTerms() : [];
    const pt = P.plannedTermOf(code);
    S.course = { key: 'drawer', code, term: term && chips.includes(term) ? term : pt && chips.includes(pt) ? pt : S.term, extra: [] };
    S.campusOpen = false;
    return loadCourse();
  }

  // ───────── going places ─────────
  // A link to another tab and a spot on it (a card id); the spot is briefly highlighted.
  function flash(el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1800); }
  // Smooth scroll to a spot; if the browser doesn't animate it (a background tab), jump there instead.
  function scrollToEl(el, block = 'start') {
    el.scrollIntoView({ behavior: 'smooth', block });
    setTimeout(() => { const r = el.getBoundingClientRect(); if (r.top < 0 || r.top > innerHeight * 0.6) el.scrollIntoView({ block }); }, 700);
  }
  function goto(v, target, tab) {
    if (S.course?.key === 'drawer') S.course = null;
    S.view = v;
    if (v === 'planner' && tab) window.PlannerView.openTab(tab);
    if (v === 'register' && tab) S.regPick = tab;
    render();
    const el = target && document.getElementById(target);
    if (el) { scrollToEl(el); flash(el); } else window.scrollTo({ top: 0, behavior: 'smooth' });
  }
  // A requirement in the audit: open it (and the Miami Plan group it's in) and scroll to it.
  function jumpTo(id) {
    if (S.course?.key === 'drawer') S.course = null;
    S.view = 'audit';
    const r = (S.lastA || current()?.a)?.requirements.find((x) => (x.id || x.title) === id);
    if (r && S.filter === 'left' && !['notMet', 'inProgress'].includes(r.status)) S.filter = 'all';
    S.open.add(id);
    if (r && isMiamiPlan(r)) S.open.add('grp:mp');
    render();
    const el = document.getElementById('req-' + id);
    if (el) { scrollToEl(el); flash(el); }
  }

  // Miami Plan / liberal-education attributes, from the sections' Banner attributes (or the term index).
  // Banner's attribute names: Miami Plan (2023+) uses "PA - Humanities", "SI - Power, Justice, Change"; the Global
  // Miami Plan uses "FND - Humanities", "Intercultural Perspectives", "Advanced Writing", "Senior Capstone".
  // Only the plan the audit follows is shown, so a course doesn't list both systems.
  const PLAN_ATTRS = {
    current: { name: /^(PA|SI)\s*-|^Experiential Learning$/i, code: /^(PA\d[A-C]?|SI\d+|EL)$/ },
    global: { name: /^FND\s*-|^(Intercultural Perspectives|Advanced Writing|Senior Capstone|Experiential Learning)$/i, code: /^(I|II[A-C]|III[AB]?|IV[AB]?|V|IC|GCRS|ADVW|SC|EL)$/ },
  };
  const unescape = (t) => String(t).replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  // Global Miami Plan audits have a "Global Miami Plan" heading and Miami Plan sections named "Foundation I–V".
  // (Only Miami Plan sections count: the CEC divisional requirement "Career Foundations" isn't one.)
  const usesGlobalPlan = (a) => (a?.requirements || []).some((r) => /Global Miami Plan/i.test(r.title || '') || (r.category === 'Miami Plan' && /^Foundation\b/i.test(r.title || '')));
  const auditPlan = () => (usesGlobalPlan(current()?.a) ? PLAN_ATTRS.global : PLAN_ATTRS.current);
  function libEd(code, rows) {
    const plan = auditPlan();
    const idx = window.OneStopOfferings.state.index;
    const names = { ...(window.OneStopTagLists.state.names || {}), ...(idx?.attrNames || {}) };
    rows.forEach((r) => Object.assign(names, r.attributeNames || {}));
    const counts = {};
    for (const r of rows) for (const c of r.attributes || []) counts[c] = (counts[c] || 0) + 1;
    if (!rows.length) for (const c of idx?.courses[code]?.attrs || []) counts[c] = 1;
    return Object.keys(counts).filter((c) => (names[c] ? plan.name.test(unescape(names[c])) : plan.code.test(c)))
      .map((c) => { const name = unescape(names[c] || c); return { code: c, name, short: name.replace(/\s*-\s*/, ' · ').slice(0, 36), some: rows.length > 1 && counts[c] < rows.length }; });
  }

  // Open a course's panel (clicking the open one closes it). It starts on the term the course is planned for when
  // that's one of the chips, else the registration term.
  async function openCourse(key, code) {
    if (S.course?.key === key && S.course.code === code) { S.course = null; render(); return; }
    const P = window.PlannerView;
    const pt = P.plannedTermOf(code);
    S.course = { key, code, term: pt && P.ready() && P.chipTerms().includes(pt) ? pt : S.term, extra: [] };
    S.campusOpen = false;
    return loadCourse();
  }
  async function loadCourse(force = false) {
    const c = S.course;
    if (!c) return;
    const Sec = window.OneStopSections;
    ensureDetails(c.code);
    try {
      S.campuses ||= await Sec.campuses();
      if (!c.term) { S.term ||= await Sec.registrationTerm(); c.term = S.term; }
      const key = courseKey(c);
      // Seat counts change: reuse loaded sections for 10 minutes, then load them again.
      const hit = S.sections[key];
      if (!force && hit && !hit.error && Date.now() - (hit.at || 0) < 10 * 60 * 1000) return render();
      delete S.sections[key];
      render();
      const r = await Sec.forCourse(c.code, c.term, { campuses: [...new Set([...S.campuses, ...c.extra])] });
      S.sections[key] = { ...r, note: null, at: Date.now() };
      render();
      ensureDetails(c.code);
    } catch (e) {
      if (S.course === c) S.sections[courseKey(c)] = { error: e.message || 'network error' };
      render();
    }
  }
  // The student changed which campuses they'd take classes on: every section lookup loads again.
  async function setCampus(campus, on) {
    const list = new Set(S.campuses || ['Oxford']);
    if (on) list.add(campus); else list.delete(campus);
    if (!list.size) { toast('Keep at least one campus.'); render(); return; }
    S.campuses = await window.OneStopSections.setCampuses([...list]);
    S.sections = {};
    if (S.course) S.course.extra = S.course.extra.filter((x) => !list.has(x));
    window.PlannerView.resetSections();
    loadCourse();
  }

  // Open still-needed requirements (and the Miami Plan section if it has any).
  function openUnmet(a) {
    for (const r of a.requirements.filter((x) => x.status === 'notMet')) { S.open.add(r.id || r.title); if (isMiamiPlan(r)) S.open.add('grp:mp'); }
  }

  // ───────── events ─────────
  document.addEventListener('click', async (ev) => {
    // A click outside the open campus menu closes it.
    if (S.campusOpen && !ev.target.closest('.campus-pick')) { S.campusOpen = false; render(); }
    const el = ev.target.closest('[data-act]');
    if (!el || el.disabled) return;
    if (el.closest('.toast')) el.closest('.toast').remove();
    const d = el.dataset;
    switch (d.act) {
      case 'toggle': S.open.has(d.id) ? S.open.delete(d.id) : S.open.add(d.id); break;
      case 'expand': S.open.add('grp:mp'); current()?.a.requirements.forEach((r) => S.open.add(r.id || r.title)); break;
      case 'collapse': S.open.clear(); break;
      case 'filter': S.filter = d.v; break;
      case 'reminder-done':
        chrome.storage.local.set({ auditReminderDay: today() });
        $reminder.classList.remove('show'); setTimeout(() => { $reminder.hidden = true; }, 250);
        return;
      case 'manual-edit': {
        const entries = S.manual[notesKey(current().key)] || {};
        const existing = entries[d.key] || entries[legacyKeyFor(d.key) || ''];
        S.manualEdit = d.key;
        S.manualDraft = existing ? { ...existing } : { kind: 'course' };
        S.manualFor = notesKey(current().key);
        break;
      }
      case 'manual-cancel': S.manualEdit = null; S.manualDraft = null; break;
      case 'manual-save': {
        const e = { ...S.manualDraft };
        for (const f of Object.keys(e)) if (typeof e[f] === 'string') e[f] = e[f].trim();
        if (e.course) e.course = e.course.toUpperCase().replace(/^([A-Z]{2,4})\s*(\d)/, '$1 $2');
        const miss = window.OneStopManual.missing(e);
        if (miss.length) { toast(`Fill in ${miss.map((f) => ({ course: 'the course', program: 'the minor or major', source: 'where it comes from', confirmedBy: 'who approved it', note: 'an explanation' }[f])).join(' and ')} first.`); return; }
        if (S.manualFor !== notesKey(current().key)) { S.manualEdit = null; S.manualDraft = null; toast('That form was for another audit, so nothing was saved.'); render(); return; }
        S.manualEdit = null; S.manualDraft = null;
        await saveManual(d.key, { ...e, savedAt: new Date().toISOString() });
        toast('Marked as covered. It shows as Manually added.');
        return;
      }
      case 'manual-remove': await saveManual(d.key, null); toast('Removed your note.'); return;
      case 'tag-retry': window.OneStopTagLists.retry(S.term, d.code); return;
      case 'attr-area': S.attrOpen.has(d.id) ? S.attrOpen.delete(d.id) : S.attrOpen.add(d.id); break;
      case 'view': S.view = d.v; window.scrollTo(0, 0); break;
      case 'goto': return goto(d.v, d.target, d.tab);
      case 'drawer': return openDrawer(d.code, d.term);
      case 'show-left': {
        if (S.course?.key === 'drawer') S.course = null;
        S.view = 'audit'; S.filter = 'left';
        const a = current()?.a;
        if (a) openUnmet(a);
        render();
        const rw = document.querySelector('.req-wrap');
        if (rw) scrollToEl(rw);
        return;
      }
      case 'resync': {
        if (S.syncing) return;
        S.syncing = true; $fresh.innerHTML = freshness();
        await lag(800, 1300);
        for (const t of window.PlannerView.liveTerms()) window.PlannerView.refreshRegistrations(t);
        await load();
        S.syncing = false; S.syncedAt = new Date().toISOString();
        render();
        toast('Up to date with Workday.');
        return;
      }
      case 'plan': await window.PlannerView.addCourse(d.code, d.term); return;
      case 'plan-section': await window.PlannerView.addSection(d.code, S.course?.term || S.term, d.crn); return;
      case 'plan-untimed': await window.PlannerView.addCourse(d.code, d.term, { untimed: true }); return;
      case 'course-term': if (S.course) { S.course.term = d.term; return loadCourse(); } return;
      case 'campus-menu': S.campusOpen = !S.campusOpen; break;
      case 'campus-extra': if (S.course) { S.course.extra = [...new Set([...S.course.extra, d.campus])]; return loadCourse(); } return;
      case 'unplan': await window.PlannerView.removeCourse(d.code, d.term, { quiet: false }); return;
      case 'switch-section': {
        const sec = S.sections[courseKey()]?.rows?.find((x) => x.crn === d.crn)?.section;
        await window.PlannerView.setSection(d.code, S.course?.term || S.term, d.crn);
        toast(`${d.code} switched to section ${sec || d.crn} in your plan.`);
        return;
      }
      case 'override': {
        // A cart row says its term; the course panel's buttons use the term open there.
        const term = d.term || S.course?.term || S.term;
        const r = await busy(el, 'Sending…', () => window.OneStopRegister.override({ code: d.code, crn: d.crn, section: d.section }, term));
        if (r) toast(r.message, r.ok ? { label: 'View request', act: 'goto', v: 'register', tab: term, target: 'reg-overrides' } : null);
        return;
      }
      case 'wd-reset': {
        if (!el.dataset.armed) {
          const was = el.innerHTML;
          el.dataset.armed = '1'; el.classList.add('armed'); el.innerHTML = `${icon('alert')}Click again to reset`;
          setTimeout(() => { if (el.dataset.armed) { delete el.dataset.armed; el.classList.remove('armed'); el.innerHTML = was; } }, 4000);
          return;
        }
        delete el.dataset.armed;
        await busy(el, 'Resetting…', async () => { await lag(400, 700); await window.OneStopRegister.reset(); });
        location.reload();
        return;
      }
      case 'drop': {
        const leaving = /waitlist/i.test(el.textContent);
        const r = await busy(el, leaving ? 'Leaving…' : 'Dropping…', () => window.OneStopRegister.drop({ code: d.code, crn: d.crn }, d.term));
        if (r) { if (S.course) { delete S.sections[courseKey()]; loadCourse(true); } toast(r.message); }
        return;
      }
      case 'register': {
        const term = S.course?.term || S.term;
        const r = await busy(el, /waitlist/i.test(el.textContent) ? 'Joining…' : 'Registering…', async () => {
          const res = await window.OneStopRegister.start([{ code: d.code, crn: d.crn }], term);
          if (window.PlannerView.plannedTermOf(d.code) !== term || window.PlannerView.plannedCrn(d.code, term) !== d.crn) await window.PlannerView.addSection(d.code, term, d.crn, { quiet: true });
          return res;
        });
        if (!r) return;
        if (S.course) { delete S.sections[courseKey()]; loadCourse(true); }
        toast(d.clash ? `${r.message} Heads up: it overlaps ${d.clash}.` : r.message, window.OneStopRegister.resultAction(r, term), window.OneStopRegister.resultKind(r));
        return;
      }
      case 'refresh-reg': window.PlannerView.refreshRegistrations(d.term); return;
      case 'cart-arrange': await window.PlannerView.autoArrange(d.term); return;
      case 'cart-add': {
        const m = (document.getElementById('cart-add')?.value || '').toUpperCase().match(/([A-Z]{2,4})\s*(\d{3}[A-Z]?)/);
        if (!m) { toast('Type a course code like FIN 381.'); return; }
        await window.PlannerView.addCourse(`${m[1]} ${m[2]}`, d.term); return;
      }
      case 'register-term': {
        const r = await busy(el, 'Registering…', () => window.PlannerView.registerTerm(d.term));
        if (r) toast(r.message, window.OneStopRegister.resultAction(r, d.term), window.OneStopRegister.resultKind(r));
        return;
      }
      case 'jump': return jumpTo(d.id);
      case 'whatif': toast("In the live app this opens Workday's What-If Analysis. The audit it runs shows up here to compare."); return;
      case 'opt-all': S.optAll.add(d.key); break;
      case 'opt-less': S.optAll.delete(d.key); break;
      case 'reg-term': S.regPick = d.term; break;
      case 'course': return openCourse(d.key, d.code);
      case 'close-course': S.course = null; break;
      case 'refresh-off': refreshOfferings(true); return;
      case 'bulk-close': bulkDismissed = true; $bulk.hidden = true; return;
      case 'retry-course': return loadCourse(true);
      case 'diagnostic': {
        const d = await chrome.storage.local.get(['audits', 'banner', 'overrideRequests', 'timeTickets', 'plan']);
        const Off = window.OneStopOfferings.state;
        const sectionErrors = Object.entries(S.sections).filter(([, v]) => v.error).map(([k, v]) => `Sections ${k}: ${v.error}`);
        const report = window.OneStopDiagnostics.build({
          version: chrome.runtime.getManifest?.().version, userAgent: navigator.userAgent,
          audits: d.audits, banner: d.banner, overrides: d.overrideRequests, timeTickets: d.timeTickets, plan: d.plan,
          offerings: Off.index, offeringsError: Off.error, errors: [...ERRORS, ...sectionErrors], manual: S.manual,
        });
        await navigator.clipboard.writeText(`One Stop Planner diagnostic report (no name, ID, grades or GPA)
${JSON.stringify(report, null, 2)}`);
        toast('Diagnostic report copied. Paste it into a message to whoever gave you the planner.');
        return;
      }
      case 'clear':
        if (!confirm('Delete all audits and registration status saved by the planner on this device?')) return;
        await chrome.storage.local.clear();
        S.manualEdit = null; S.manualDraft = null; S.course = null; S.sections = {}; S.details = {};
        window.OneStopOfferings.state.index = null;
        Object.assign(window.OneStopTagLists.state, { term: null, names: null, lists: {}, errors: {} });
        await window.PlannerView.load();
        migrated = null;
        return load();
      default: return;
    }
    render();
  });
  // Enter in an "Add a course" box works like its Add button, and the box keeps focus for the next code.
  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && S.course?.key === 'drawer') { S.course = null; render(); return; }
    // Cards that act like buttons (roadmap courses) open with Enter or Space too.
    if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches?.('[role="button"][data-act]')) { ev.preventDefault(); ev.target.click(); return; }
    if (ev.key !== 'Enter' || ev.isComposing) return;
    const btn = ev.target.id === 'cart-add' ? document.querySelector('[data-act="cart-add"]') : ev.target.id === 'p-add' ? document.querySelector('[data-pact="add"]') : null;
    if (!btn) return;
    ev.preventDefault();
    const id = ev.target.id;
    ev.target.blur(); // leave the box first so the page redraws with the new course right away
    btn.click();
    setTimeout(() => document.getElementById(id)?.focus(), 50);
  });
  document.addEventListener('input', (ev) => {
    const f = ev.target.dataset?.mfield;
    if (f && f !== 'kind' && S.manualDraft) S.manualDraft[f] = ev.target.value;
  });
  document.addEventListener('change', async (ev) => {
    if (ev.target.dataset.mfield === 'kind') { S.manualDraft = { ...S.manualDraft, kind: ev.target.value }; render(); return; }
    if (ev.target.dataset.campus) { await setCampus(ev.target.dataset.campus, ev.target.checked); return; }
    if (ev.target.dataset.change === 'cart-sec') {
      await window.PlannerView.setSection(ev.target.dataset.code, ev.target.dataset.term || window.PlannerView.regTerm(), ev.target.value);
      return;
    }
    if (ev.target.dataset.change === 'off-term') {
      S.term = ev.target.value;
      render();
      refreshOfferings();
      return;
    }
    if (ev.target.dataset.change === 'hide-off') {
      S.hideOff = ev.target.checked;
      await chrome.storage.local.set({ hideNotOffered: S.hideOff });
      render();
      return;
    }
    if (ev.target.dataset.change === 'pick') {
      S.selected = ev.target.value; S.open.clear(); S.course = null; S.manualEdit = null; S.manualDraft = null;
      openUnmet(S.audits[S.selected]);
      await chrome.storage.local.set({ selectedAudit: S.selected });
      render();
      refreshOfferings();
      updateDailyReminder();
    }
  });

  // Open still-needed requirements by default the first time.
  window.PlannerView.setup({ rerender: () => softRender(), toast });
  chrome.storage.local.get('hideNotOffered').then(({ hideNotOffered }) => { S.hideOff = !!hideNotOffered; });
  // Offerings progress updates re-render often; don't pull focus out of a form the student is typing in.
  window.OneStopOfferings.onChange(() => softRender());

  // Small notice at the top of the page while next term's classes load from Banner (the whole-term search takes
  // about a minute), on every tab. It's its own element so page re-renders don't flicker it.
  const $bulk = Object.assign(document.createElement('div'), { className: 'bulk-note', hidden: true });
  $bulk.setAttribute('role', 'status');
  document.body.appendChild($bulk);
  let bulkWasLoading = false, bulkTimer = null, bulkDismissed = false;
  function updateBulk(st) {
    // Workday edition: classes are there instantly, so there's no loading notice.
    $bulk.hidden = true; if ($bulk.hidden) return;
    const label = S.term ? window.OneStopTerms.label(S.term) : 'next term';
    clearTimeout(bulkTimer);
    if (st.loading) {
      bulkWasLoading = true; bulkDismissed = false;
      const p = st.progress || {}, partial = p.partial;
      const pctDone = p.total ? Math.min(100, Math.round((p.seen / p.total) * 100)) : null;
      const count = p.total ? (partial ? `${p.seen} of ${p.total} subjects` : `${p.seen.toLocaleString()} of ${p.total.toLocaleString()} sections`) : 'Starting…';
      $bulk.className = 'bulk-note';
      $bulk.innerHTML = `${icon('refresh', 'spin')}<div class="bn-body">
          <div class="bn-h"><b>${partial ? `Checking ${esc(label)} classes in Banner` : `Loading ${esc(label)} classes from Banner`}</b><span>${esc(count)}</span></div>
          <div class="bn-bar ${pctDone == null ? 'indeterminate' : ''}"><span style="width:${pctDone ?? 30}%"></span></div>
          <div class="bn-sub">${partial ? 'Only the subjects your audit still needs.' : 'One search for the whole term, about a minute.'} You can keep using the page.</div></div>`;
      $bulk.hidden = false;
      return;
    }
    if (st.error && bulkWasLoading && !bulkDismissed) {
      $bulk.className = 'bulk-note bad';
      $bulk.innerHTML = `${icon('alert')}<div class="bn-body"><div class="bn-h"><b>Couldn't load ${esc(label)} classes from Banner</b></div><div class="bn-sub">${esc(st.error)}. Make sure you're signed in to Miami in another tab.</div></div>
        <button class="btn sm" data-act="refresh-off">Retry</button><button class="icon-btn sm" data-act="bulk-close" aria-label="Dismiss">${icon('x')}</button>`;
      $bulk.hidden = false;
      return;
    }
    if (bulkWasLoading && st.index) {
      bulkWasLoading = false;
      $bulk.className = 'bulk-note good';
      $bulk.innerHTML = `${icon('check')}<div class="bn-body"><div class="bn-h"><b>${esc(label)} classes loaded from Banner</b><span>${st.index.partial ? `${st.index.subjects.length} subjects` : `${(st.index.totalSections || 0).toLocaleString()} sections`}</span></div></div>`;
      $bulk.hidden = false;
      bulkTimer = setTimeout(() => { $bulk.hidden = true; }, 3500);
      return;
    }
    $bulk.hidden = true;
  }
  window.OneStopOfferings.onChange(updateBulk);
  window.OneStopTagLists.onChange(() => softRender());
  // Offerings need both the registration term and the audit (to know which subjects it needs).
  let auditsReady;
  const auditsLoaded = new Promise((resolve) => { auditsReady = resolve; });
  window.OneStopSections.registrationTerm().then(async (t) => { S.term ||= t; await auditsLoaded; refreshOfferings(); }).catch(() => {});
  window.PlannerView.load().then(() => window.PlannerView.init());
  // Degree progress comes from Workday: the page's outline shows for a moment while it answers.
  const bootStart = Date.now();
  render();
  load().then(async () => {
    auditsReady();
    const a = current()?.a;
    if (a) openUnmet(a);
    const left = (ms) => Math.max(0, ms - (Date.now() - bootStart));
    await lag(left(900), left(1300));
    S.booting = false; S.syncing = false; S.syncedAt = new Date().toISOString();
    render();
    window.dispatchEvent(new CustomEvent('wd-ready'));
  });
})();
