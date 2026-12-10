// Unified section lookups for the planner: Banner Browse Classes first, Course List as backup.
// Future terms are projected from the newest schedule of the same season. Course facts (title, credits,
// prerequisites) are cached on the device for a week.
(function (root) {
  const T = root.OneStopTerms, Banner = root.OneStopBanner, CL = root.OneStopCourseList, Pre = root.OneStopPrereq;
  const INFO_TTL = 7 * 864e5;
  let termsPromise = null;
  const status = { source: null, note: null };

  // Pause Banner searches while the student has Banner registration open (Banner keeps one search term per session).
  async function bannerBusy() {
    try {
      const tabs = await chrome.tabs.query({ url: 'https://banss.miamioh.edu/StudentRegistrationSsb/ssb/classRegistration/*' });
      return tabs.length > 0;
    } catch { return false; }
  }

  // Terms on the schedule, newest first: [{ code, label, viewOnly }].
  function available() {
    termsPromise ||= (async () => {
      try { return await Banner.terms(); } catch {
        const { terms } = await CL.context();
        return terms.map((t) => ({ code: t.code, label: t.label, viewOnly: false }));
      }
    })().then((list) => list.filter((t) => /^\d{6}$/.test(String(t.code)))) // term codes go into the page as-is
      .catch((e) => { termsPromise = null; throw e; });
    return termsPromise;
  }

  async function registrationTerm() {
    const list = await available();
    if (!list?.length) throw new Error('Banner returned no terms');
    return T.registrationTerm(list);
  }
  // A summer open for registration next to the registration term (or null).
  async function liveSummer() {
    return T.liveSummer(await available(), await registrationTerm());
  }

  // Course List rows -> common shape.
  const fromCourseList = (code, r) => ({
    code, crn: r.crn, section: r.section, title: r.title, credits: Number(r.credits) || null,
    capacity: r.capacity, enrolled: r.enrolled, open: r.open, waitCapacity: null, waitCount: null, waitOpen: null,
    method: r.delivery, instructor: null,
    // Course List says it in words ("Face-to-Face", "Online", "Hybrid").
    mode: /online|distance/i.test(r.delivery || '') ? 'online' : /hybrid/i.test(r.delivery || '') ? 'hybrid' : null,
    modeShort: /online|distance/i.test(r.delivery || '') ? 'Online' : /hybrid/i.test(r.delivery || '') ? 'Hybrid' : null,
    meetings: r.meetings.filter((m) => m.days).map((m) => ({ days: m.days, start: m.start, end: m.end, room: m.room || null, dates: null })),
  });

  // ───── campuses ─────
  // The campuses a student plans on, saved on the device (Oxford unless they choose others). Banner's names.
  const CAMPUSES = ['Oxford', 'Hamilton', 'Middletown', 'VOA - West Chester', 'Luxembourg'];
  const DEFAULT_CAMPUSES = ['Oxford'];
  let campusPref = null;
  async function campuses() {
    if (!campusPref) {
      const { campuses: saved } = await chrome.storage.local.get('campuses');
      campusPref = Array.isArray(saved) && saved.length ? saved : DEFAULT_CAMPUSES;
    }
    return campusPref;
  }
  async function setCampuses(list) {
    campusPref = list?.length ? [...list] : DEFAULT_CAMPUSES;
    await chrome.storage.local.set({ campuses: campusPref });
    return campusPref;
  }
  // Delete saved data, or another tab changed the choice: read it again next time.
  chrome.storage.onChanged.addListener((changes, area) => { if (area === 'local' && 'campuses' in changes) campusPref = null; });
  // Course List rows carry no campus: its search asks for Oxford only.
  const campusOf = (s) => s.campus || 'Oxford';
  const oxfordOnly = (list) => list.length === 1 && list[0] === 'Oxford';

  // { term, sourceTerm, projected, published, source, rows, elsewhere }
  // rows: sections on the allowed campuses (the saved preference, or opts.campuses). elsewhere: { campus: count } for
  // the sections left out, so the student can be told where else the course runs.
  async function forCourse(code, term, opts = {}) {
    const list = await available();
    const codes = list.map((t) => t.code);
    const published = codes.includes(term);
    const sourceTerm = published ? term : T.sourceFor(term, codes);
    if (!sourceTerm) return { term, sourceTerm: null, projected: true, published, source: null, rows: [], elsewhere: {} };
    const allowed = opts.campuses || await campuses();
    const elsewhere = {};
    const onCampus = (rs) => rs.filter((r) => {
      const c = campusOf(r);
      if (allowed.includes(c)) return true;
      elsewhere[c] = (elsewhere[c] || 0) + 1;
      return false;
    });
    let rows, source;
    if (!(await bannerBusy())) {
      try { rows = onCampus(await Banner.sections(code, sourceTerm, { anyCampus: true })); source = 'Banner'; } catch (e) { status.note = e.message; }
    } else status.note = 'Banner registration is open in another tab, so seats come from Course List';
    if (!rows) {
      rows = (await CL.sections(code, sourceTerm)).map((r) => fromCourseList(code, r));
      source = 'Course List';
      // Course List only lists Oxford, so it can't say whether a course runs on the other campuses chosen. Show its
      // Oxford sections and say so, instead of calling the course not offered.
      if (oxfordOnly(allowed)) rows = onCampus(rows);
      else status.note = `${status.note ? status.note + '. ' : ''}Course List lists Oxford sections only, so other campuses can't be checked right now`;
    }
    else if (!rows.length && !Object.keys(elsewhere).length) {
      // Before telling a student a course isn't offered, confirm with Course List.
      try {
        const cl = onCampus((await CL.sections(code, sourceTerm)).map((r) => fromCourseList(code, r)));
        if (cl.length) { rows = cl; source = 'Course List'; status.note = `Banner didn't list ${code}; sections from Course List`; }
      } catch { /* keep Banner's answer */ }
    }
    status.source = source;
    if (rows[0]) remember(code, { title: rows[0].title, credits: rows[0].credits });
    return { term, sourceTerm, projected: sourceTerm !== term, published, source, rows, elsewhere };
  }

  // ───── course facts cache ─────
  async function remember(code, facts) {
    const { courseInfo = {} } = await chrome.storage.local.get('courseInfo');
    courseInfo[code] = { ...courseInfo[code], ...facts, at: Date.now() };
    await chrome.storage.local.set({ courseInfo });
  }

  // Prerequisites come from Course List's section detail (JSON), cached.
  async function info(code, crnHint, termHint) {
    const { courseInfo = {} } = await chrome.storage.local.get('courseInfo');
    const hit = courseInfo[code];
    if (hit && hit.preText !== undefined && Date.now() - hit.at < INFO_TTL) return { ...hit, pre: Pre.parse(hit.preText) };
    let crn = crnHint, term = termHint;
    if (!crn) {
      term = await registrationTerm();
      const r = await forCourse(code, term);
      crn = r.rows[0]?.crn;
      term = r.sourceTerm;
    }
    if (!crn) return hit ? { ...hit, pre: Pre.parse(hit.preText) } : null;
    const d = await CL.detail(crn, term);
    const preText = d.prerequisiteString && d.prerequisiteString !== 'None' ? d.prerequisiteString.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : '';
    const desc = (d.courseDescription || '').split('\n').slice(1).join(' ').replace(/\s+/g, ' ').trim().slice(0, 420);
    await remember(code, { preText, desc });
    return { ...(hit || {}), preText, desc, pre: Pre.parse(preText) };
  }

  root.OneStopSections = { available, registrationTerm, liveSummer, forCourse, info, status, campuses, setCampuses, CAMPUSES };
})(typeof window !== 'undefined' ? window : globalThis);
