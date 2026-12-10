// Overlays the student's plan on a parsed audit: which unfinished requirement parts planned courses would fill.
// Returns a copy; uAchieve's own statuses are kept, and planned coverage is added alongside them:
//   part.planned = { courses: [{ code, term, credits }], units, covers }
//   requirement.planned = { covers, share }       requirement.progress.plan = fraction of the section
//   summary.pctPlanned = fraction of all requirement work covered by the plan
// Requirements uAchieve lists no courses for (e.g. Signature Inquiries) can be filled by course tag:
//   opts.tagged = { 'SIG INQ': ['SI01', 'SI02', ...] }   opts.tagsFor(code) -> the course's Banner attribute codes
//   requirement.taggedPlan = { courses, hours, needHours, depts, needDepts, covers }
(function (root) {
  const CATEGORY_ORDER = (c) => (/Major/i.test(c) ? 0 : /Divisional|Dept/i.test(c) ? 1 : /Minor/i.test(c) ? 2 : /Miami Plan/i.test(c) ? 4 : 3);
  // GPA and total-hours requirements list every course; they aren't "filled" by specific courses.
  const isCourseList = (r) => !/GPA|Average|Hours Outside|Total Hours|not used/i.test(`${r.title} ${r.category}`) && !/^UHOURS/.test(r.id || '');
  const num = (code) => parseInt(code.split(' ')[1], 10);

  function matches(item, code, notFrom) {
    if (notFrom.includes(code)) return false;
    if (item.code) return item.code === code;
    if (item.any) return item.any.includes(code);
    if (item.subject) return code.split(' ')[0] === item.subject;
    if (item.range) return code.split(' ')[0] === item.range.subject && num(code) >= item.range.from && num(code) <= item.range.to;
    return false;
  }

  // What an unfinished part still needs: its "Needs" line. In a pick-N requirement (below), parts usually have none:
  // then what uAchieve's markup says the part requires, minus what's already counted there, or else one course.
  function needOf(s, pick) {
    const n = s.needs || {};
    if (n.courses) return { kind: 'courses', units: n.courses };
    if (n.hours) return { kind: 'hours', units: n.hours };
    if (!pick || s.status !== 'notMet') return null;
    const counted = (s.courses || []).filter((c) => !c.excluded);
    const rq = s.required || {};
    if (rq.courses > counted.length) return { kind: 'courses', units: rq.courses - counted.length };
    const have = counted.reduce((t, c) => t + (c.credits || 0), 0);
    if (rq.hours > have) return { kind: 'hours', units: rq.hours - have };
    return { kind: 'courses', units: 1 };
  }
  // "Choose 6 hours from 2 of these six areas": uAchieve gives the requirement the count ("Needs: 1 Sub-group",
  // sometimes hours too) and each area no "Needs" line. Audits saved before 0.9.5 lack `required`; one course per
  // area is assumed for them.
  const isPickN = (r) => !!r.needs?.subgroups && r.subrequirements.some((s) => s.status === 'notMet' && s.selectFrom.length && !s.needs);

  const NUMBER = { one: 1, two: 2, three: 3, four: 4, five: 5 };
  const dept = (code) => code.split(' ')[0];

  // A tag-based requirement: planned courses carrying one of its tags, counted against the hours still needed and,
  // when the text asks for "different departments", the departments still needed. Courses may also count elsewhere
  // (Miami Plan courses can double-count), so they aren't taken away from other requirements.
  function taggedPlan(r, codes, free, tagsFor) {
    const n = r.needs || {};
    const needHours = n.hours || (n.courses ? n.courses * 3 : 0);
    const text = (r.lines || []).join(' ');
    const deptRule = /different departments/i.test(text);
    const applied = [...(r.courses || []), ...r.subrequirements.flatMap((x) => x.courses || [])].filter((c) => !c.excluded);
    const used = new Set(applied.map((c) => dept(c.code)));
    const total = NUMBER[(text.match(/(one|two|three|four|five|\d) different departments/i) || [])[1]?.toLowerCase()] || Number((text.match(/(\d) different departments/i) || [])[1]) || 0;
    const needDepts = deptRule ? (n.subgroups ?? Math.max(0, total - used.size)) : 0;
    if (!needHours && !needDepts) return null;
    const matching = free.filter((p) => (tagsFor(p.code) || []).some((t) => codes.includes(t)));
    // New departments first, so the department rule is met with as few courses as possible.
    const ordered = [...matching].sort((x, y) => used.has(dept(x.code)) - used.has(dept(y.code)));
    const picks = [], newDepts = new Set();
    let hours = 0;
    for (const p of ordered) {
      const isNew = !used.has(dept(p.code)) && !newDepts.has(dept(p.code));
      if (hours >= needHours && (newDepts.size >= needDepts || !isNew)) continue;
      picks.push(p);
      hours += p.credits;
      if (isNew) newDepts.add(dept(p.code));
    }
    if (!picks.length) return null;
    const hourShare = needHours ? Math.min(1, hours / needHours) : 1;
    const deptShare = needDepts ? Math.min(1, newDepts.size / needDepts) : 1;
    return { courses: picks, hours: Math.min(hours, needHours), needHours, depts: newDepts.size, needDepts, covers: hourShare >= 1 && deptShare >= 1, share: Math.min(hourShare, deptShare) };
  }

  // plan: { terms: { '202810': [{ code }] } }   creditsFor(code) -> number
  function apply(audit, plan, creditsFor = () => 3, opts = {}) {
    const a = JSON.parse(JSON.stringify(audit));
    const planned = Object.entries(plan?.terms || {}).flatMap(([term, list]) => list.map((c) => ({ code: c.code, term, credits: Number(creditsFor(c.code)) || 3 })));
    const done = new Set([...a.transcript, ...(a.current || [])].filter((c) => !c.excluded).map((c) => c.code));
    const free = planned.filter((p) => !done.has(p.code));
    const doneCourse = new Map([...a.transcript, ...(a.current || [])].filter((c) => !c.excluded).map((c) => [c.code, c]));
    a.alreadyDone = planned.filter((p) => done.has(p.code)).map((p) => ({ ...p, grade: doneCourse.get(p.code)?.grade, inProgress: !!doneCourse.get(p.code)?.inProgress }));
    // uAchieve counts one course in different kinds of requirement (STA 261 in both CAS-E and the Psychology major;
    // most courses in a major and the Miami Plan), but only once within a kind. Planned courses follow suit: one use
    // per category, so an Anthropology major's ATH courses also fill CAS-C's Anthropology area.
    const usedIn = new Map(); // code -> categories it already fills
    const placed = new Set(); // codes that fill something
    const order = a.requirements.map((r, i) => ({ r, i })).sort((x, y) => CATEGORY_ORDER(x.r.category) - CATEGORY_ORDER(y.r.category) || x.i - y.i);

    for (const { r } of order) {
      if (!['notMet', 'inProgress'].includes(r.status) || !isCourseList(r)) continue;
      const cat = r.category || 'None';
      const used = {
        has: (code) => !!usedIn.get(code)?.has(cat),
        add: (code) => { if (!usedIn.has(code)) usedIn.set(code, new Set()); usedIn.get(code).add(cat); placed.add(code); },
      };
      let needUnits = 0, coveredUnits = 0, allCovered = true, anyOpen = false;
      const pick = isPickN(r) ? r.needs.subgroups : 0;
      const shares = [];
      let partsCovered = 0, hours = 0;
      const reqUsed = new Set(); // planned courses this requirement's parts have used
      for (const s of r.subrequirements) {
        if (s.status === 'complete' || !s.selectFrom.length) continue;
        if (pick && partsCovered >= pick) break; // enough areas covered: leave the rest of the plan free
        const need = needOf(s, pick);
        if (!need) continue;
        anyOpen = true;
        const picks = [];
        let units = 0;
        // A check-only part (uAchieve's maxHours 0, e.g. "3 College writing courses" listing major courses) adds no
        // hours: it may count courses this requirement's other parts use, and doesn't take them from anything else.
        const sharing = s.required?.maxHours === 0;
        const canUse = (code) => !picks.some((x) => x.code === code) && (!used.has(code) || (sharing && reqUsed.has(code)));
        const take = (p) => { picks.push(p); if (sharing) placed.add(p.code); else { used.add(p.code); reqUsed.add(p.code); } };
        for (const item of s.selectFrom) {
          if (units >= need.units) break;
          if (item.all) {
            // A paired set (e.g. CHM 142 & 145) counts once, only when every member is planned or done.
            const members = item.all.map((code) => free.find((p) => p.code === code && canUse(p.code)) || (done.has(code) ? { code, done: true } : null));
            if (members.every(Boolean) && members.some((m) => !m.done)) {
              members.filter((m) => !m.done).forEach(take);
              units += need.kind === 'courses' ? 1 : members.reduce((t, m) => t + (m.credits || 0), 0);
            }
            continue;
          }
          for (const p of free) {
            if (units >= need.units) break;
            if (!canUse(p.code) || !matches(item, p.code, s.notFrom)) continue;
            take(p);
            units += need.kind === 'courses' ? 1 : p.credits;
            if (item.code || item.any) break; // one course per listed item
          }
        }
        const covers = units >= need.units;
        s.planned = picks.length ? { courses: picks, units: Math.min(units, need.units), covers } : null;
        needUnits += need.kind === 'courses' ? need.units * 3 : need.units;
        coveredUnits += Math.min(units, need.units) * (need.kind === 'courses' ? 3 : 1);
        if (!sharing) hours += picks.reduce((t, p) => t + (p.credits || 0), 0);
        if (!covers) allCovered = false;
        if (covers) partsCovered++;
        shares.push(Math.min(1, units / need.units));
      }
      if (!anyOpen) continue;
      let share = needUnits ? coveredUnits / needUnits : 0, covered = allCovered;
      if (pick) {
        // Hours asked of the whole requirement (e.g. 9 for Humanities) beyond the areas' first courses: more courses
        // from any of its lists, including "if two areas are done, up to 3 hours from these".
        const needHours = r.needs.hours || 0;
        for (const s of r.subrequirements) {
          if (hours >= needHours) break;
          if (s.status === 'complete' || !s.selectFrom.length) continue;
          for (const p of free) {
            if (hours >= needHours) break;
            if (used.has(p.code) || !s.selectFrom.some((item) => !item.all && matches(item, p.code, s.notFrom))) continue;
            used.add(p.code);
            hours += p.credits;
            s.planned = s.planned ? { ...s.planned, courses: [...s.planned.courses, p] } : { courses: [p], units: 0, covers: false };
          }
        }
        // The best N areas count, so the areas nobody takes don't hold the requirement back.
        const areaShare = shares.sort((x, y) => y - x).slice(0, pick).reduce((t, x) => t + x, 0) / pick;
        share = needHours ? Math.min(areaShare, hours / needHours) : areaShare;
        covered = partsCovered >= pick && hours >= needHours;
      }
      r.planned = share > 0 ? { covers: covered, share } : null;
      if (r.progress) r.progress = { ...r.progress, plan: Math.max(0, 1 - r.progress.done - r.progress.ip) * share };
    }

    // Tag-based requirements (no course list from uAchieve).
    const tagUsed = new Set();
    for (const r of a.requirements) {
      const codes = opts.tagged?.[r.id];
      if (!codes?.length || !['notMet', 'inProgress'].includes(r.status) || r.planned?.covers || !opts.tagsFor) continue;
      const tp = taggedPlan(r, codes, free, opts.tagsFor);
      if (!tp) continue;
      r.taggedPlan = tp;
      tp.courses.forEach((p) => tagUsed.add(p.code));
      r.planned = { covers: tp.covers, share: tp.share };
      if (r.progress) r.progress = { ...r.progress, plan: Math.max(0, 1 - r.progress.done - r.progress.ip) * tp.share };
    }

    const counted = a.requirements.filter((r) => r.progress);
    const W = counted.reduce((t, r) => t + (r.progress.weight || 1), 0) || 1;
    if (a.summary) {
      a.summary.pctPlanned = counted.reduce((t, r) => t + (r.progress.plan || 0) * (r.progress.weight || 1), 0) / W;
      a.summary.coveredByPlan = counted.filter((r) => r.planned?.covers).length;
    }
    // Planned courses that fill nothing: say whether another planned course already took that slot.
    const slotOf = (code) => a.requirements.flatMap((r) => r.subrequirements).flatMap((s) => s.selectFrom).find((i) => i.any?.includes(code));
    a.unplacedPlanned = free.filter((p) => !placed.has(p.code) && !tagUsed.has(p.code)).map((p) => {
      const slot = slotOf(p.code);
      const taker = slot && slot.any.find((c) => c !== p.code && placed.has(c));
      return { ...p, sharesSlotWith: taker || null };
    });
    return a;
  }

  const api = { apply, matches };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OneStopPlanOverlay = api;
})(typeof window !== 'undefined' ? window : globalThis);
