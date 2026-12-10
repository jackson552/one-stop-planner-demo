// Courses offered in a term that carry a given Banner attribute (Miami Plan areas like "SI - Sustainability"), for
// requirements uAchieve lists no courses for. One attribute-filtered Banner search per area (about a second each),
// fetched only when such a requirement is opened, kept on this device for 3 days.
(function (root) {
  const TTL = 3 * 864e5;
  const state = { term: null, names: null, lists: {}, loading: new Set(), errors: {} };
  const listeners = new Set();
  const notify = () => listeners.forEach((fn) => fn(state));
  let namesPromise = null, namesFailedAt = 0;

  async function saved() { return (await chrome.storage.local.get('tagLists')).tagLists || {}; }
  async function save() {
    // Only the current term is kept.
    await chrome.storage.local.set({ tagLists: { [state.term]: { names: state.names, namesAt: state.namesAt, lists: state.lists } } });
  }

  async function use(term) {
    if (state.term === term) return;
    const t = (await saved())[term] || {};
    Object.assign(state, { term, names: t.names || null, namesAt: t.namesAt || 0, lists: t.lists || {}, errors: {} });
  }

  // Attribute code -> description for the term, e.g. { SI02: 'SI - Power, Justice, Change' }.
  function names(term) {
    // After a failure, wait a minute before asking Banner again (pages re-render often).
    if (!namesPromise && Date.now() - namesFailedAt < 60000) return Promise.reject(new Error('Banner unavailable'));
    namesPromise ||= (async () => {
      await use(term);
      if (state.names && Date.now() - state.namesAt < TTL) return state.names;
      const list = await root.OneStopBanner.attributeList(term);
      state.names = Object.fromEntries(list.map((a) => [a.code, String(a.description || '').trim()]));
      state.namesAt = Date.now();
      await save();
      notify();
      return state.names;
    })().catch((e) => { namesPromise = null; namesFailedAt = Date.now(); throw e; });
    return namesPromise;
  }

  // Make sure each code's course list is loaded (fetches the missing or stale ones, one at a time).
  async function ensure(term, codes) {
    await use(term);
    // Codes that failed wait for an explicit retry, so a re-render never loops requests.
    const want = codes.filter((c) => !state.loading.has(c) && !state.errors[c] && !(state.lists[c] && Date.now() - state.lists[c].fetchedAt < TTL));
    if (!want.length) return;
    want.forEach((c) => state.loading.add(c));
    notify();
    for (const code of want) {
      try {
        const courses = {};
        for (const s of await root.OneStopBanner.attributeCourses(term, code)) {
          const c = (courses[s.code] ||= { title: s.title || '', credits: s.credits, sections: 0, open: 0, capacity: 0, waitlisted: 0, attrs: [] });
          for (const a of s.attributes || []) if (!c.attrs.includes(a)) c.attrs.push(a);
          c.sections += 1;
          c.open += Math.max(0, s.open || 0);
          c.capacity += s.capacity || 0;
          c.waitlisted += s.waitCount || 0;
        }
        state.lists[code] = { fetchedAt: Date.now(), courses };
        delete state.errors[code];
      } catch (e) {
        state.errors[code] = e.message || 'Banner unavailable';
      }
      state.loading.delete(code);
      await save();
      notify();
    }
  }

  // { courses } for a code, or null when not loaded yet.
  const get = (code) => state.lists[code] || null;
  const retry = (term, code) => { delete state.errors[code]; return ensure(term, [code]); };

  root.OneStopTagLists = { state, names, ensure, get, retry, onChange: (fn) => listeners.add(fn) };
})(typeof window !== 'undefined' ? window : globalThis);
