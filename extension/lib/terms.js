// Miami term codes: academic year + season. 202710 = Fall 2026, 202715 = Winter 2027, 202720 = Spring 2027, 202730 = Summer 2027.
(function (root) {
  const SEASON = { 10: 'Fall', 15: 'Winter', 20: 'Spring', 30: 'Summer' };

  function label(code) {
    const y = Number(String(code).slice(0, 4)), s = Number(String(code).slice(4));
    return `${SEASON[s] || 'Term'} ${s === 10 ? y - 1 : y}`;
  }
  const short = (code) => { const [season, year] = label(code).split(' '); return `${season.slice(0, 2)} '${year.slice(2)}`; };

  // uAchieve transcript terms ("25FL", "26WN", "26SP", "26SU") -> term codes.
  function fromAudit(t) {
    const m = String(t).match(/^(\d{2})(FL|WN|SP|SU)$/);
    if (!m) return null;
    const yy = Number(m[1]);
    return m[2] === 'FL' ? `20${yy + 1}10` : `20${yy}${{ WN: 15, SP: 20, SU: 30 }[m[2]]}`;
  }

  // Fall/Spring terms after (and including) a start term.
  function nextSemesters(start, count) {
    const out = [];
    let y = Number(String(start).slice(0, 4)), s = Number(String(start).slice(4));
    if (s === 15) s = 20;
    if (s === 30) { y += 1; s = 10; }
    while (out.length < count) {
      out.push(`${y}${s}`);
      if (s === 10) s = 20; else { y += 1; s = 10; }
    }
    return out;
  }

  // Planner terms from a start term on, in order: Fall → Spring → Summer → Fall. Winter is never planned. Summers
  // are included only when withSummer(code) says so, and don't count toward `count` (a count of semesters).
  function upcoming(start, count, withSummer = () => false) {
    const out = [];
    let y = Number(String(start).slice(0, 4)), s = Number(String(start).slice(4));
    if (s === 15) s = 20;
    for (let n = 0, guard = 0; n < count && guard < 100; guard++) {
      const code = `${y}${s}`;
      if (s !== 30) { out.push(code); n++; } else if (withSummer(code)) out.push(code);
      if (s === 10) s = 20; else if (s === 20) s = 30; else { y += 1; s = 10; }
    }
    return out;
  }

  // Fall 2027 and later register in Workday, so Banner's last registration is Summer 2027.
  const WORKDAY_FROM = '202810';
  const isSummer = (code) => String(code).endsWith('30');
  // The next fall after a term: Summer 2027 (202730) -> Fall 2027 (202810). Codes are by academic year, so it's
  // always the next year's 10.
  const fallAfter = (code) => `${Number(String(code).slice(0, 4)) + 1}10`;

  // Roughly when a semester's classes begin, a few days late on purpose: Fall (YYYY10) early September of YYYY-1,
  // Spring (YYYY20) early February of YYYY.
  function started(code, now = new Date()) {
    const y = Number(String(code).slice(0, 4));
    const start = String(code).endsWith('10') ? new Date(y - 1, 8, 1) : new Date(y, 1, 1);
    return now >= start;
  }

  // Registration term from a term list ([{ code, viewOnly }], any order): the newest open Fall or Spring. Summer takes
  // over only when the fall after it registers in Workday (Summer 2027 is the last Banner registration) and that Fall or
  // Spring has already begun: Banner posts Summer 2027 in November, while Spring 2027 registration is still going on,
  // and Course List never marks a term view-only. Until then the summer is an extra live term (liveSummer).
  function registrationTerm(list, now = new Date()) {
    const open = (list || []).filter((t) => !t.viewOnly && /(10|20|30)$/.test(t.code)).map((t) => String(t.code)).sort();
    const fs = open.filter((c) => !isSummer(c)).pop() || null;
    const su = open.filter(isSummer).pop() || null;
    if (su && fs && su > fs && fallAfter(su) >= WORKDAY_FROM && started(fs, now)) return su;
    return fs || su || (list && list[0] ? String(list[0].code) : null);
  }

  // A summer open in Banner that sits next to the registration term: the summer before a fall registration (March),
  // or one after the registration term, or the registration term itself. Null when none is open.
  function liveSummer(list, reg) {
    if (!reg) return null;
    const y = Number(String(reg).slice(0, 4));
    const before = String(reg).endsWith('10') ? `${y - 1}30` : null;
    const open = (list || []).filter((t) => !t.viewOnly && isSummer(t.code)).map((t) => String(t.code)).sort();
    return open.filter((c) => c === before || c >= String(reg)).pop() || null;
  }

  // Newest term on the schedule with the same season, used to project future terms.
  function sourceFor(code, available) {
    const s = String(code).slice(4);
    return available.filter((t) => t.slice(4) === s && t <= code).sort().pop() || null;
  }

  // Banner / Course List term names ("Spring Semester 2026-27", "Fall Semester 2026-27") -> term codes.
  function fromLabel(text) {
    const m = String(text || '').match(/(Fall|Winter|Spring|Summer)\D*(\d{4})(?:-(\d{2}))?/i);
    if (!m) return null;
    const season = { fall: 10, winter: 15, spring: 20, summer: 30 }[m[1].toLowerCase()];
    const year = m[3] || season === 10 ? Number(m[2]) + 1 : Number(m[2]);
    return `${year}${season}`;
  }

  const api = { label, short, fromAudit, fromLabel, nextSemesters, upcoming, sourceFor, registrationTerm, liveSummer, isSummer, fallAfter, WORKDAY_FROM };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OneStopTerms = api;
})(typeof window !== 'undefined' ? window : globalThis);
