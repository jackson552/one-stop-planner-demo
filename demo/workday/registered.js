// Workday edition demo: classes the student is registered for count as In progress, the way the official audit
// shows them once registration goes through. Registered sections are placed into the audit's requirements with the
// same rules the planner uses for planned courses (lib/plan-overlay.js), then turned into in-progress courses
// ("RG", term "27SP"), so every view (degree progress, requirements, planner, dashboard) sees them like this
// semester's classes. Waitlisted sections stay planned.
(function (root) {
  const T = root.OneStopTerms;

  // '202720' -> '27SP', '202810' -> '27FL' (uAchieve names a fall term by the year it starts).
  function toAudit(term) {
    const y = Number(String(term).slice(2, 4)), s = String(term).slice(4);
    return s === '10' ? `${String(y - 1).padStart(2, '0')}FL` : `${String(y).padStart(2, '0')}${{ 15: 'WN', 20: 'SP', 30: 'SU' }[s] || 'SP'}`;
  }

  // Requirements that only check GPA or total hours list every course; the registered course is added to the
  // total-hours count instead.
  const isCourseList = (r) => !/GPA|Average|Hours Outside|Total Hours|not used/i.test(`${r.title} ${r.category}`) && !/^UHOURS/.test(r.id || '');

  // regs: [{ code, crn, section, credits, status }] for `term`. Returns a new audit, or the same one if nothing applies.
  function apply(audit, regs, term, { creditsFor = () => 3, titleFor = () => null, tagOpts = {} } = {}) {
    const done = new Set([...audit.transcript, ...(audit.current || [])].filter((c) => !c.excluded).map((c) => c.code));
    const list = (regs || []).filter((r) => r.status === 'registered' && !done.has(r.code));
    if (!list.length) return audit;
    const credit = (code) => Number(list.find((r) => r.code === code)?.credits) || Number(creditsFor(code)) || 3;
    const at = toAudit(term);
    const entry = (code) => ({ term: at, code, credits: credit(code), grade: 'RG', condition: 'IP', inProgress: true, excluded: false, matchedAs: null, title: titleFor(code) || null, registered: term });

    // Where the registered courses go: the planner's placement, with only these courses in the plan.
    const x = root.OneStopPlanOverlay.apply(audit, { terms: { [term]: list.map((r) => ({ code: r.code })) } }, credit, tagOpts);
    const b = JSON.parse(JSON.stringify(audit));
    const placed = new Set();

    b.requirements.forEach((r, i) => {
      const xr = x.requirements[i];
      if (!isCourseList(r)) return;
      let covered = 0, hours = 0;
      r.subrequirements.forEach((s, j) => {
        const p = xr.subrequirements[j]?.planned;
        if (!p?.courses.length) return;
        const add = p.courses.reduce((t, c) => t + credit(c.code), 0);
        p.courses.forEach((c) => placed.add(c.code));
        s.courses = [...s.courses, ...p.courses.map((c) => entry(c.code))];
        const e = s.earned || { hours: null, courses: null, sets: null, gpa: null };
        s.earned = { ...e, courses: (e.courses || 0) + p.courses.length, hours: (e.hours || 0) + add };
        if (s.needs) {
          const n = { ...s.needs };
          if (n.courses) n.courses = Math.max(0, n.courses - p.units);
          else if (n.hours) n.hours = Math.max(0, n.hours - p.units);
          s.needs = n.courses || n.hours || n.sets ? n : null;
        }
        if (p.covers && s.status === 'notMet') { s.status = 'inProgress'; s.needs = null; covered++; }
        if (s.required?.maxHours !== 0) hours += add;
      });
      // Tag-based requirements (Signature Inquiries): the course counts toward the hours and departments.
      if (xr.taggedPlan) {
        const tp = xr.taggedPlan;
        const host = r.subrequirements[0];
        tp.courses.forEach((c) => placed.add(c.code));
        if (host) host.courses = [...host.courses, ...tp.courses.map((c) => entry(c.code))];
        else r.courses = [...r.courses, ...tp.courses.map((c) => entry(c.code))];
        hours += tp.hours;
        covered += tp.depts;
      }
      if (!covered && !hours) return;
      let cleared = false;
      if (r.needs) {
        const n = { ...r.needs };
        if (n.subgroups) n.subgroups = Math.max(0, n.subgroups - covered);
        if (n.hours) n.hours = Math.max(0, n.hours - hours);
        r.needs = n.courses || n.hours || n.subgroups ? n : null;
        cleared = !r.needs;
      }
      const e = r.earned || { hours: null, courses: null, subgroups: null, gpa: null };
      r.earned = { ...e, hours: (e.hours || 0) + hours };
      if (r.status === 'notMet' && (xr.planned?.covers || cleared)) r.status = 'inProgress';
    });

    // Every registered course counts toward total hours; one that fills nothing lands with the unused courses.
    const all = list.map((r) => entry(r.code));
    const total = all.reduce((t, c) => t + c.credits, 0);
    const uh = b.requirements.find((r) => /^UHOURS/.test(r.id || ''));
    if (uh?.earned) uh.earned = { ...uh.earned, hours: (uh.earned.hours || 0) + total };
    const unused = b.requirements.find((r) => /not used/i.test(r.title || ''));
    const extra = all.filter((c) => !placed.has(c.code));
    if (unused?.subrequirements[0] && extra.length) unused.subrequirements[0].courses = [...unused.subrequirements[0].courses, ...extra];

    b.current = [...(b.current || []), ...all];
    b.transcript = [...b.transcript, ...all];
    const ip = b.current.filter((c) => !c.excluded).reduce((t, c) => t + (c.credits || 0), 0);
    b.summary = root.OneStopAuditParser.summarize(b.requirements, ip);
    b.registeredTerm = term;
    return b;
  }

  // Courses of a term's registration (registered sections only) for the plan overlay to leave out: they're counted
  // already.
  const registeredCodes = (regs) => new Set((regs || []).filter((r) => r.status === 'registered').map((r) => r.code));

  root.WdRegistered = { apply, toAudit, registeredCodes };
})(typeof window !== 'undefined' ? window : globalThis);
