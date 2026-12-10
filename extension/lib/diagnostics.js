// Diagnostic report a tester can copy and send when the planner misreads their records. It describes how each saved
// page was read (requirement ids, statuses, how many options were found, which parts weren't understood) without
// the student's name, ID, grades, GPA or the courses they've taken.
// Works in the browser (window.OneStopDiagnostics) and in Node tests (module.exports).
(function (root) {
  const COURSE = /\b[A-Z]{2,4}\s?\d{3}[A-Z]?\b/;

  // A part that needs something but offers nothing to choose from, while its text mentions courses: likely misread.
  function suspicious(r, s) {
    const text = [s.title, ...(r.lines || [])].join(' ');
    return s.status === 'notMet' && !s.selectFrom.length && !s.needs && COURSE.test(text);
  }

  function auditReport(a) {
    const reqs = (a.requirements || []).map((r) => ({
      id: r.id || null,
      title: (r.title || '').slice(0, 60),
      category: r.category || null,
      status: r.status,
      heading: !!r.heading || undefined,
      needs: r.needs ? Object.fromEntries(Object.entries(r.needs).filter(([k, v]) => v != null && k !== 'gpa')) : null,
      parts: (r.subrequirements || []).map((s) => {
        const p = { status: s.status, options: s.selectFrom.length, applied: s.courses.length };
        if (s.needs) p.needs = Object.fromEntries(Object.entries(s.needs).filter(([k, v]) => v != null && k !== 'gpa'));
        if (s.notFrom.length) p.notFrom = s.notFrom.length;
        if (suspicious(r, s)) p.check = 'needs courses but no options were read';
        return p;
      }),
    }));
    return {
      program: a.header?.programTitle || null,
      programCode: a.header?.programCode || null,
      catalogYear: a.header?.catalogYear || null,
      parserVersion: a.parserVersion ?? null,
      auditType: a.auditType || null,
      capturedAt: a.capturedAt || null,
      counts: {
        requirements: reqs.length,
        byStatus: reqs.reduce((t, r) => ({ ...t, [r.status]: (t[r.status] || 0) + 1 }), {}),
        transcriptRows: (a.transcript || []).length,
        currentRows: (a.current || []).length,
        unparsedStatuses: reqs.filter((r) => !['complete', 'inProgress', 'notMet', 'info'].includes(r.status)).length,
        suspiciousParts: reqs.reduce((t, r) => t + r.parts.filter((p) => p.check).length, 0),
      },
      summary: a.summary ? { pctComplete: round(a.summary.pctComplete), pctInProgress: round(a.summary.pctInProgress), total: a.summary.total } : null,
      requirements: reqs,
    };
  }
  const round = (x) => (x == null ? null : Math.round(x * 1000) / 1000);

  /**
   * @param d { version, userAgent, audits: {key: audit}, banner, overrides, timeTickets, plan, offerings, errors: [string] }
   */
  function build(d) {
    const b = d.banner;
    return {
      kind: 'onestop-diagnostic',
      createdAt: new Date().toISOString(),
      extensionVersion: d.version || null,
      browser: (d.userAgent || '').match(/(Chrome|Edg)\/[\d.]+/)?.[0] || null,
      audits: Object.values(d.audits || {}).map(auditReport),
      banner: b ? {
        term: b.term || null, capturedAt: b.capturedAt || null, canRegister: b.canRegister, holdsBlock: b.holdsBlock,
        statusKinds: (b.statuses || []).map((s) => s.kind), hasEarnedHours: !!b.earnedHours, classStanding: b.classStanding || null,
        curriculumFields: Object.keys(b.curriculum || {}), timeTicketLine: !!b.timeTicket,
      } : null,
      overrideRequests: Object.values(d.overrides || {}).map((o) => ({ term: o.term, rows: o.rows.length, statuses: o.rows.map((r) => r.status) })),
      timeTickets: Object.values(d.timeTickets || {}).map((t) => ({ term: t.term || t.termLabel, none: !!t.none, hasStart: !!t.start, hasEnd: !!t.end })),
      plan: Object.fromEntries(Object.entries(d.plan?.terms || {}).map(([t, list]) => [t, { courses: list.length, withSection: list.filter((c) => c.crn).length }])),
      offerings: d.offerings ? { term: d.offerings.term, version: d.offerings.version ?? null, courses: Object.keys(d.offerings.courses || {}).length, totalSections: d.offerings.totalSections, error: d.offeringsError || null } : null,
      // Manual coverage: how many entries of each kind, never the notes, courses or names typed into them.
      manualCoverage: Object.values(d.manual || {}).flatMap((x) => Object.values(x)).reduce((t, e) => ({ ...t, [e.kind]: (t[e.kind] || 0) + 1 }), {}),
      errors: (d.errors || []).slice(-15),
    };
  }

  const api = { build, auditReport };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OneStopDiagnostics = api;
})(typeof window !== 'undefined' ? window : globalThis);
