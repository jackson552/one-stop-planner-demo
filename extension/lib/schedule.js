// Time-conflict checks and automatic section picking for the planner. Sections use the common shape
// { crn, open, meetings: [{ days: 'MW', start: 510, end: 590, dates: '01/25/2027 - 05/14/2027' }] }.
(function (root) {
  const dayNum = (d) => { if (!d) return null; const m = d.match(/(\d{2})\/(\d{2})/); return m ? Number(m[1]) * 31 + Number(m[2]) : null; };
  const range = (m) => {
    const [a, b] = (m.dates || '').split(' - ');
    return [dayNum(a) ?? 0, dayNum(b) ?? 999];
  };

  function overlaps(a, b) {
    for (const x of a.meetings || []) for (const y of b.meetings || []) {
      if (!x.days || !y.days || x.start == null || y.start == null) continue;
      if (![...x.days].some((d) => y.days.includes(d))) continue;
      if (x.start >= y.end || y.start >= x.end) continue;
      const [xs, xe] = range(x), [ys, ye] = range(y);
      if (xe < ys || ye < xs) continue; // different parts of term (sprint courses)
      return true;
    }
    return false;
  }

  function conflicts(chosen) {
    const out = [];
    for (let i = 0; i < chosen.length; i++) for (let j = i + 1; j < chosen.length; j++) {
      if (overlaps(chosen[i].section, chosen[j].section)) out.push([chosen[i].code, chosen[j].code]);
    }
    return out;
  }

  // Pick one section per course with no conflicts, preferring open seats and mid-day times. `locked` keeps choices.
  function autoArrange(courses, locked = {}) {
    const result = {};
    const picked = [];
    const order = Object.keys(courses).sort((a, b) => courses[a].length - courses[b].length);
    for (const code of order) {
      const secs = courses[code];
      if (!secs.length) { result[code] = null; continue; }
      const keep = locked[code] && secs.find((s) => s.crn === locked[code]);
      if (keep) { picked.push(keep); result[code] = keep.crn; continue; }
      const score = (s) => ((s.open ?? 1) > 0 ? 0 : 1000) + Math.abs((s.meetings?.[0]?.start ?? 720) - 690);
      const ranked = secs.slice().sort((a, b) => score(a) - score(b));
      const best = ranked.find((s) => !picked.some((p) => overlaps(p, s))) || ranked[0];
      picked.push(best);
      result[code] = best.crn;
    }
    return result;
  }

  const api = { overlaps, conflicts, autoArrange };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OneStopSchedule = api;
})(typeof window !== 'undefined' ? window : globalThis);
