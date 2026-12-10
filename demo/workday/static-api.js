// Workday edition demo, static hosting: the fake server's Workday routes (demo/fake-banner/server.mjs), answered in
// the browser instead, so the demo runs from plain files (Cloudflare Pages). Built into the site by
// tools/build-workday-static.mjs; the local demo (node demo/fake-banner/server.mjs) doesn't load this file.
//
// Data (static-data/): the Spring 2027 and Fall 2026 schedules (instructor names removed), the seat setups the
// demo uses, the current-semester classes, and the course descriptions. Registrations, drops and seat changes made
// in the demo are saved in this browser (localStorage), so every visitor has their own copy; Reset demo clears it.
(function (root) {
  const DATA = new URL('static-data/', document.currentScript.src).href;
  const KEY = 'wd-static-state';
  const realFetch = root.fetch.bind(root);
  const getJson = (name) => realFetch(DATA + name).then((r) => { if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`); return r.json(); });

  // ───── data ─────
  let loaded = null;
  const D = { snapshots: {}, seatEdits: {}, defaultRegs: {}, info: null };
  function load() {
    loaded ||= Promise.all([getJson('schedule-202720.json'), getJson('schedule-202710.json'), getJson('seat-edits.json'), getJson('current-classes.json')])
      .then(([spring, fall, seatEdits, current]) => {
        D.snapshots[spring.term] = spring;
        D.snapshots[fall.term] = fall;
        D.seatEdits = seatEdits;
        for (const [term, codes] of Object.entries(current)) if (D.snapshots[term] && Array.isArray(codes)) D.defaultRegs[term] = pickSections(D.snapshots[term], codes);
      });
    return loaded;
  }
  let infoLoaded = null;
  const courseInfo = () => (infoLoaded ||= getJson('course-info.json').then((d) => { D.info = d.courses || {}; return D.info; }).catch(() => ({})));

  // The demo student's current classes: one Oxford section per course, without time conflicts (as the server does).
  const minutes = (t) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(2)) : null);
  const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  const slots = (s) => (s.meetingsFaculty || []).map((m) => m.meetingTime || {}).filter((m) => m.beginTime && m.meetingTypeDescription !== 'Exam')
    .flatMap((m) => DAYS.filter((d) => m[d]).map((d) => ({ d, a: minutes(m.beginTime), b: minutes(m.endTime) })));
  const clash = (x, y) => slots(x).some((p) => slots(y).some((q) => p.d === q.d && p.a < q.b && q.a < p.b));
  function pickSections(snap, codes) {
    const picked = [];
    for (const code of codes) {
      const options = snap.sections.filter((s) => `${s.subject} ${s.courseNumber}` === code && /oxford/i.test(s.campusDescription || '') && slots(s).length);
      const s = options.find((o) => !picked.some((p) => clash(o, p))) || options[0];
      if (s) picked.push(s);
    }
    return Object.fromEntries(picked.map((s) => [s.courseReferenceNumber, 'registered']));
  }

  // ───── this visitor's changes ─────
  const blank = () => ({ sections: {}, registrations: {} });
  let state;
  try { state = { ...blank(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { state = blank(); }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {} };
  const regsOf = (key) => Object.fromEntries(Object.entries(state.registrations[key] || {}).filter(([, st]) => st && st !== 'none'));
  // Registrations for a term: the current semester's classes, then anything registered in the demo. Winter 2027 on
  // starts empty.
  const regsFor = (term) => (term < '202715' ? { ...D.defaultRegs[term], ...regsOf(`wd:${term}`) } : regsOf(`wd:${term}`));

  // ───── terms ─────
  // Fall 2026 (current) through Summer 2033, newest first; Winter, Spring and Summer 2027 are open for registration.
  // Terms after the two saved schedules reuse the same season's (summers reuse Spring) with every seat open, and
  // winters are Spring's online sections with January dates. A copy of the fake server's (server.mjs): change both.
  const SEASON_NAME = { 10: 'Fall Semester', 15: 'Winter Term', 20: 'Spring Semester', 30: 'Summer Term' };
  const OPEN = ['202715', '202720', '202730'];
  const TERMS = [];
  for (let y = 2027; y <= 2033; y++) for (const season of ['10', '15', '20', '30']) {
    const code = `${y}${season}`;
    TERMS.push({ code, description: `${SEASON_NAME[season]} ${y - 1}-${String(y).slice(2)}${OPEN.includes(code) ? '' : ' (View Only)'}` });
  }
  TERMS.reverse();
  // Winter 2027 keeps Spring's seat counts (its registration is under way); later winters start empty.
  function winterFrom(from, term, desc) {
    const y = term.slice(0, 4);
    const online = (s) => (s.sectionAttributes || []).some((a) => /^(ONLA|ONLS|ONL)$/.test(a.code));
    const dated = (m) => m && { ...m, startDate: `01/04/${y}`, endDate: `01/22/${y}` };
    return { ...from, term, termDesc: desc, sections: from.sections.filter(online).map((s) => ({ ...s, term, termDesc: desc,
      ...(term === '202715' ? {} : { enrollment: 0, waitCount: 0 }),
      meetingsFaculty: (s.meetingsFaculty || []).map((mf) => ({ ...mf, meetingTime: dated(mf.meetingTime) })) })) };
  }
  const borrowed = {};
  function snapshotFor(term) {
    if (D.snapshots[term]) return D.snapshots[term];
    if (!TERMS.some((t) => t.code === term)) return undefined;
    const season = term.slice(4);
    const from = D.snapshots[season === '10' ? '202710' : '202720'];
    if (!from) return undefined;
    const y = Number(term.slice(0, 4)), desc = `${SEASON_NAME[season]} ${y - 1}-${String(y).slice(2)}`;
    borrowed[term] ||= season === '15' ? winterFrom(from, term, desc)
      : { ...from, term, termDesc: desc, sections: from.sections.map((s) => ({ ...s, term, termDesc: desc, enrollment: 0, waitCount: 0 })) };
    return borrowed[term];
  }
  // A section with the demo's seat setups and this visitor's changes; open seats follow from the counts.
  function section(term, raw) {
    const e = D.seatEdits[`${term}|${raw.courseReferenceNumber}`];
    const w = state.sections[`wd:${term}|${raw.courseReferenceNumber}`];
    const s = e || w ? { ...raw, ...e, ...w } : raw;
    const seatsAvailable = (s.maximumEnrollment ?? 0) - (s.enrollment ?? 0);
    const waitAvailable = Math.max(0, (s.waitCapacity ?? 0) - (s.waitCount ?? 0));
    return { ...s, seatsAvailable, waitAvailable, openSection: seatsAvailable > 0 };
  }

  // ───── answers ─────
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  let sessionTerm = '202720';

  async function banner(path, q, opts) {
    if (path === 'term/termSelection') return new Response('<!doctype html><meta name="synchronizerToken" content="static-demo-token"><title>Select a Term</title>', { headers: { 'Content-Type': 'text/html' } });
    if (path === 'classSearch/getTerms') return json(TERMS);
    if (path === 'classSearch/resetDataForm') return json(true);
    if (path === 'term/search') {
      const term = new URLSearchParams(String(opts?.body || '')).get('term');
      if (term) sessionTerm = term;
      return json({ fwdURL: '/StudentRegistrationSsb/ssb/classSearch/classSearch' });
    }
    await load();
    if (path === 'classSearch/get_attribute') return json(snapshotFor(q.get('term') || sessionTerm)?.attributes || []);
    if (path === 'searchResults/searchResults') {
      const term = q.get('txt_term') || sessionTerm;
      const subj = q.get('txt_subject'), attr = q.get('txt_attribute'), num = q.get('txt_courseNumber');
      const rows = (snapshotFor(term)?.sections || []).filter((s) => (!subj || s.subject === subj) && (!num || s.courseNumber === num)
        && (!attr || (s.sectionAttributes || []).some((a) => a.code === attr)));
      const offset = Number(q.get('pageOffset') || 0), max = Number(q.get('pageMaxSize') || 10);
      const data = rows.slice(offset, offset + max).map((s) => section(term, s));
      return json({ success: true, totalCount: rows.length, data, pageOffset: offset, pageMaxSize: max, sectionsFetchedCount: data.length });
    }
    if (path === 'registrationHistory/reset') {
      const term = q.get('term') || sessionTerm;
      const byCrn = Object.fromEntries((snapshotFor(term)?.sections || []).map((s) => [s.courseReferenceNumber, s]));
      const registrations = Object.entries(regsFor(term)).map(([crn, status]) => {
        const s = byCrn[crn] || {};
        return { courseReferenceNumber: crn, subject: s.subject, courseNumber: s.courseNumber, sequenceNumber: s.sequenceNumber, creditHour: s.creditHours ?? s.creditHourLow ?? 3,
          courseRegistrationStatusDescription: status === 'waitlisted' ? 'Waitlisted' : 'Registered', waitlistPriority: status === 'waitlisted' ? (state.positions?.[`wd:${term}|${crn}`] || 1) : null };
      });
      return json({ success: true, data: { registrations } });
    }
    return json({ success: false, message: `no ${path} in the static demo` }, 404);
  }

  async function api(path, q, opts) {
    if (path === 'course-info') {
      await load();
      let code = (q.get('code') || '').toUpperCase().trim();
      if (!code && q.get('crn')) {
        const s = snapshotFor(q.get('term') || '202720')?.sections.find((x) => x.courseReferenceNumber === q.get('crn'));
        if (s) code = `${s.subject} ${s.courseNumber}`;
      }
      const info = (await courseInfo())[code];
      return json(info ? { code, ...info } : { code, error: 'no description saved' });
    }
    const b = JSON.parse(opts?.body || '{}');
    const term = b.term || '202720';
    if (path === 'wd-register') {
      await load();
      const raw = snapshotFor(term)?.sections.find((x) => x.courseReferenceNumber === b.crn);
      if (!raw) return json({ error: 'no such section' }, 404);
      const regs = (state.registrations[`wd:${term}`] ||= {});
      const was = regsFor(term)[b.crn];
      const cur = section(term, raw);
      const key = `wd:${term}|${b.crn}`;
      const next = { ...state.sections[key] };
      if (b.action === 'drop') {
        regs[b.crn] = 'none';
        if (was === 'registered') next.enrollment = Math.max(0, cur.enrollment - 1);
        if (was === 'waitlisted') next.waitCount = Math.max(0, cur.waitCount - 1);
      } else if (b.action === 'waitlist') {
        regs[b.crn] = 'waitlisted';
        next.waitCount = (cur.waitCount || 0) + 1;
        (state.positions ||= {})[key] = next.waitCount;
      } else {
        regs[b.crn] = 'registered';
        next.enrollment = (cur.enrollment || 0) + 1;
      }
      state.sections[key] = next;
      save();
      return json({ ok: true, section: section(term, raw) });
    }
    if (path === 'wd-reset') { state = blank(); save(); return json({ ok: true }); }
    return json({ error: 'unknown' }, 404);
  }

  // For the page's fetch wrapper: an answer for the demo's API addresses, or null for anything else.
  async function handle(url, opts = {}) {
    const u = new URL(String(url), location.href);
    if (u.origin !== location.origin) return null;
    const m = u.pathname.match(/\/workday-api\/StudentRegistrationSsb\/ssb\/(.+)$/);
    if (m) return banner(m[1], u.searchParams, opts);
    const a = u.pathname.match(/\/fake-banner\/api\/(.+)$/);
    if (a) return api(a[1], u.searchParams, opts);
    return null;
  }

  root.WdStaticApi = { handle };
})(window);
