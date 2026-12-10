// Keeps data saved by older versions working after an update. Everything lives in chrome.storage.local and survives
// updates; when the shape of saved data changes, add a step here (and a test) instead of breaking old data.
// Runs from the background script when the extension is installed or updated, and again when the planner opens
// (it's a no-op once schemaVersion is current). Each step only fixes shapes; it never deletes a student's data.
// Works in the browser / service worker (OneStopMigrate) and in Node tests (module.exports).
(function (root) {
  const SCHEMA = 2;
  const trim = (c) => (typeof c === 'string' ? c.trim() : c);

  // 1 -> 2 (v0.8.1): trimmed course codes, audit type field, manual notes keyed by part name, tidy plan shape.
  // Each audit, program's notes and the plan is upgraded on its own: one odd record is left as it was (and
  // reported in `problems`) instead of stopping the whole upgrade.
  function toV2(d, partKey, problems = []) {
    const out = {};
    if (d.audits && typeof d.audits === 'object') {
      out.audits = {};
      for (const [k, a] of Object.entries(d.audits)) {
        try {
        const c = JSON.parse(JSON.stringify(a));
        for (const r of c.requirements || []) for (const s of r.subrequirements || []) for (const it of s.selectFrom || []) {
          if (it.code) it.code = trim(it.code);
          if (it.any) it.any = it.any.map(trim);
          if (it.all) it.all = it.all.map(trim);
        }
        for (const x of [...(c.transcript || []), ...(c.current || [])]) x.code = trim(x.code);
        if (!('auditType' in c)) c.auditType = /\|whatif$/.test(k) ? 'whatif' : null;
        // parserVersion stays as read (diagnostics report it); upgradedTo records this step.
        c.upgradedTo = 2;
        out.audits[k] = c;
        } catch (e) { out.audits[k] = a; problems.push(`audit ${k}: ${e.message}`); }
      }
    }
    if (d.manual && typeof d.manual === 'object' && partKey) {
      out.manual = {};
      for (const [program, entries] of Object.entries(d.manual)) {
        try {
        const audit = Object.entries(d.audits || {}).find(([k]) => k.replace(/\|whatif$/, '') === program)?.[1];
        const next = { ...entries };
        for (const [key, entry] of Object.entries(entries)) {
          const m = key.match(/^(.*)#(\d+)$/);
          if (!m || !audit) continue;
          const r = audit.requirements?.find((x) => (x.id || x.title) === m[1]);
          if (!r || !r.subrequirements?.[Number(m[2])]) continue;
          const named = partKey(r, Number(m[2]));
          if (named !== key && !next[named]) { next[named] = entry; delete next[key]; }
        }
        out.manual[program] = next;
        } catch (e) { out.manual[program] = entries; problems.push(`notes ${program}: ${e.message}`); }
      }
    }
    if (d.plan && typeof d.plan === 'object') {
      try {
        const terms = {};
        for (const [t, list] of Object.entries(d.plan.terms || {})) {
          const seen = new Set();
          // Trim first, so "CHM 111 " and "CHM 111" count as the same course.
          terms[String(t)] = (Array.isArray(list) ? list : []).filter((c) => c?.code).map((c) => ({ code: trim(c.code), crn: c.crn ?? null }))
            .filter((c) => !seen.has(c.code) && seen.add(c.code));
        }
        out.plan = { ...d.plan, terms };
      } catch (e) { problems.push(`plan: ${e.message}`); }
    }
    return out;
  }

  const KEYS = ['schemaVersion', 'audits', 'manual', 'plan'];

  // storage: chrome.storage.local (or a stand-in with get/set). partKey: OneStopManual.partKey.
  async function migrate(storage, partKey) {
    const d = await storage.get(KEYS);
    const from = d.schemaVersion || 1;
    if (from >= SCHEMA) return { from, to: from, changed: false, problems: [] };
    const problems = [];
    let changes = {};
    if (from < 2) changes = { ...changes, ...toV2(d, partKey, problems) };
    // Written in one call, right after reading, so a failure part-way leaves the old data as it was.
    await storage.set({ ...changes, schemaVersion: SCHEMA, migratedAt: new Date().toISOString() });
    return { from, to: SCHEMA, changed: true, problems };
  }

  // The background script and the planner page can both start an upgrade; a shared lock runs them one at a time
  // (the second then finds nothing to do).
  function run(storage, partKey = root.OneStopManual?.partKey) {
    const locks = root.navigator?.locks;
    return locks ? locks.request('onestop-migrate', () => migrate(storage, partKey)) : migrate(storage, partKey);
  }

  const api = { SCHEMA, run, toV2 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OneStopMigrate = api;
})(typeof self !== 'undefined' ? self : globalThis);
