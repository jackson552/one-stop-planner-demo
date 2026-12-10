// Which courses are offered in a term, so every "Choose from" list can mark offered / not-offered courses without a
// request per course. Kept on this device.
//
// How much of Banner to read depends on the audit:
// - Most audits list courses from 60+ subjects (Miami Plan lists span most departments), so one paged whole-term
//   search (~1 minute) is the cheapest way.
// - An audit that only has a few subjects left (typically a student close to graduating) gets one search per
//   subject instead, a few seconds and a fraction of the data. That index is "partial": courses in other subjects
//   are unknown, not "not offered".
// Whether a course is offered rarely changes once the schedule is out, so the list is kept for 3 days; seat counts
// in it are only shown while under 12 hours old (opening a course always loads live seats).
(function (root) {
  const OFFERED_TTL = 3 * 864e5;
  const SEATS_TTL = 12 * 3600 * 1000;
  const MAX_SUBJECTS = 12;
  const state = { term: null, index: null, loading: false, progress: null, error: null };
  const listeners = new Set();
  const notify = () => listeners.forEach((fn) => fn(state));
  let queued = null, failedAt = 0;

  async function load(term) {
    const { offerings = {} } = await chrome.storage.local.get('offerings');
    state.term = term;
    state.index = offerings[term] || null;
    return state.index;
  }

  const covers = (idx, subjects) => !idx.partial || (subjects != null && subjects.every((s) => idx.subjects.includes(s)));

  /**
   * @param term      term code
   * @param subjects  subjects the current audit needs (from subjectsFor), or null when it needs the whole term
   * @param force     rebuild even if the saved index is current
   */
  async function refresh(term, { force = false, subjects = null } = {}) {
    if (state.loading) { queued = [term, { force, subjects }]; return; }
    // After a failure, don't start another big search on every page update; Retry / Refresh still can.
    if (!force && state.error && Date.now() - failedAt < 5 * 60 * 1000) { notify(); return; }
    await load(term);
    const idx = state.index && state.index.version === root.OneStopBanner.INDEX_VERSION ? state.index : null;
    const fresh = idx && Date.now() - idx.fetchedAt < OFFERED_TTL;
    if (!force && fresh && covers(idx, subjects)) { notify(); return; }
    // Keep subjects an earlier audit asked for, so switching between audits doesn't search again.
    const want = subjects && [...new Set([...(fresh && idx.partial && !force ? idx.subjects : []), ...subjects])].sort();
    const partial = want != null && want.length <= MAX_SUBJECTS;
    state.loading = true; state.error = null; state.progress = { seen: 0, total: null, partial };
    notify();
    try {
      const onProgress = (seen, total) => { state.progress = { seen, total, partial }; notify(); };
      const index = partial ? await root.OneStopBanner.subjectsIndex(term, want, onProgress) : await root.OneStopBanner.termIndex(term, onProgress);
      const { offerings = {} } = await chrome.storage.local.get('offerings');
      // Keep only this term and the newest other term to bound storage.
      const keep = Object.fromEntries(Object.entries(offerings).filter(([t]) => t !== term).sort((a, b) => b[1].fetchedAt - a[1].fetchedAt).slice(0, 1));
      await chrome.storage.local.set({ offerings: { ...keep, [term]: index } });
      state.index = index;
    } catch (e) {
      state.error = e.message || 'Could not check offerings';
      failedAt = Date.now();
    }
    state.loading = false; state.progress = null;
    notify();
    if (queued) { const q = queued; queued = null; refresh(...q); }
  }

  // Subjects whose offerings an audit needs, or null when it needs the whole term (too many subjects).
  // Miami Plan requirements uAchieve lists no courses for are filled separately, by attribute (lib/tag-lists.js).
  function subjectsFor(audit) {
    const subjects = new Set();
    for (const r of audit.requirements || []) {
      if (r.heading || r.status === 'complete') continue;
      const open = (r.subrequirements || []).filter((s) => s.status !== 'complete');
      for (const s of open) for (const item of s.selectFrom) {
        if (item.subject) subjects.add(item.subject);
        else if (item.range) subjects.add(item.range.subject);
        else for (const c of item.any || item.all || [item.code]) if (c) subjects.add(c.split(' ')[0]);
      }
    }
    return subjects.size > MAX_SUBJECTS ? null : [...subjects].sort();
  }

  const subjectKnown = (subject) => !state.index.partial || state.index.subjects.includes(subject);

  // null = unknown (no index yet, or a subject the partial index didn't search), otherwise the course's summary or
  // false when not offered.
  function lookup(code) {
    if (!state.index || !subjectKnown(code.split(' ')[0])) return null;
    return state.index.courses[code] || false;
  }
  // Offered courses in a subject, optionally within a number range (for "any PSY 300–399" items).
  function inSubject(subject, from = 0, to = 999) {
    if (!state.index || !subjectKnown(subject)) return null;
    return Object.keys(state.index.courses).filter((c) => { const [s, n] = c.split(' '); const num = parseInt(n, 10); return s === subject && num >= from && num <= to; });
  }
  // Seat counts in the index are only worth showing while recent.
  const seatsFresh = () => !!state.index && Date.now() - state.index.fetchedAt < SEATS_TTL;

  root.OneStopOfferings = { state, load, refresh, lookup, inSubject, subjectsFor, seatsFresh, MAX_SUBJECTS, onChange: (fn) => listeners.add(fn) };
})(typeof window !== 'undefined' ? window : globalThis);
