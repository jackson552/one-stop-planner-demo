// Workday edition demo: copy of extension/lib/banner-search.js with no pause between requests (the pause is a
// courtesy to the real Banner; the demo's stand-in API answers instantly).
// Banner 9 "Browse Classes" connector (StudentRegistrationSsb class search), run in the student's own session.
// One search per subject per term, cached; returns sections in the planner's common shape.
(function (root) {
  const B = 'https://banss.miamioh.edu/StudentRegistrationSsb/ssb/';
  const TTL = 10 * 60 * 1000;
  const GAP_MS = 0;
  let token = null;
  let currentTerm = null;
  let chain = Promise.resolve();
  const memo = new Map();
  // While the student has Banner's Register for Classes open, wait: every search resets Banner's one search per
  // session and can change its term under them. Waits up to 15 minutes, then gives up.
  async function bannerBusy() {
    try { return (await chrome.tabs.query({ url: 'https://banss.miamioh.edu/StudentRegistrationSsb/ssb/classRegistration/*' })).length > 0; } catch { return false; }
  }
  async function waitUntilFree() {
    for (let waited = 0; await bannerBusy(); waited += 5000) {
      if (waited > 15 * 60 * 1000) throw new BannerUnavailable('Paused while Banner registration is open');
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  const queue = (fn) => { const p = chain.then(async () => { await waitUntilFree(); return fn(); }); chain = p.catch(() => {}).then(() => new Promise((r) => setTimeout(r, GAP_MS))); return p; };

  // Every request gives up after 15 s so one stalled call can't block the queue behind it; result pages of up to
  // 500 sections get 45 s.
  // When Banner's session has expired, pages that need sign-in redirect to Miami's sign-in site, and the browser
  // blocks that cross-site redirect: fetch fails with a TypeError ("Failed to fetch"). Report it as sign-in needed
  // (and forget the session token so the next try starts fresh) instead of a raw network error.
  class BannerUnavailable extends Error {}
  const tfetch = async (url, opts = {}, ms = 15000) => {
    try { return await fetch(url, { ...opts, signal: AbortSignal.timeout(ms) }); } catch (e) {
      if (e instanceof TypeError) {
        token = null; currentTerm = null;
        throw new BannerUnavailable(typeof navigator !== 'undefined' && navigator.onLine === false ? "You're offline" : 'Banner sign-in needed');
      }
      throw e;
    }
  };
  const PAGE_MS = 45000;

  // A response that isn't Banner's JSON (sign-in page, expired session, 401/403) means the saved session token is
  // no longer good: forget it so the next try signs the request again.
  async function bannerJson(res) {
    const type = res.headers?.get?.('content-type') || '';
    if (res.status === 401 || res.status === 403 || (type && !/json/i.test(type))) { token = null; currentTerm = null; throw new BannerUnavailable('Banner sign-in needed'); }
    if (!res.ok) throw new BannerUnavailable(`Banner request failed (${res.status})`);
    try { return await res.json(); } catch { token = null; currentTerm = null; throw new BannerUnavailable('Banner sign-in needed'); }
  }
  // Run a Banner call; if it failed because the session token went stale, get a fresh token and try once more.
  async function withSession(fn) {
    try { return await fn(); } catch (e) {
      if (token !== null || !(e instanceof BannerUnavailable) || !/sign-in/.test(e.message)) throw e;
      return fn();
    }
  }

  async function ensureToken() {
    if (token) return token;
    const res = await tfetch(`${B}term/termSelection?mode=search`, { credentials: 'include' });
    const html = await res.text();
    const m = html.match(/name="synchronizerToken"\s+content="([^"]+)"/);
    if (!m) throw new BannerUnavailable('Banner sign-in needed');
    token = m[1];
    return token;
  }
  const headers = () => ({ 'X-Synchronizer-Token': token, 'X-Requested-With': 'XMLHttpRequest' });

  async function terms() {
    await ensureToken();
    const list = await queue(async () => (await tfetch(`${B}classSearch/getTerms?searchTerm=&offset=1&max=12`, { credentials: 'include', headers: headers() })).json());
    return list.map((t) => ({ code: t.code, label: t.description.replace(/\s*\(View Only\)/, ''), viewOnly: /View Only/.test(t.description) }));
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Banner caches the last search in the session: a new search returns the previous results unless the
  // search form is reset first. Reset keeps the selected term.
  const resetSearch = () => tfetch(`${B}classSearch/resetDataForm`, { method: 'POST', credentials: 'include', headers: headers() });
  // Always selects the term, even if this connector set it last: the student's own Banner tab may have changed it,
  // and a search in the wrong term can come back empty, which would read as "not offered".
  async function setTerm(term) {
    const res = await tfetch(`${B}term/search?mode=search`, {
      method: 'POST', credentials: 'include',
      headers: { ...headers(), 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `term=${encodeURIComponent(term)}&studyPath=&studyPathText=&startDatepicker=&endDatepicker=`,
    });
    if (!res.ok) throw new BannerUnavailable(`Banner term selection failed (${res.status})`);
    currentTerm = term;
  }

  const hhmm = (s) => (s ? Number(s.slice(0, 2)) * 60 + Number(s.slice(2)) : null);
  const DAY_KEYS = [['monday', 'M'], ['tuesday', 'T'], ['wednesday', 'W'], ['thursday', 'R'], ['friday', 'F'], ['saturday', 'S'], ['sunday', 'U']];

  // Miami leaves Banner's "instructional method" empty and marks the format with section attributes instead.
  // code -> [mode, short label for tags, long label]
  const MODES = {
    ONLA: ['online', 'Online · async', 'Online, no set meeting times'],
    ONLS: ['online', 'Online · live', 'Online, live class meetings'],
    ONL: ['online', 'Online', 'Online'],
    HYBA: ['hybrid', 'Hybrid · async', 'Hybrid, part online without set times'],
    HYBS: ['hybrid', 'Hybrid', 'Hybrid, part online'],
  };
  const formatOf = (codes) => {
    const code = ['ONLA', 'ONLS', 'HYBA', 'HYBS', 'ONL'].find((c) => codes.includes(c));
    return code ? { mode: MODES[code][0], modeShort: MODES[code][1], modeLabel: MODES[code][2] } : { mode: null, modeShort: null, modeLabel: null };
  };

  // Banner JSON section -> planner section.
  function normalize(s) {
    const codes = (s.sectionAttributes || []).map((a) => a.code);
    const format = formatOf(codes);
    const meetings = (s.meetingsFaculty || []).map((mf) => mf.meetingTime || {})
      .filter((m) => !/exam/i.test(m.meetingTypeDescription || '') && !(m.startDate && m.startDate === m.endDate))
      .map((m) => ({
        days: DAY_KEYS.filter(([k]) => m[k]).map(([, d]) => d).join('') || null,
        start: hhmm(m.beginTime), end: hhmm(m.endTime),
        room: [m.building, m.room].filter(Boolean).join(' ') || null,
        building: m.buildingDescription || null,
        dates: m.startDate && m.endDate ? `${m.startDate} - ${m.endDate}` : null,
      }));
    const instructor = (s.faculty || []).find((f) => f.primaryIndicator)?.displayName || s.faculty?.[0]?.displayName || null;
    return {
      code: `${s.subject} ${s.courseNumber}`,
      crn: String(s.courseReferenceNumber),
      section: String(s.sequenceNumber || '').trim(),
      title: s.courseTitle ? s.courseTitle.replace(/&amp;/g, '&') : null,
      credits: s.creditHours ?? s.creditHourLow ?? null,
      capacity: s.maximumEnrollment ?? null,
      enrolled: s.enrollment ?? null,
      open: s.seatsAvailable ?? null,
      waitCapacity: s.waitCapacity ?? 0,
      waitCount: s.waitCount ?? 0,
      waitOpen: s.waitAvailable ?? 0,
      reserved: !!s.reservedSeatSummary,
      linked: !!s.isSectionLinked,
      method: s.instructionalMethodDescription || format.modeLabel || null,
      ...format,
      campus: s.campusDescription || null,
      attributes: (s.sectionAttributes || []).map((a) => a.code),
      attributeNames: Object.fromEntries((s.sectionAttributes || []).filter((a) => a.description).map((a) => [a.code, a.description])),
      instructor,
      meetings,
    };
  }

  // All sections for a subject in a term: Oxford campus only, or every campus with anyCampus (a student's own
  // registrations can be at a regional campus).
  const oxford = (rows) => rows.filter((s) => !s.campus || /oxford/i.test(s.campus));
  async function subject(term, subj, anyCampus = false) {
    const key = `${term}|${subj}`;
    const hit = memo.get(key);
    if (hit && Date.now() - hit.at < TTL) return anyCampus ? hit.data : oxford(hit.data);
    await ensureToken();
    // The whole search (reset, term, every page) runs as one queued step so lookups can't interleave.
    const rows = await queue(async () => {
      await resetSearch();
      await setTerm(term);
      const out = [];
      for (let offset = 0; offset < 2000; offset += 500) {
        if (offset) await sleep(GAP_MS);
        const url = `${B}searchResults/searchResults?txt_subject=${encodeURIComponent(subj)}&txt_term=${term}&startDatepicker=&endDatepicker=&pageOffset=${offset}&pageMaxSize=500&sortColumn=subjectDescription&sortDirection=asc`;
        const page = await bannerJson(await tfetch(url, { credentials: 'include', headers: headers() }, PAGE_MS));
        if (!page.success) throw new BannerUnavailable('Banner search was not accepted');
        out.push(...(page.data || []));
        if (out.length >= (page.totalCount || 0)) break;
      }
      return out;
    });
    // Never trust results for a different subject or term (a stale Banner search); let the caller fall back.
    if (rows.some((s) => s.subject !== subj || String(s.term) !== String(term))) {
      currentTerm = null;
      throw new BannerUnavailable('Banner returned results for a different search');
    }
    const data = rows.map(normalize);
    memo.set(key, { at: Date.now(), data });
    return anyCampus ? data : oxford(data);
  }

  const INDEX_VERSION = 3;
  // Every course offered in a term, as a compact index: { code: { title, credits, sections, open, capacity, waitlisted, attrs } }.
  // One paged search for the whole term (~8 pages of 500 for a semester, about a minute), Oxford campus only.
  async function termIndex(term, onProgress = () => {}) {
    await ensureToken();
    return queue(async () => {
      await resetSearch();
      await setTerm(term);
      const courses = {}, attrNames = {};
      let seen = 0, total = null;
      for (let offset = 0; offset < 20000; offset += 500) {
        if (offset) await sleep(GAP_MS);
        const url = `${B}searchResults/searchResults?txt_term=${term}&startDatepicker=&endDatepicker=&pageOffset=${offset}&pageMaxSize=500&sortColumn=subjectDescription&sortDirection=asc`;
        const page = await bannerJson(await tfetch(url, { credentials: 'include', headers: headers() }, PAGE_MS));
        if (!page.success) throw new BannerUnavailable('Banner search was not accepted');
        const rows = page.data || [];
        if (rows.some((s) => String(s.term) !== String(term))) { currentTerm = null; throw new BannerUnavailable('Banner returned results for a different term'); }
        total = page.totalCount;
        for (const s of rows) {
          if (s.campusDescription && !/oxford/i.test(s.campusDescription)) continue;
          const code = `${s.subject} ${s.courseNumber}`;
          const c = (courses[code] ||= { title: (s.courseTitle || '').replace(/&amp;/g, '&'), credits: s.creditHours ?? s.creditHourLow ?? null, sections: 0, open: 0, capacity: 0, waitlisted: 0, attrs: [] });
          // Section attributes (Miami Plan areas, capstone, advanced writing, ...); names kept once per index.
          for (const a of s.sectionAttributes || []) {
            if (!c.attrs.includes(a.code)) c.attrs.push(a.code);
            if (a.description) attrNames[a.code] = a.description;
          }
          c.sections += 1;
          c.open += Math.max(0, s.seatsAvailable || 0);
          c.capacity += s.maximumEnrollment || 0;
          c.waitlisted += s.waitCount || 0;
        }
        seen += rows.length;
        onProgress(seen, total);
        if (!rows.length || seen >= total) break;
      }
      return { version: INDEX_VERSION, term, fetchedAt: Date.now(), partial: false, totalSections: total, courses, attrNames };
    });
  }

  // The student's own registrations for a term, from Banner's "View Registration Information" (read-only).
  // Statuses look like "**Web Registered**", "**Registered**", "Wait Listed", "Dropped - Web".
  const regStatus = (s) => (/drop|withdr|delete/i.test(s) ? 'dropped' : /wait/i.test(s) ? 'waitlisted' : /regist/i.test(s) ? 'registered' : 'other');
  function parseRegistrations(json) {
    if (!json?.data || !Array.isArray(json.data.registrations)) throw new BannerUnavailable('Banner registration info was not available');
    return json.data.registrations.map((r) => {
      const text = String(r.courseRegistrationStatusDescription || r.statusDescription || '').replace(/\*/g, '').trim();
      return {
        code: `${r.subject} ${r.courseNumber}`, crn: String(r.courseReferenceNumber), section: String(r.sequenceNumber || '').trim(),
        credits: r.creditHour ?? null, statusText: text, status: regStatus(text), waitlistPosition: r.waitlistPriority ?? null,
      };
    }).filter((r) => r.status !== 'dropped');
  }
  async function registrations(term) {
    await ensureToken();
    return queue(async () => {
      const res = await tfetch(`${B}registrationHistory/reset?term=${encodeURIComponent(term)}`, { credentials: 'include', headers: headers() });
      currentTerm = null; // this page can change the session's term; the next class search sets it again
      return parseRegistrations(await bannerJson(res));
    });
  }

  // The same index, built from one search per subject: for audits that only need a few subjects. The subject
  // searches are cached like any other, so opening a course in one of them afterwards needs no new request.
  async function subjectsIndex(term, subjects, onProgress = () => {}) {
    const courses = {}, attrNames = {};
    let total = 0;
    for (let i = 0; i < subjects.length; i++) {
      for (const s of await subject(term, subjects[i])) {
        const c = (courses[s.code] ||= { title: s.title || '', credits: s.credits, sections: 0, open: 0, capacity: 0, waitlisted: 0, attrs: [] });
        for (const a of s.attributes || []) if (!c.attrs.includes(a)) c.attrs.push(a);
        Object.assign(attrNames, s.attributeNames || {});
        c.sections += 1;
        c.open += Math.max(0, s.open || 0);
        c.capacity += s.capacity || 0;
        c.waitlisted += s.waitCount || 0;
        total += 1;
      }
      onProgress(i + 1, subjects.length);
    }
    return { version: INDEX_VERSION, term, fetchedAt: Date.now(), partial: true, subjects: [...subjects], totalSections: total, courses, attrNames };
  }

  // Attributes used in a term (Miami Plan areas, formats...): [{ code, description }].
  async function attributeList(term) {
    await ensureToken();
    return bannerJson(await tfetch(`${B}classSearch/get_attribute?searchTerm=&term=${encodeURIComponent(term)}&offset=1&max=300`, { credentials: 'include', headers: headers() }));
  }

  // Every Oxford section in a term carrying one attribute, e.g. 'SI02' (one search, about a second).
  async function attributeCourses(term, code) {
    const key = `${term}|@${code}`;
    const hit = memo.get(key);
    if (hit && Date.now() - hit.at < TTL) return hit.data;
    await ensureToken();
    const rows = await queue(async () => {
      await resetSearch();
      await setTerm(term);
      const out = [];
      for (let offset = 0; offset < 5000; offset += 500) {
        if (offset) await sleep(GAP_MS);
        const page = await bannerJson(await tfetch(`${B}searchResults/searchResults?txt_attribute=${encodeURIComponent(code)}&txt_term=${term}&startDatepicker=&endDatepicker=&pageOffset=${offset}&pageMaxSize=500&sortColumn=subjectDescription&sortDirection=asc`, { credentials: 'include', headers: headers() }, PAGE_MS));
        if (!page.success) throw new BannerUnavailable('Banner search was not accepted');
        out.push(...(page.data || []));
        if (out.length >= (page.totalCount || 0)) break;
      }
      return out;
    });
    // Same stale-search guard as subject(): every row must be this term and carry this attribute.
    if (rows.some((s) => String(s.term) !== String(term) || !(s.sectionAttributes || []).some((a) => a.code === code))) {
      currentTerm = null;
      throw new BannerUnavailable('Banner returned results for a different search');
    }
    const data = rows.map(normalize).filter((s) => !s.campus || /oxford/i.test(s.campus));
    memo.set(key, { at: Date.now(), data });
    return data;
  }

  async function sections(code, term, { anyCampus = false } = {}) {
    const [subj] = code.split(' ');
    return (await subject(term, subj, anyCampus)).filter((s) => s.code === code);
  }

  const api = {
    terms, formatOf, normalize, parseRegistrations,
    sections: (code, term, opts) => withSession(() => sections(code, term, opts)),
    subject: (term, subj) => withSession(() => subject(term, subj)),
    termIndex: (term, onProgress) => withSession(() => termIndex(term, onProgress)),
    subjectsIndex: (term, subjects, onProgress) => withSession(() => subjectsIndex(term, subjects, onProgress)),
    attributeList: (term) => withSession(() => attributeList(term)),
    attributeCourses: (term, code) => withSession(() => attributeCourses(term, code)),
    registrations: (term) => withSession(() => registrations(term)),
    INDEX_VERSION, BannerUnavailable, reset: () => { token = null; currentTerm = null; memo.clear(); },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OneStopBanner = api;
})(typeof window !== 'undefined' ? window : globalThis);
