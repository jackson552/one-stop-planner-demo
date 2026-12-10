// Planner tab, Workday edition (demo copy of extension/app/planner.js): weekly calendar per semester with every
// term's classes from Workday, and a multi-year roadmap.
// The plan is stored on this device: chrome.storage.local.plan = { terms: { '202720': [{ code, crn }] } }.
(function () {
  const T = window.OneStopTerms, Sec = window.OneStopSections, Sch = window.OneStopSchedule, Pre = window.OneStopPrereq;
  const DAYS = ['M', 'T', 'W', 'R', 'F'], DAY_NAME = { M: 'Mon', T: 'Tue', W: 'Wed', R: 'Thu', F: 'Fri' };
  const START = 8 * 60, END = 21 * 60, PX = 46;
  // Full, and no room on a waitlist: only an override request gets a seat (Register can't).
  const noRoom = (x) => !!x && x.open != null && x.open <= 0 && x.waitCapacity != null
    && !((x.waitCapacity || 0) > 0 && (x.waitOpen ?? x.waitCapacity - (x.waitCount || 0)) > 0);
  // Miami's undergraduate load limits: 20 credits in a fall or spring semester without an overload request, 16 in
  // summer and 6 in winter without the dean's permission.
  const MAX_CREDITS = 20, MAX_SUMMER = 16, MAX_WINTER = 6;
  const isWinter = (term) => String(term).endsWith('15');
  // Summer and Winter: the short terms between semesters, shown only when open, planned or asked for.
  const isShort = (term) => T.isSummer(term) || isWinter(term);
  const maxFor = (term) => (T.isSummer(term) ? MAX_SUMMER : isWinter(term) ? MAX_WINTER : MAX_CREDITS);
  const limitNote = (term) => (isShort(term) ? `Up to ${maxFor(term)} ${isWinter(term) ? 'winter' : 'summer'} credits without the dean's permission` : `Up to ${MAX_CREDITS} credits without an overload request`);
  const overNote = (term) => (isShort(term) ? `Over ${maxFor(term)} ${isWinter(term) ? 'winter' : 'summer'} credits needs your dean's permission` : `Over ${MAX_CREDITS} credits needs an overload request`);
  // liveSummer / liveWinter: a summer or winter open for registration next to the registration term. extras: short
  // terms the student opened on the roadmap this session (one with courses planned always shows). now: the
  // semester being taken (current tab).
  const P = { regs: {}, saved: null, plan: { terms: {} }, tab: null, regTerm: null, liveSummer: null, liveWinter: null, extras: new Set(), now: null, terms: [], data: {}, info: {}, loading: new Set(), ready: false, error: null };
  // A live summer that's also the semester being taken (June) is the current tab, not a planning one.
  const liveSummer = () => (P.liveSummer && P.liveSummer !== P.now ? P.liveSummer : null);
  // Terms with live sections and a Register button, in order.
  const liveTerms = () => [P.liveWinter, P.regTerm, liveSummer()].filter(Boolean).sort();
  const isLive = (term) => liveTerms().includes(term);
  // Fall 2027 on: registration is in Workday, not Banner.
  const inWorkday = (term) => !T.isSummer(term) && !isWinter(term) && term >= T.WORKDAY_FROM;
  // The short term being viewed stays too, so removing its last course doesn't close the tab under the student.
  const showExtra = (code) => isLive(code) || code === P.tab || planned(code).length > 0 || P.extras.has(code);
  // Planning terms from the first live one: `count` semesters plus the summers and winters to show between them
  // (T.upcoming never lists winters, so they go in before each spring here).
  const firstTerm = () => liveTerms()[0] || P.regTerm;
  function plannerTerms(count, withExtra = showExtra) {
    if (!P.regTerm) return [];
    const first = firstTerm(), out = [];
    for (const t of T.upcoming(first, count, withExtra)) {
      const w = `${String(t).slice(0, 4)}15`;
      if (String(t).endsWith('20') && w >= first && withExtra(w)) out.push(w);
      out.push(t);
    }
    return out;
  }
  let rerender = () => {};
  let toast = () => {};

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (m) => `${((Math.floor(m / 60) + 11) % 12) + 1}:${String(m % 60).padStart(2, '0')}${m >= 720 ? 'p' : 'a'}`;
  const COLORS = ['#C05621', '#2F6FB5', '#1A7A50', '#9A5A0C', '#7A4FB8', '#0E7C86', '#B83A7A', '#4D6A1F', '#8A5A2B', '#3D4FA8'];
  const hashIdx = (code) => { let h = 0; for (const ch of code) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h % COLORS.length; };
  const colorFor = (code) => COLORS[hashIdx(code)];
  // Distinct colors within one semester: each course keeps its usual color unless it's already taken there.
  function colorsFor(codes) {
    const map = {}, used = new Set();
    for (const code of codes) {
      let i = hashIdx(code);
      for (let k = 0; k < COLORS.length && used.has(i); k++) i = (i + 1) % COLORS.length;
      used.add(i);
      map[code] = COLORS[i];
    }
    return map;
  }
  const times = (s) => (s.meetings || []).filter((m) => m.days).map((m) => `${m.days} ${fmt(m.start)}–${fmt(m.end)}`).join(', ');
  // "MW 9:05a–9:55a · Hybrid", "Online · async", or the old method / TBA when neither is known.
  const meetText = (s) => [times(s), s.modeShort].filter(Boolean).join(' · ') || s.method || 'TBA';
  const modeTag = (s) => (s?.modeShort ? `<span class="tag mode ${s.mode}" title="${esc(s.modeLabel || s.modeShort)}">${esc(s.modeShort)}</span>` : '');

  // ───────── plan storage ─────────
  async function load() {
    const { plan, currentSchedule } = await chrome.storage.local.get(['plan', 'currentSchedule']);
    P.plan = plan && plan.terms ? plan : { terms: {} };
    P.saved = currentSchedule || null;
  }
  const save = () => chrome.storage.local.set({ plan: { ...P.plan, updatedAt: new Date().toISOString() } });
  const planned = (term) => P.plan.terms[term] || [];
  const plannedTermOf = (code) => Object.keys(P.plan.terms).find((t) => planned(t).some((c) => c.code === code)) || null;

  // untimed: the student chose to plan the course before its sections are published. It stays off the calendar
  // (no projected section is picked for it) until the term's sections are out.
  async function addCourse(code, term, { untimed = false } = {}) {
    for (const t of Object.keys(P.plan.terms)) P.plan.terms[t] = planned(t).filter((c) => c.code !== code);
    (P.plan.terms[term] ||= []).push(untimed ? { code, crn: null, untimed: true } : { code, crn: null });
    await save();
    toast(untimed ? `${code} added to ${T.label(term)} without a time. Pick a section once they're published.` : `${code} added to ${T.label(term)}.`, { label: 'Open planner', act: 'goto', v: 'planner', tab: term });
    rerender();
  }
  // Add a course with a specific section (from the audit's section table).
  async function addSection(code, term, crn, { quiet = false } = {}) {
    for (const t of Object.keys(P.plan.terms)) P.plan.terms[t] = planned(t).filter((c) => c.code !== code);
    (P.plan.terms[term] ||= []).push({ code, crn });
    await save();
    const sec = P.data[`${code}|${term}`]?.rows?.find((x) => x.crn === crn)?.section;
    if (!quiet) toast(`${code}${sec ? ` section ${sec}` : ''} added to your ${T.label(term)} plan.`, { label: 'Open planner', act: 'goto', v: 'planner', tab: term });
    rerender();
  }
  const plannedCrn = (code, term) => planned(term).find((c) => c.code === code)?.crn || null;
  async function removeCourse(code, term, { quiet = true } = {}) {
    P.plan.terms[term] = planned(term).filter((c) => c.code !== code);
    await save();
    if (!quiet) toast(`${code} removed from your ${T.label(term)} plan.`);
    rerender();
  }
  async function setSection(code, term, crn) { const c = planned(term).find((x) => x.code === code); if (c && crn) { c.crn = crn; delete c.untimed; await save(); rerender(); } }
  // Banner lists the term (its sections are published, or it's the current or a past term).
  const published = (term) => (P.terms || []).some((t) => t.code === term);
  // No section is placed for a course in a term whose sections aren't published (no times guessed from last year's
  // schedule), or for one planned without a time until the student picks a section. A saved CRN is kept, unused.
  const waiting = (c, term) => !published(term) || (c.untimed && !c.crn);
  // What a term is, for the course panel's term chips.
  function termStatus(term) {
    if (isLive(term)) return 'live';
    return (P.terms || []).some((t) => t.code === term) ? 'published' : 'unpublished';
  }
  // Campus preference changed: section lookups load again.
  function resetSections() { for (const k of Object.keys(P.data)) if (!k.startsWith('now|')) delete P.data[k]; rerender(); }

  // ───────── data ─────────
  async function init() {
    if (P.ready || P.loading.has('init')) return;
    P.loading.add('init');
    try {
      await load();
      P.terms = await Sec.available();
      P.regTerm = await Sec.registrationTerm();
      P.liveSummer = await Sec.liveSummer();
      // The winter in the registration term's academic year (Winter 2027 with Spring 2027), when it's open.
      const winter = `${String(P.regTerm).slice(0, 4)}15`;
      P.liveWinter = P.terms.some((t) => t.code === winter && !t.viewOnly) ? winter : null;
      P.tab ||= P.regTerm;
      P.ready = true;
    } catch (e) { P.error = e.message || 'Could not reach Workday'; }
    P.loading.delete('init');
    rerender();
  }

  function ensureSections(code, term) {
    const key = `${code}|${term}`;
    if (P.data[key] || P.loading.has(key)) return;
    P.loading.add(key);
    Sec.forCourse(code, term)
      .then((r) => { P.data[key] = r; })
      .catch((e) => { P.data[key] = { error: e.message, rows: [] }; })
      .finally(() => { P.loading.delete(key); rerender(); ensureInfo(code, P.data[key]); });
  }
  function ensureInfo(code, data) {
    if (P.info[code] || P.loading.has('i|' + code)) return;
    P.loading.add('i|' + code);
    Sec.info(code, data?.rows?.[0]?.crn, data?.sourceTerm)
      .then((i) => { P.info[code] = i || {}; })
      .catch(() => { P.info[code] = {}; })
      .finally(() => { P.loading.delete('i|' + code); rerender(); });
  }

  // A course's registration in a term: the registered section, else a waitlisted one.
  function regOf(code, term) {
    const rows = (registeredIn(term) || []).filter((r) => r.code === code && r.status !== 'other');
    return rows.find((r) => r.status === 'registered') || rows[0] || null;
  }
  // The sections a term's plan would use: a registered section, else the chosen CRN, else an automatic
  // conflict-free pick. Classes registered outside the plan belong to the term too.
  function arrange(term) {
    const regs = isLive(term) ? (registeredIn(term) || []).filter((r) => r.status !== 'other') : [];
    const items = [...planned(term)];
    for (const r of regs) if (!items.some((c) => c.code === r.code)) items.push({ code: r.code, crn: r.crn, outside: true });
    items.forEach((c) => ensureSections(c.code, term));
    const crnOf = (c) => { const r = regs.length ? regOf(c.code, term) : null; return r ? r.crn : c.crn || null; };
    const byCode = {}, secMap = {}, chosen = [];
    for (const c of items) byCode[c.code] = P.data[`${c.code}|${term}`]?.rows || [];
    const placeable = Object.fromEntries(items.filter((c) => !waiting(c, term)).map((c) => [c.code, byCode[c.code]]));
    const picks = Sch.autoArrange(placeable, Object.fromEntries(items.filter((c) => crnOf(c) && !waiting(c, term)).map((c) => [c.code, crnOf(c)])));
    for (const c of items) {
      const sec = waiting(c, term) ? null : byCode[c.code].find((s) => s.crn === (crnOf(c) || picks[c.code]));
      secMap[c.code] = sec || null;
      if (sec) chosen.push({ code: c.code, section: sec });
    }
    const credits = items.reduce((s, c) => s + (Number(byCode[c.code][0]?.credits) || 3), 0);
    return { items, byCode, secMap, chosen, clashes: Sch.conflicts(chosen), credits };
  }
  // Audit courses taken before a term. Registered classes are in the audit as in progress (term "27SP"), so they
  // count only for later terms.
  const before = (c, term) => { const t = T.fromAudit(c.term); return !t || t < term; };

  // What the student is actually registered for in a term (Banner), refreshed every 5 minutes while shown.
  function ensureRegistrations(term, force = false) {
    const r = P.regs[term];
    if (!force && (P.loading.has('reg|' + term) || (r && Date.now() - r.at < 5 * 60 * 1000))) return;
    P.loading.add('reg|' + term);
    window.OneStopBanner.registrations(term)
      .then((rows) => { const at = Date.now(); P.regs[term] = { at, okAt: at, rows }; })
      // A failed check keeps the last good rows and the time they were read (okAt); 'at' only spaces out retries.
      .catch((e) => { const prev = P.regs[term]; P.regs[term] = { at: Date.now(), okAt: prev?.okAt || null, rows: prev?.rows || null, error: e.message || 'Workday unavailable' }; })
      .finally(() => { P.loading.delete('reg|' + term); rerender(); });
  }
  const registeredIn = (term) => P.regs[term]?.rows || null;

  // One line per planned course for the dashboard: chosen section and anything that needs attention.
  function termSummary(audit, term) {
    if (!P.ready) return null;
    const { items, byCode, secMap, clashes, credits } = arrange(term);
    if (isLive(term)) ensureRegistrations(term);
    const regs = registeredIn(term);
    const have = haveBefore(audit, term);
    const finished = new Map([...audit.transcript, ...(audit.current || [])].filter((x) => !x.excluded && before(x, term)).map((x) => [x.code, x]));
    const clashWith = (code) => clashes.filter((p) => p.includes(code)).map((p) => (p[0] === code ? p[1] : p[0]));
    const courses = items.map((c) => {
      const d = P.data[`${c.code}|${term}`];
      const info = P.info[c.code];
      const pre = info?.pre ? Pre.check(info.pre, have) : { ok: true };
      const issues = [];
      if (finished.has(c.code)) issues.push(finished.get(c.code).inProgress ? 'Taking it now' : 'Already completed');
      else if (!pre.ok) issues.push(`Needs ${pre.missing.join(', ')}`);
      if (waiting(c, term)) issues.push(published(term) ? 'No time picked yet' : 'No sections yet');
      else if (d && !d.error && !byCode[c.code].length) issues.push('Not offered');
      if (d?.error) issues.push("Couldn't load sections");
      const w = clashWith(c.code);
      if (w.length) issues.push(`Conflicts with ${w.join(', ')}`);
      const reg = regs?.find((r) => r.code === c.code) || null;
      if (!reg && noRoom(secMap[c.code])) issues.push('Full, no waitlist room');
      return { code: c.code, blocked: !reg && noRoom(secMap[c.code]), title: byCode[c.code][0]?.title || info?.title || '', credits: Number(byCode[c.code][0]?.credits) || null, section: secMap[c.code], picked: !c.crn, loading: !d, issues: reg ? issues.filter((x) => !/^Conflicts/.test(x)) : issues, reg,
        rows: byCode[c.code], regSection: reg ? byCode[c.code].find((s) => s.crn === reg.crn) || null : null, outsidePlan: !!c.outside };
    });
    const all = courses;
    return {
      term, courses: all, credits, clashes, max: maxFor(term),
      registrations: P.regs[term] ? { checkedAt: P.regs[term].okAt || P.regs[term].at, error: P.regs[term].error || null, known: !!regs } : null,
      registered: all.filter((c) => c.reg?.status === 'registered').length,
    };
  }

  // Pick conflict-free sections for a term's plan, preferring open seats. Courses already registered in Banner keep
  // their registered section, and every other pick works around them.
  async function autoArrange(term) {
    if (!published(term)) { toast(`${T.label(term)} sections aren't published yet, so there's nothing to arrange.`); return; }
    const items = planned(term);
    const regs = registeredIn(term) || [];
    const by = {}, locked = {};
    for (const c of items) by[c.code] = P.data[`${c.code}|${term}`]?.rows || [];
    for (const r of regs) {
      const rows = P.data[`${r.code}|${term}`]?.rows || [];
      if (!by[r.code]) by[r.code] = rows.filter((s) => s.crn === r.crn);
      locked[r.code] = r.crn;
    }
    const pick = Sch.autoArrange(by, locked);
    items.forEach((c) => { if (!locked[c.code]) c.crn = pick[c.code] || null; });
    await save();
    toast('Picked sections without time conflicts, preferring open seats.');
    rerender();
  }

  // Weekly calendar for a list of { code, section } (used by the Registration tab).
  function calendarFor(entries) {
    const list = entries.filter((e) => e.section);
    const secMap = Object.fromEntries(list.map((e) => [e.code, e.section]));
    return calendar(list.map((e) => ({ code: e.code })), secMap, Sch.conflicts(list), colorsFor(list.map((e) => e.code)), 26);
  }

  // Chosen sections of the other courses planned for a term (for conflict checks outside the planner).
  const others = (code, term) => (P.ready ? arrange(term).chosen.filter((c) => c.code !== code) : []);

  async function registerTerm(term) {
    const { items, chosen } = arrange(term);
    const crnOf = Object.fromEntries(chosen.map((c) => [c.code, c.section.crn]));
    const done = new Set((registeredIn(term) || []).filter((r) => r.status !== 'other').map((r) => r.code));
    const secOf = Object.fromEntries(chosen.map((c) => [c.code, c.section]));
    return window.OneStopRegister.start(items.filter((c) => !done.has(c.code) && !noRoom(secOf[c.code])).map((c) => ({ code: c.code, crn: c.crn || crnOf[c.code] })).filter((c) => c.crn), term);
  }

  // Courses counted as "had" before a term: completed, current, and planned in earlier terms.
  function haveBefore(audit, term) {
    const have = new Set();
    for (const c of [...audit.transcript, ...(audit.current || [])]) if (!c.excluded && before(c, term)) have.add(c.code);
    for (const t of Object.keys(P.plan.terms)) if (t < term) planned(t).forEach((c) => have.add(c.code));
    return have;
  }

  // Remaining options from the audit, for suggestions.
  // Major and college requirements first, then minors, then the Miami Plan; at most three options per part
  // so long elective lists don't crowd out required courses.
  const CATEGORY_ORDER = (c) => (/Major/i.test(c) ? 0 : /Divisional|Dept/i.test(c) ? 1 : /Minor/i.test(c) ? 2 : /Miami Plan/i.test(c) ? 4 : 3);
  function stillNeeded(audit) {
    const out = [];
    const had = haveBefore(audit, '999999');
    // Requirements and parts the plan already fills drop out, so planning one option hides its alternatives too.
    const reqs = audit.requirements.filter((r) => ['notMet', 'inProgress'].includes(r.status) && !r.manual?.covers && !r.planned?.covers)
      .sort((a, b) => CATEGORY_ORDER(a.category) - CATEGORY_ORDER(b.category));
    for (const r of reqs) {
      for (const s of r.subrequirements) {
        // A part in progress with nothing more needed (a registered class fills it) has nothing to suggest.
        if (s.status === 'complete' || s.manual || s.planned?.covers || (s.status === 'inProgress' && !s.needs)) continue;
        let n = 0;
        for (const item of s.selectFrom) {
          if (n >= 3) break;
          const code = item.code || item.any?.find((c) => !had.has(c)) || null;
          if (!code || had.has(code) || out.some((o) => o.code === code)) continue;
          out.push({ code, why: r.title, req: r.id || r.title });
          n++;
        }
      }
    }
    return out;
  }

  // ───────── render ─────────
  let lastAudit = null;
  function render(audit) {
    lastAudit = audit;
    if (!P.ready) {
      // After a failure, wait for Try again instead of retrying on every re-render.
      if (!P.error) init();
      return P.error
        ? `<div class="card pad">${esc(P.error)}. Sign in to Miami in another tab, then <button class="btn sm" data-pact="retry">Try again</button></div>`
        : '<div class="card pad muted">Loading terms…</div>';
    }
    const now = currentTerm(audit);
    P.now = now;
    const tabs = plannerTerms(4);
    // The term tabs show four semesters at a time; the arrows slide them later or earlier (P.shift semesters).
    const MAX_SHIFT = 8;
    P.shift = Math.max(0, Math.min(MAX_SHIFT, P.shift || 0));
    const span = plannerTerms(4 + P.shift);
    const semesters = span.filter((t) => !isShort(t));
    const first = semesters[P.shift];
    const shown = span.filter((t) => t >= first || (!P.shift && t < first));
    // A live term counts classes registered outside the plan too.
    const credits = (t) => (isLive(t) ? arrange(t).credits : planned(t).reduce((s, c) => s + (Number(P.data[`${c.code}|${t}`]?.rows?.[0]?.credits) || 3), 0));
    const nowCredits = now ? currentCourses(audit, now).reduce((s, c) => s + (Number(c.credits) || 0), 0) : 0;
    // The selected tab can disappear (another audit selected, or a new audit with a different current term).
    if (P.tab !== 'roadmap' && P.tab !== now && !plannerTerms(4 + MAX_SHIFT).includes(P.tab)) P.tab = P.regTerm;
    const arrow = (dir) => `<button class="ttab-nav" data-pact="tab-shift" data-d="${dir}" title="${dir > 0 ? 'Later semesters' : 'Earlier semesters'}" aria-label="${dir > 0 ? 'Show later semesters' : 'Show earlier semesters'}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="${dir > 0 ? 'M9 5l7 7-7 7' : 'M15 5l-7 7 7 7'}"/></svg></button>`;
    return `
      <div class="term-tabs" role="tablist">
        ${now ? `<button class="ttab now ${P.tab === now ? 'on' : ''}" data-pact="tab" data-term="${now}">${T.label(now)}<small>Your current classes · ${nowCredits} cr</small></button>` : ''}
        ${P.shift ? arrow(-1) : ''}
        ${shown.map((t) => {
          // Winter and Summer are short terms: a narrower, quieter tab with a shorter status word (full one on hover).
          const st = { live: 'Registration open', published: 'Classes posted', unpublished: 'Not posted yet', workday: 'Classes posted' }[termStatus(t)];
          const brief = { live: 'Open', published: 'Posted', unpublished: 'Not posted', workday: 'Posted' }[termStatus(t)];
          return isShort(t)
            ? `<button class="ttab short ${P.tab === t ? 'on' : ''}" data-pact="tab" data-term="${t}" title="${T.label(t)} · ${st} · ${credits(t)} cr">${T.label(t)}<small>${brief} · ${credits(t)} cr</small></button>`
            : `<button class="ttab ${P.tab === t ? 'on' : ''}" data-pact="tab" data-term="${t}">${T.label(t)}<small>${st} · ${credits(t)} cr</small></button>`;
        }).join('')}
        ${P.shift < MAX_SHIFT ? arrow(1) : ''}
        <button class="ttab ${P.tab === 'roadmap' ? 'on' : ''}" data-pact="tab" data-term="roadmap">Roadmap<small>All semesters</small></button>
      </div>
      ${P.tab === 'roadmap' ? roadmap(audit, tabs) : P.tab === now ? currentView(audit, now) : termView(audit, P.tab)}`;
  }

  // ───────── current semester ─────────
  const BANNER_REG_INFO = 'https://banss.miamioh.edu/StudentRegistrationSsb/ssb/registrationHistory/registrationHistory';
  // Coming back to the planner (for example after signing in to Banner in another tab): read registrations again
  // for any term whose last read failed.
  window.addEventListener('focus', () => {
    for (const [term, r] of Object.entries(P.regs)) if (r?.error && !P.loading.has('reg|' + term)) ensureRegistrations(term, true);
    let cleared = false;
    for (const [key, d] of Object.entries(P.data)) if (key.startsWith('now|') && d?.error) { delete P.data[key]; cleared = true; }
    if (cleared) rerender();
  });
  // The semester the student is taking now: the newest fall, spring or summer term of the audit's in-progress
  // courses that comes before the registration term (Winter's three weeks never get a tab).
  function currentTerm(audit) {
    const terms = (audit.current || []).map((c) => T.fromAudit(c.term)).filter((t) => t && /(10|20|30)$/.test(t) && t < P.regTerm);
    return terms.sort().pop() || null;
  }
  const currentCourses = (audit, term) => (audit.current || []).filter((c) => !c.excluded && T.fromAudit(c.term) === term);

  // Sections for a current class, from Banner on any campus (a student's own registrations can be at a regional
  // campus, which the planner's Oxford-only searches leave out).
  // A failed lookup (Banner signed out, say) is tried again after 15 seconds instead of being kept.
  function ensureCurrentSections(code, term) {
    const key = `now|${code}|${term}`;
    const d = P.data[key];
    if ((d && !(d.error && Date.now() - d.at > 15000)) || P.loading.has(key)) return;
    P.loading.add(key);
    window.OneStopBanner.sections(code, term, { anyCampus: true })
      .then((rows) => { P.data[key] = { rows, at: Date.now() }; })
      .catch((e) => { P.data[key] = { error: e.message, rows: [], at: Date.now() }; })
      .finally(() => { P.loading.delete(key); rerender(); });
  }

  // The current semester's classes as last read from Banner, kept so the week still shows when Banner can't be
  // reached: chrome.storage.local.currentSchedule = { term, savedAt, classes: [{ code, status, ...section }] }.
  const SECTION_KEYS = ['crn', 'section', 'title', 'credits', 'instructor', 'meetings', 'mode', 'modeShort', 'modeLabel', 'method'];
  function rememberSchedule(term, classes) {
    if (P.saved && P.saved.term === term && JSON.stringify(P.saved.classes) === JSON.stringify(classes)) return;
    P.saved = { term, savedAt: new Date().toISOString(), classes };
    chrome.storage.local.set({ currentSchedule: P.saved });
  }

  // Read-only week of the student's current classes: courses from the audit, sections from what Banner says
  // they're registered in, or the copy saved the last time Banner answered.
  function currentView(audit, term) {
    ensureRegistrations(term);
    const reg = P.regs[term];
    const fromAudit = currentCourses(audit, term);
    const auditCodes = new Set(fromAudit.map((c) => c.code));
    const matches = (list) => !auditCodes.size || list.some((r) => r.status !== 'other' && auditCodes.has(r.code));
    // Banner answers for whoever is signed in. If none of those classes are in this audit (staff viewing a student's
    // audit, or a demo profile signed in to someone's own account), they belong to someone else: don't show or save
    // them over this student's week.
    const liveRaw = registeredIn(term);
    const otherAccount = !!liveRaw && !matches(liveRaw);
    const live = otherAccount ? null : liveRaw;
    const saved = !live && P.saved?.term === term && matches(P.saved.classes || []) ? P.saved : null;
    const regs = live || saved?.classes || null;
    const codes = [...new Set([...fromAudit.map((c) => c.code), ...(regs || []).filter((r) => r.status !== 'other').map((r) => r.code)])];
    // Section lookups only for classes Banner says this student is registered in.
    if (live) codes.forEach((code) => ensureCurrentSections(code, term));
    const secMap = {};
    const rowsOf = (code) => P.data[`now|${code}|${term}`]?.rows || [];
    const secFor = (r) => (saved ? (r.meetings ? r : null) : rowsOf(r.code).find((x) => x.crn === r.crn) || null);
    // A course's registrations to show: the registered sections (a lecture and its lab are two), else the waitlisted one.
    const regsOf = (code) => {
      const rs = (regs || []).filter((r) => r.code === code && r.status !== 'other');
      return rs.some((r) => r.status === 'registered') ? rs.filter((r) => r.status === 'registered') : rs;
    };
    for (const code of codes) {
      const secs = regsOf(code).map(secFor).filter(Boolean);
      secMap[code] = !secs.length ? null : secs.length === 1 ? secs[0]
        : { ...secs[0], section: secs.map((x) => x.section).join(', '), crn: secs.map((x) => x.crn).join(', '), meetings: secs.flatMap((x) => x.meetings || []) };
    }
    // Keep a copy once every registered class's section has loaded (a section Banner no longer lists is kept
    // without times rather than holding the copy back).
    const keep = (live || []).filter((r) => r.status !== 'other');
    if (live && keep.every((r) => P.data[`now|${r.code}|${term}`] && !P.data[`now|${r.code}|${term}`].error)) {
      rememberSchedule(term, keep.map((r) => {
        const sec = rowsOf(r.code).find((x) => x.crn === r.crn);
        return { code: r.code, status: r.status, ...Object.fromEntries(SECTION_KEYS.map((k) => [k, sec?.[k] ?? null])), crn: r.crn, section: r.section };
      }));
    }
    const items = codes.map((code) => ({ code }));
    const colors = colorsFor(codes);
    const chosen = codes.filter((c) => secMap[c]).map((c) => ({ code: c, section: secMap[c] }));
    const credits = fromAudit.reduce((s, c) => s + (Number(c.credits) || 0), 0);
    const when = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    const note = !reg && !saved ? 'Loading your sections…'
      : reg?.error && !regs && !saved ? `Couldn't load your sections (${esc(reg.error)}). <button class="link" data-pact="retry-regs" data-term="${term}">Try again</button>`
      : otherAccount ? "This account isn't registered for these classes, so their sections and times can't be shown here."
      : 'Your registered sections';
    const cards = codes.map((code) => {
      const a = fromAudit.find((c) => c.code === code);
      const rs = regsOf(code);
      const r = rs[0] && { ...rs[0], crn: rs.map((x) => x.crn).join(', '), section: rs.map((x) => x.section).filter(Boolean).join(', ') };
      const s = secMap[code];
      const title = a?.title || s?.title || rowsOf(code)[0]?.title || P.info[code]?.title || '';
      const cr = a?.credits ?? s?.credits ?? r?.credits;
      const lookup = P.data[`now|${code}|${term}`];
      const detail = s ? `Section ${esc(s.section)} · ${esc(meetText(s))}${s.instructor ? ' · ' + esc(s.instructor) : ''}`
        : r && lookup?.error && !saved ? `Section ${esc(r.section || '')} · CRN ${esc(r.crn)} · couldn't load its times <button class="link" data-pact="retry-now" data-code="${esc(code)}" data-term="${term}">Retry</button>`
        : regs && r ? (saved || P.data[`now|${code}|${term}`] ? `Section ${esc(r.section || '')} · CRN ${esc(r.crn)}` : 'Loading section…') : regs ? 'Not in your registration' : '';
      return `<div class="pcard now" style="--c:${colors[code]}">
        <div class="pcard-h"><span class="swatch"></span><button class="code-link" data-act="drawer" data-code="${esc(code)}" title="Description and requirements">${esc(code)}</button><span class="muted">${cr != null ? esc(cr) + ' cr' : ''}</span>
          ${r?.status === 'waitlisted' ? '<span class="tag warn">Waitlisted</span>' : ''}</div>
        <div class="pcard-t">${esc(title)}</div>
        ${detail ? `<div class="muted xs">${detail}</div>` : ''}
        ${s?.modeShort ? `<div class="pcard-mode">${modeTag(s)}</div>` : ''}
      </div>`;
    }).join('');
    return `<div class="planner">
      <aside class="plan-side card">
        <div class="ps-h"><h3>${T.label(term)}</h3><span class="credits">${credits} credits</span></div>
        <div class="muted xs src-note">${note}</div>
        <div class="pcards">${cards || '<p class="muted">Your audit shows no classes in progress this semester.</p>'}</div>
        <p class="muted xs">This is the semester you're taking now, so it can't be changed here. Plan upcoming semesters in the tabs to the right.</p>
      </aside>
      <div class="cal card">${calendar(items, secMap, Sch.conflicts(chosen), colors)}</div>
    </div>`;
  }

  function termView(audit, term) {
    const { items, byCode, secMap, chosen, clashes, credits } = arrange(term);
    const have = haveBefore(audit, term);
    const sample = items.map((c) => P.data[`${c.code}|${term}`]).find((d) => d && !d.error);
    const isReg = isLive(term);
    if (isReg) ensureRegistrations(term);
    const max = maxFor(term);
    const suggestions = stillNeeded(audit).filter((s) => !plannedTermOf(s.code)).slice(0, 10);
    const colors = colorsFor(items.map((c) => c.code));
    const finished = new Map([...audit.transcript, ...(audit.current || [])].filter((x) => !x.excluded && before(x, term)).map((x) => [x.code, x]));
    const toRegister = chosen.filter((x) => !(isReg && regOf(x.code, term)) && !(isReg && noRoom(x.section))).length;
    const unheld = items.filter((c) => !(isReg && regOf(c.code, term))).length;
    const waitingN = isReg ? items.filter((c) => regOf(c.code, term)?.status === 'waitlisted').length : 0;

    const cards = items.map((c) => {
      const d = P.data[`${c.code}|${term}`];
      const rows = byCode[c.code];
      const info = P.info[c.code];
      const pre = info?.pre ? Pre.check(info.pre, have) : { ok: true };
      const title = rows[0]?.title || info?.title || '';
      const reg = isReg ? regOf(c.code, term) : null;
      const regSec = reg && rows.find((s) => s.crn === reg.crn);
      let body;
      if (reg?.status === 'registered') body = `<div class="pcard-reg">Section ${esc(reg.section || regSec?.section || '')}${regSec ? ` · ${esc(meetText(regSec))}` : ''}</div>`;
      else if (reg?.status === 'waitlisted') body = `<div class="pcard-reg">Section ${esc(reg.section || regSec?.section || '')}${regSec ? ` · ${esc(meetText(regSec))}` : ''}</div><div class="muted xs">To switch sections, leave the waitlist first.</div>`;
      else if (!d) body = '<div class="muted xs">Loading sections…</div>';
      else if (d.error) body = `<div class="note warn sm">Couldn't load sections: ${esc(d.error)} <button class="link" data-pact="retry-course" data-code="${esc(c.code)}">Retry</button></div>`;
      else if (!published(term)) body = `<div class="muted xs">No time yet · ${d.sourceTerm && rows.length ? `last offered ${esc(T.label(d.sourceTerm))} (${rows.length} section${rows.length === 1 ? '' : 's'})` : d.sourceTerm ? `<span class="warn-t">not offered ${esc(T.label(d.sourceTerm))}, so it may not run this season</span>` : 'no earlier schedule to compare'}</div>`;
      else if (waiting(c, term) && !rows.length) body = `<div class="note info sm">Not on the ${esc(T.label(term))} schedule, so it has no time on the calendar.</div>`;
      else if (!rows.length) body = `<div class="note warn sm">Not on the ${esc(T.label(d.sourceTerm || term))} schedule${d.projected ? ' — may not be offered this season' : ''}</div>`;
      else if (c.untimed && !c.crn) body = `<div class="note good sm">${esc(T.label(term))} sections are out. Pick one:</div><select data-pchange="section" data-code="${esc(c.code)}" aria-label="Section for ${esc(c.code)}">
          <option value="">Choose a section…</option>${rows.map((s) => `<option value="${esc(s.crn)}">${esc(s.section)} · ${esc(meetText(s))}${isReg && s.open != null ? ` · ${s.open > 0 ? s.open + ' open' : 'full'}` : ''}${s.instructor ? ' · ' + esc(s.instructor) : ''}</option>`).join('')}
        </select>`;
      else body = `<select data-pchange="section" data-code="${esc(c.code)}" aria-label="Section for ${esc(c.code)}">
          ${rows.map((s) => `<option value="${esc(s.crn)}" ${secMap[c.code]?.crn === s.crn ? 'selected' : ''}>${esc(s.section)} · ${esc(meetText(s))}${isReg && s.open != null ? ` · ${s.open > 0 ? s.open + ' open' : 'full'}${s.waitCount ? ` · ${s.waitCount} waitlisted` : ''}` : ''}${s.instructor ? ' · ' + esc(s.instructor) : ''}</option>`).join('')}
        </select>`;
      const ct = countsToward(audit, c.code).find((x) => x.kind !== 'option');
      const fills = reg?.status === 'registered' || finished.has(c.code) ? '' : ct ? `<button class="link xs ct" data-act="jump" data-id="${esc(ct.id)}" title="${esc(ct.title)}${ct.part ? ` · ${esc(ct.part)}` : ''}">Counts toward ${esc(ct.title)}</button>`
        : (audit.unplacedPlanned || []).some((p) => p.code === c.code) ? '<div class="muted xs">Doesn\'t fill a remaining requirement</div>' : '';
      const regTag = reg?.status === 'registered' ? `<button class="tag ok" data-act="goto" data-v="register" data-tab="${term}" data-target="reg-schedule" title="Registered · shows as In progress on your audit">Registered</button>`
        : reg?.status === 'waitlisted' ? `<button class="tag warn" data-act="goto" data-v="register" data-tab="${term}" data-target="reg-waitlists">Waitlisted${reg.waitlistPosition ? ` #${esc(reg.waitlistPosition)}` : ''}</button>`
        : isReg ? `<span class="tag plan" title="In your plan, not registered yet">${noRoom(secMap[c.code]) ? 'Needs override' : 'Planned'}</span>` : '';
      return `<div class="pcard ${reg?.status === 'registered' ? 'is-reg' : ''}" style="--c:${colors[c.code]}">
        <div class="pcard-h"><span class="swatch"></span><button class="code-link" data-act="drawer" data-code="${esc(c.code)}" data-term="${term}" title="Description, requirements and sections">${esc(c.code)}</button><span class="muted">${rows[0]?.credits ?? ''}${rows[0]?.credits ? ' cr' : ''}</span>
          ${regTag}${reg?.status === 'registered' ? '' : `<button class="icon-btn sm" data-pact="remove" data-code="${esc(c.code)}" aria-label="Remove ${esc(c.code)}">✕</button>`}</div>
        <div class="pcard-t">${esc(title)}</div>
        ${body}
        ${fills}
        ${secMap[c.code]?.modeShort ? `<div class="pcard-mode">${modeTag(secMap[c.code])}</div>` : ''}
        ${finished.has(c.code) ? `<div class="note warn sm">${finished.get(c.code).inProgress ? "You're taking this now" : `You've already completed this (${esc(finished.get(c.code).grade)})`} — it won't count again.</div>` : ''}
        ${pre.ok || finished.has(c.code) ? '' : `<div class="note warn sm">Needs ${esc(pre.missing.join(', '))} before ${esc(T.label(term))}</div>`}
      </div>`;
    }).join('');

    return `<div class="planner">
      <aside class="plan-side card">
        <div class="ps-h"><h3>${T.label(term)}</h3><span class="credits ${credits > max ? 'over' : ''}" title="${credits > max ? overNote(term) : limitNote(term)}">${credits} / ${max} credits</span></div>
        <div class="muted xs src-note">${!published(term) ? (term >= T.WORKDAY_FROM ? '' : `${esc(T.label(term))} classes aren't posted yet, so courses have no times. Pick sections once they are.`) : sample?.projected ? `Projected from the ${esc(T.label(sample.sourceTerm))} schedule` : isReg ? 'Registration open · live seats, register right here' : 'Classes posted · registration opens later'}</div>
        ${clashes.length ? `<div class="note bad">${clashes.map(([a, b]) => `${esc(a)} conflicts with ${esc(b)}`).join('<br>')}</div>` : items.length && published(term) ? '<div class="note good">No time conflicts</div>' : ''}
        <div class="pcards">${cards || '<p class="muted">Nothing planned yet. Add a course below or pick from your audit.</p>'}</div>
        <div class="add-course"><input id="p-add" placeholder="Add a course, e.g. FIN 381" aria-label="Add a course"><button class="btn sm" data-pact="add">Add</button></div>
        <div class="ps-actions">
          ${unheld && published(term) ? '<button class="btn sm ghost" data-pact="arrange" title="Pick sections with no time conflicts, around what you hold, preferring open seats">Auto-arrange</button>' : ''}
          ${isReg ? `${toRegister ? `<button class="btn sm ${clashes.length ? 'warn' : 'primary'}" data-pact="register" data-term="${term}" title="${clashes.length ? "These sections have a time conflict — the overlapping ones won't go through" : 'Registers you for these sections now'}">${clashes.length ? 'Register anyway' : `Register for ${toRegister} course${toRegister === 1 ? '' : 's'}`}</button>`
              : chosen.length ? (waitingN ? `<button class="tag warn lg" data-act="goto" data-v="register" data-tab="${term}" data-target="reg-waitlists">Nothing left to register · ${waitingN} waitlisted</button>` : `<button class="tag ok lg" data-act="goto" data-v="register" data-tab="${term}" data-target="reg-schedule">All registered</button>`) : ''}` : ''}
        </div>
        ${suggestions.length ? `<div class="sugg"><div class="sugg-h">Still needed from your audit</div>
          ${suggestions.map((s) => `<div class="sugg-i"><span><button class="code-link" data-act="drawer" data-code="${esc(s.code)}" data-term="${term}">${esc(s.code)}</button><button class="link xs why" data-act="jump" data-id="${esc(s.req)}" title="Show in your degree progress">${esc(s.why)}</button></span><button class="icon-btn sm" data-pact="suggest" data-code="${esc(s.code)}" aria-label="Add ${esc(s.code)}">＋</button></div>`).join('')}</div>` : ''}
      </aside>
      <div class="cal card">${calendar(items.map((c) => { const st = isReg ? regOf(c.code, term)?.status : null; return { ...c, noTime: !secMap[c.code] && waiting(c, term), plan: st !== 'registered', wait: st === 'waitlisted' }; }), secMap, clashes, colors)}</div>
    </div>`;
  }

  function calendar(items, secMap, clashes, colors, px = PX) {
    const clashCodes = new Set(clashes.flat());
    const blocks = [], online = [];
    for (const c of items) {
      const s = secMap[c.code];
      if (!s) { if (c.noTime) online.push(c.code); continue; }
      const timed = (s.meetings || []).filter((m) => m.days && m.start != null);
      if (!timed.length) online.push(`${c.code}${s.modeShort ? ` (${s.modeShort.toLowerCase()})` : ''}`);
      for (const m of timed) for (const d of m.days) if (DAYS.includes(d)) blocks.push({ code: c.code, m, d, clash: clashCodes.has(c.code), plan: !!c.plan, wait: !!c.wait });
    }
    for (const d of DAYS) {
      const day = blocks.filter((b) => b.d === d).sort((a, b) => a.m.start - b.m.start);
      day.forEach((b, i) => {
        const over = day.filter((o) => o !== b && o.m.start < b.m.end && b.m.start < o.m.end);
        b.lanes = over.length + 1;
        b.lane = day.slice(0, i).filter((o) => o.m.start < b.m.end && b.m.start < o.m.end).length;
      });
    }
    const hours = [];
    for (let h = START; h < END; h += 60) hours.push(h);
    return `<div class="cal-grid" style="--rows:${(END - START) / 60};--px:${px}px">
      <div class="cal-head"><span></span>${DAYS.map((d) => `<span>${DAY_NAME[d]}</span>`).join('')}</div>
      <div class="cal-body">
        <div class="cal-times">${hours.map((h) => `<span style="top:${((h - START) / 60) * px}px">${fmt(h).replace(':00', '')}</span>`).join('')}</div>
        ${DAYS.map((d) => `<div class="cal-day">${hours.map((h) => `<i style="top:${((h - START) / 60) * px}px"></i>`).join('')}
          ${blocks.filter((b) => b.d === d).map((b) => `<div class="cal-ev ${b.plan ? 'plan' : 'reg'} ${b.clash ? 'clash' : ''} ${((b.m.end - b.m.start) / 60) * px - 2 < 48 ? 'short' : ''}" tabindex="0" aria-label="${esc(`${b.code}${b.wait ? ' (waitlisted)' : b.plan ? ' (planned)' : ''}, ${fmt(b.m.start)} to ${fmt(b.m.end)}${b.m.building ? ', ' + b.m.building : ''}`)}" style="--c:${colors[b.code]};top:${((Math.max(b.m.start, START) - START) / 60) * px}px;height:${((b.m.end - b.m.start) / 60) * px - 2}px;left:calc(${(100 / b.lanes) * b.lane}% + 2px);width:calc(${100 / b.lanes}% - 4px)">
            <b>${esc(b.code)}</b><span>${fmt(b.m.start)}–${fmt(b.m.end)}</span><small>${b.wait ? 'Waitlisted' : esc(b.m.room || secMap[b.code]?.modeShort || '')}</small>
            <span class="tip-src" hidden>${tipHtml(b.code, secMap[b.code], b.m, b.clash ? clashes : [])}</span></div>`).join('')}</div>`).join('')}
      </div>
      ${online.length ? `<div class="cal-online">No set times: ${online.map(esc).join(', ')}</div>` : ''}
      ${blocks.some((b) => b.plan) ? '<div class="cal-key"><span><i class="ck reg"></i>Registered</span><span><i class="ck plan"></i>Planned or waitlisted</span></div>' : ''}
    </div>`;
  }

  // Hover / keyboard-focus details for a calendar block: everything the small block can't fit.
  const DAY_FULL = { M: 'Mon', T: 'Tue', W: 'Wed', R: 'Thu', F: 'Fri', S: 'Sat', U: 'Sun' };
  function tipHtml(code, s, m, clashes) {
    if (!s) return '';
    const days = [...(m.days || '')].map((d) => DAY_FULL[d] || d).join(', ');
    const roomNo = m.room ? m.room.split(' ').slice(1).join(' ') : '';
    const place = m.building ? `${m.building}${roomNo ? `, room ${roomNo}` : ''}` : m.room;
    const seats = s.open == null ? null : s.open > 0 ? `${s.open} of ${s.capacity} seats open` : `Full${s.waitCount ? ` · ${s.waitCount} on the waitlist` : ''}`;
    const others = clashes.filter((p) => p.includes(code)).map((p) => (p[0] === code ? p[1] : p[0]));
    const rows = [['When', `${days} · ${fmt(m.start)}–${fmt(m.end)}`], ['Where', place], ['Instructor', s.instructor], ['Format', s.modeLabel], ['Dates', m.dates], ['Seats', seats]]
      .filter(([, v]) => v);
    return `<b class="tip-h">${esc(code)}${s.section ? ` · Section ${esc(s.section)}` : ''}</b>
      ${s.title ? `<span class="tip-t">${esc(s.title)}</span>` : ''}
      <dl>${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      <span class="tip-meta">CRN ${esc(s.crn)}${s.credits ? ` · ${esc(s.credits)} credits` : ''}</span>
      ${others.length ? `<span class="tip-bad">Conflicts with ${esc(others.join(', '))}</span>` : ''}`;
  }

  // One floating tooltip for every calendar block (the blocks clip their own content).
  const tip = Object.assign(document.createElement('div'), { className: 'cal-tip', hidden: true });
  tip.setAttribute('role', 'tooltip');
  document.body.appendChild(tip);
  let tipFor = null;
  function showTip(el) {
    const src = el.querySelector('.tip-src');
    if (!src || !src.innerHTML.trim()) return;
    tipFor = el;
    tip.innerHTML = src.innerHTML;
    tip.hidden = false;
    const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect();
    const fitsRight = r.right + 8 + t.width <= window.innerWidth - 8;
    const left = fitsRight ? r.right + 8 : Math.max(8, r.left - 8 - t.width);
    const top = Math.min(Math.max(8, r.top), window.innerHeight - t.height - 8);
    tip.style.left = `${left + window.scrollX}px`;
    tip.style.top = `${top + window.scrollY}px`;
  }
  const hideTip = () => { tipFor = null; tip.hidden = true; };
  document.addEventListener('mouseover', (ev) => {
    const el = ev.target.closest?.('.cal-ev');
    if (el && el !== tipFor) showTip(el);
    else if (!el && tipFor) hideTip();
  });
  document.addEventListener('focusin', (ev) => { const el = ev.target.closest?.('.cal-ev'); if (el) showTip(el); });
  document.addEventListener('focusout', (ev) => { if (ev.target.closest?.('.cal-ev')) hideTip(); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') hideTip(); });
  window.addEventListener('scroll', hideTip, { passive: true });

  function roadmap(audit, futureTabs) {
    const start = firstTerm();
    const past = {};
    for (const c of audit.transcript) { const t = T.fromAudit(c.term); if (t && t < start && !c.inProgress) (past[t] ||= []).push(c); }
    const current = {};
    for (const c of audit.current || []) { const t = T.fromAudit(c.term); if (t && t < start) (current[t] ||= []).push(c); }
    // Every summer and winter between the semesters: shown ones get a column, the rest a slim "+ Summer 2028" slot.
    const future = plannerTerms(6, () => true);
    const col = (term, cards, kind) => {
      const cr = cards.reduce((s, c) => s + (Number(c.credits) || 3), 0);
      const colors = colorsFor(cards.map((c) => c.code));
      return `<div class="rm-col ${kind}${isShort(term) ? ' summer' : ''}" ${kind === 'future' ? `data-drop-term="${term}"` : ''}>
        <div class="rm-h"><b>${T.label(term)}</b><span class="credits ${kind === 'future' && cr > maxFor(term) ? 'over' : ''}" ${kind === 'future' && cr > maxFor(term) ? `title="${overNote(term)}"` : ''}>${cr} cr</span></div>
        ${cards.map((c) => `<div class="rm-card ${kind} ${c.reg ? 'is-reg' : ''}" style="--c:${colors[c.code]}" ${kind === 'future' && !c.reg ? `draggable="true" data-drag-code="${esc(c.code)}" data-drag-from="${term}"` : ''} data-act="drawer" data-code="${esc(c.code)}" ${kind === 'future' ? `data-term="${term}"` : ''} role="button" tabindex="0" title="${esc(c.title || '')}${c.reg ? ' · registered, so it stays in this semester' : ''}">
          <b>${esc(c.code)}</b><span>${esc(c.tag || '')}</span></div>`).join('')}
        ${kind === 'future' ? '<div class="rm-drop">Drop a course here</div>' : ''}
      </div>`;
    };
    const cols = [
      ...Object.keys(past).sort().map((t) => col(t, past[t].map((c) => ({ ...c, tag: c.grade })), 'past')),
      ...Object.keys(current).sort().filter((t) => !past[t]).map((t) => col(t, current[t].map((c) => ({ ...c, tag: 'In progress' })), 'current')),
      ...future.map((t) => (isShort(t) && !showExtra(t)
        ? `<button class="rm-add-summer" data-pact="add-summer" data-term="${t}" data-drop-term="${t}" title="Plan courses for ${T.label(t)}, or drop a course here">＋ ${T.label(t)}</button>`
        : col(t, (isLive(t) ? arrange(t).items : planned(t)).map((c) => {
          const r = isLive(t) ? regOf(c.code, t) : null;
          return { code: c.code, credits: P.data[`${c.code}|${t}`]?.rows?.[0]?.credits, tag: r?.status === 'registered' ? 'Registered' : r?.status === 'waitlisted' ? 'Waitlisted' : 'Planned', reg: r?.status === 'registered' };
        }), 'future'))),
    ];
    const tray = stillNeeded(audit).filter((s) => !plannedTermOf(s.code)).slice(0, 24);
    return `<div class="rm-wrap card" data-keep-scroll="roadmap"><div class="roadmap">${cols.join('')}</div></div>
      <div class="tray card"><div class="tray-h"><h3>Still needed from your audit</h3><span class="muted sm">Drag a course into a semester</span></div>
        <div class="tray-items">${tray.map((s) => `<div class="rm-card tray-card" style="--c:${colorFor(s.code)}" draggable="true" data-drag-code="${esc(s.code)}" title="${esc(s.why)}"><b>${esc(s.code)}</b><span>${esc(s.why.slice(0, 26))}</span></div>`).join('') || '<span class="muted">Every listed option is planned or complete.</span>'}</div></div>`;
  }

  // ───────── events ─────────
  document.addEventListener('click', async (ev) => {
    const el = ev.target.closest('[data-pact]');
    if (!el) return;
    const d = el.dataset;
    const term = P.tab;
    switch (d.pact) {
      case 'tab': P.tab = d.term; return rerender();
      case 'tab-shift': {
        // Slide the tabs one semester; the open semester stays open.
        P.shift = Math.max(0, (P.shift || 0) + Number(d.d));
        return rerender();
      }
      case 'add-summer': P.extras.add(d.term); return rerender();
      case 'retry': P.error = null; return init();
      case 'retry-course': delete P.data[`${d.code}|${term}`]; return rerender();
      case 'retry-regs': return ensureRegistrations(d.term, true);
      case 'retry-now': delete P.data[`now|${d.code}|${d.term}`]; return rerender();
      case 'open-banner': await chrome.tabs.create({ url: BANNER_REG_INFO }); return;
      case 'remove': return removeCourse(d.code, term);
      case 'suggest': return addCourse(d.code, term === 'roadmap' ? P.regTerm : term);
      case 'add': {
        const m = (document.getElementById('p-add')?.value || '').toUpperCase().match(/([A-Z]{2,4})\s*(\d{3}[A-Z]?)/);
        if (!m) return toast('Type a course code like FIN 381.');
        return addCourse(`${m[1]} ${m[2]}`, term);
      }
      case 'arrange': return autoArrange(term);
      case 'register': {
        const r = await window.WdBusy.run(el, 'Registering…', () => registerTerm(term));
        return toast(r.message, window.OneStopRegister.resultAction(r, term), window.OneStopRegister.resultKind(r));
      }
      default:
    }
  });
  // Another app tab (or Delete saved data) changed the plan: pick it up instead of writing the old one back.
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if ('currentSchedule' in changes) P.saved = changes.currentSchedule.newValue || null;
    if (!('plan' in changes)) return;
    P.plan = changes.plan.newValue?.terms ? changes.plan.newValue : { terms: {} };
    rerender();
  });
  document.addEventListener('change', (ev) => {
    const d = ev.target.dataset;
    if (d.pchange === 'section') setSection(d.code, P.tab, ev.target.value);
  });
  document.addEventListener('dragstart', (ev) => {
    const el = ev.target.closest?.('[data-drag-code]');
    if (el) ev.dataTransfer.setData('text/plain', el.dataset.dragCode);
  });
  document.addEventListener('dragover', (ev) => { const col = ev.target.closest?.('[data-drop-term]'); if (col) { ev.preventDefault(); col.classList.add('over'); } });
  document.addEventListener('dragleave', (ev) => ev.target.closest?.('[data-drop-term]')?.classList.remove('over'));
  document.addEventListener('drop', (ev) => {
    const col = ev.target.closest?.('[data-drop-term]');
    if (!col) return;
    ev.preventDefault();
    const code = ev.dataTransfer.getData('text/plain');
    if (code) addCourse(code, col.dataset.dropTerm);
  });

  // Where a course counts in the audit: requirements it's applied to (done or in progress), planned into, or could
  // fill (an option in an unfinished part). GPA and hour checks are left out.
  const META = /GPA|Average|Hours Outside|Total Hours|not used|Residency/i;
  function countsToward(audit, code) {
    const out = [];
    for (const r of audit?.requirements || []) {
      if (r.heading || META.test(`${r.title} ${r.category}`) || /^UHOURS/.test(r.id || '')) continue;
      let kind = null, part = null;
      const hit = (list) => (list || []).find((c) => c.code === code && !c.excluded);
      if (hit(r.courses)) kind = hit(r.courses).inProgress ? 'ip' : 'done';
      for (const s of r.subrequirements) {
        if (kind) break;
        const c = hit(s.courses);
        if (c) { kind = c.inProgress ? 'ip' : 'done'; part = s.title; }
        else if (s.planned?.courses.some((x) => x.code === code)) { kind = 'planned'; part = s.title; }
      }
      if (!kind && r.taggedPlan?.courses.some((x) => x.code === code)) kind = 'planned';
      if (!kind && ['notMet', 'inProgress'].includes(r.status)) {
        const s = r.subrequirements.find((x) => x.status !== 'complete' && x.selectFrom.some((it) => window.OneStopPlanOverlay.matches(it, code, x.notFrom)));
        if (s) { kind = 'option'; part = s.title; }
      }
      if (kind) out.push({ id: r.id || r.title, title: r.title, part, kind, category: r.category });
    }
    return out;
  }
  // A course title from any section loaded for it.
  const titleFor = (code) => { for (const [k, v] of Object.entries(P.data)) if (k.startsWith(code + '|') && v.rows?.[0]?.title) return v.rows[0].title; return P.info[code]?.title || null; };

  // Credits for a planned course, from any section loaded for it (default 3).
  // Banner attribute codes seen on any loaded section of a course (Miami Plan areas, formats...).
  const attrsFor = (code) => {
    const out = new Set();
    for (const [k, v] of Object.entries(P.data)) if (k.startsWith(code + '|')) for (const s of v.rows || []) for (const a of s.attributes || []) out.add(a);
    return [...out];
  };
  const creditsFor = (code) => {
    for (const [k, v] of Object.entries(P.data)) if (k.startsWith(code + '|') && v.rows?.[0]?.credits) return Number(v.rows[0].credits);
    return 3;
  };

  window.PlannerView = {
    render,
    getPlan: () => P.plan,
    creditsFor, attrsFor, countsToward, titleFor,
    registered: (t) => registeredIn(t),
    regOf: (code, t) => regOf(code, t),
    setup: (opts) => { rerender = opts.rerender; toast = opts.toast; },
    openTab: (t) => { P.tab = t; },
    currentTab: () => P.tab,
    refreshRegistrations: (t) => ensureRegistrations(t, true),
    autoArrange, calendarFor,
    error: () => (P.ready ? null : P.error),
    // The section the plan uses for a course: the one the student picked, else the planner's conflict-free pick.
    usedCrn: (code, term) => plannedCrn(code, term) || (P.ready && planned(term).some((c) => c.code === code) ? arrange(term).secMap[code]?.crn || null : null),
    init, addCourse, addSection, removeCourse, setSection, plannedCrn, plannedTermOf, termSummary, others, registerTerm, regTerm: () => P.regTerm,
    // Terms open for registration (Winter, Spring and Summer 2027 in the demo), and reading each one's registration.
    liveTerms: () => (P.ready ? liveTerms() : []),
    watchRegistrations: () => { if (P.ready) liveTerms().forEach((t) => ensureRegistrations(t)); },
    // Terms whose offerings the audit can show: posted terms from the first open one through the next academic
    // year's summer (Winter 2027 to Summer 2028 in the demo).
    offeringTerms: () => (P.ready ? P.terms.map((t) => String(t.code)).filter((c) => c >= firstTerm() && c <= `${Number(String(P.regTerm).slice(0, 4)) + 1}30`).sort() : []),
    // Planning terms (`count` semesters from the first open term), with the summers and winters withExtra picks.
    upcomingTerms: (count, withExtra) => plannerTerms(count, withExtra),
    isShort, isWinter, limitNote, overNote,
    ready: () => P.ready, MAX_CREDITS, maxFor, isLive, noRoom, inWorkday, termStatus, resetSections,
    plannedEntry: (code, term) => planned(term).find((c) => c.code === code) || null,
    suggest: (audit, n = 4) => stillNeeded(audit).filter((s) => !plannedTermOf(s.code)).slice(0, n),
    nextTerms: () => plannerTerms(4),
    // The course panel's term chips: the same semesters with every summer between them.
    chipTerms: () => plannerTerms(4, () => true),
    // First planning term (a live summer before a fall registration, else the registration term).
    firstTerm: () => (P.regTerm ? firstTerm() : null),
    load,
  };
})();
