// Parses a uAchieve Self-Service 4.5 audit report (selfservice/audit/read.html) into a plain object.
// Works in the browser (window.OneStopAuditParser) and in Node tests (module.exports) given any DOM Document.
// Relies on uAchieve's own class names: .requirement / .subrequirement / .takenCourse / .selectcourses / Status_*.
(function (root) {
  // 2: course codes trimmed (saved v1 audits are upgraded by lib/migrate.js).
  const PARSER_VERSION = 2;
  const STATUS = { OK: 'complete', IP: 'inProgress', NO: 'notMet', NONE: 'info' };

  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const num = (s) => { const n = parseFloat(clean(s)); return Number.isFinite(n) ? n : null; };
  // "CIV105" -> "CIV 105"; "BUS495H" -> "BUS 495H"
  const splitCode = (s) => { const m = clean(s).match(/^([A-Z]{2,4})\s?(\d{3}[A-Z]?)$/); return m ? `${m[1]} ${m[2]}` : clean(s); };

  function statusOf(el) {
    const m = (el?.className || '').match(/Status_(NONE|OK|IP|NO)(?![A-Z])/);
    return m ? STATUS[m[1]] : 'info';
  }

  // Lines of text inside an element, splitting on <br>.
  function lines(el) {
    if (!el) return [];
    const parts = [];
    let cur = '';
    const walk = (node) => {
      for (const n of node.childNodes) {
        if (n.nodeType === 3) cur += n.textContent;
        else if (n.nodeName === 'BR') { parts.push(cur); cur = ''; }
        else if (n.nodeType === 1 && !n.classList.contains('sr-only')) walk(n);
      }
    };
    walk(el);
    parts.push(cur);
    return parts.map(clean).filter(Boolean);
  }

  // Needs/Earned totals rows: hours, course count, sub-group count, GPA.
  function totals(row) {
    if (!row) return null;
    const pick = (sel) => num(row.querySelector(sel)?.textContent);
    const t = { hours: pick('.hours'), courses: pick('.count'), subgroups: pick('.subreqs'), gpa: pick('.gpa') };
    return Object.values(t).some((v) => v !== null) ? t : null;
  }
  function subTotals(table) {
    if (!table) return null;
    const pick = (sel) => num(table.querySelector(sel)?.textContent);
    const t = { hours: pick('.hours'), courses: pick('.count'), sets: null, gpa: pick('.gpa') };
    const label = clean(table.textContent);
    const sets = label.match(/(\d+)\s*Sets?\b/);
    if (sets) t.sets = Number(sets[1]);
    return Object.values(t).some((v) => v !== null) ? t : null;
  }

  function takenCourse(tr) {
    const cell = (c) => clean(tr.querySelector('.' + c)?.textContent);
    const desc = [...tr.querySelectorAll('.descLine')].map((d) => clean(d.textContent)).filter(Boolean);
    const matched = desc.find((d) => /MATCHED AS:/i.test(d));
    const cond = cell('ccode');
    const grade = cell('grade');
    return {
      term: cell('term'),
      code: splitCode(cell('course')),
      credits: num(cell('credit')),
      grade,
      condition: cond || null,
      inProgress: tr.classList.contains('ip') || /^(RG|RX)$/.test(grade),
      // >Q: grade and credit removed from calculation (e.g. a repeated course); >D: duplicate.
      excluded: /^>[QD]/.test(cond),
      matchedAs: matched ? splitCode(matched.replace(/.*MATCHED AS:\s*/i, '')) : null,
      title: desc.filter((d) => d !== matched).join(' ') || null,
    };
  }

  // A "Select From" list. Returns items:
  //   { code } | { any: [codes] } | { all: [codes] } | { subject } (any course) | { range: { subject, from, to } }
  // plus optional `note` (e.g. "26FL-27FL" term window).
  function courseList(td) {
    const items = [];
    let pending = null;
    const walk = (node) => {
      for (const n of node.childNodes) {
        if (n.nodeType === 3) {
          const t = n.textContent;
          const note = t.match(/\(([^)]+)\)/);
          if (note && items.length) items[items.length - 1].note = clean(note[1]);
          if (/\bOR\b/.test(t)) pending = 'or';
          else if (/&/.test(t)) pending = 'and';
          else if (/\bto\b/.test(t)) pending = 'to';
        } else if (n.nodeType === 1 && n.classList.contains('course')) {
          // uAchieve sometimes pads these ("111 "), which would break every match on the code.
          const subject = (n.getAttribute('department') || '').trim();
          const number = (n.getAttribute('number') || '').trim();
          const item = /^\*+$/.test(number) || !number ? { subject } : { code: `${subject} ${number}` };
          const inner = n.textContent.match(/\(([^)]+)\)/); // e.g. "BUS495H(26FL-27FL)" — offered only in that window
          if (inner) item.note = clean(inner[1]);
          const last = items[items.length - 1];
          const codesOf = (x) => (x.any || x.all || (x.code ? [x.code] : []));
          if (pending === 'or' && last && item.code) items[items.length - 1] = { any: [...codesOf(last), item.code] };
          else if (pending === 'and' && last && item.code) items[items.length - 1] = { all: [...codesOf(last), item.code] };
          else if (pending === 'to' && last?.code && item.code) {
            items[items.length - 1] = { range: { subject: last.code.split(' ')[0], from: parseInt(last.code.split(' ')[1], 10), to: parseInt(number, 10) } };
          } else items.push(item);
          pending = null;
        } else if (n.nodeType === 1) walk(n);
      }
    };
    if (td) walk(td);
    return items;
  }

  function subrequirement(el) {
    const body = el.querySelector('.subreqBody');
    const select = el.querySelector('.selectcourses .fromcourselist');
    const not = el.querySelector('.notcourses .fromcourselist');
    return {
      number: clean(el.querySelector('.subreqNumber')?.textContent).replace(/\)$/, '') || null,
      status: statusOf(el.querySelector('.subreqPretext .status')),
      title: lines(body?.querySelector('.subreqTitle')).join(' ') || null,
      earned: subTotals(body?.querySelector('.subreqEarned')),
      needs: subTotals(body?.querySelector('.subreqNeeds')),
      // What the part asks for in all (not what's left), from uAchieve's markup. Some parts show no "Needs" line,
      // e.g. each area of "6 hours from 2 of these six areas", where the count is on the requirement.
      // maxHours 0: a check-only part ("at least one lab course", "3 writing courses") that adds no hours, so its
      // courses also count in another part of the requirement. null when the page doesn't say.
      required: { courses: num(el.getAttribute('rqdSubreq')) || 0, hours: num(el.getAttribute('rqdHours')) || 0, maxHours: num(el.getAttribute('maxHours')) },
      courses: [...el.querySelectorAll('.takenCourse')].map(takenCourse),
      selectFrom: courseList(select),
      notFrom: courseList(not).flatMap((i) => i.any || i.all || (i.code ? [i.code] : [])),
    };
  }

  function requirement(el) {
    const cls = el.className;
    const subs = [...el.querySelectorAll('.subrequirement')];
    // Courses directly under the requirement (not inside a sub-requirement).
    const direct = [...el.querySelectorAll('.takenCourse')].filter((tr) => !subs.some((s) => s.contains(tr)));
    const titleLines = lines(el.querySelector('.reqTitle'));
    // uAchieve wraps long titles mid-phrase ("Business Residency Requirement -" / "50% of all ...").
    while (titleLines.length > 1 && /[-:]$/.test(titleLines[0]) && !/:$/.test(titleLines[0].replace(/-$/, ''))) {
      titleLines.splice(0, 2, titleLines[0].replace(/\s*-$/, ' —') + ' ' + titleLines[1]);
    }
    const heading = titleLines.some((l) => /^\*{3}.*\*{3}$/.test(l));
    return {
      id: el.getAttribute('rname') || (cls.match(/rname_(\S+)/) || [])[1] || null,
      category: ((cls.match(/category_(\S+)/) || [])[1] || 'None').replace(/_/g, ' '),
      status: statusOf(el),
      title: (titleLines[0] || clean(el.querySelector('h3.sr-only')?.textContent).replace(/^Requirement:\s*/, '') || '').replace(/^\*+\s*|\s*\*+$/g, '') || null,
      heading, // section divider such as "*** Miami Plan - Liberal Education Requirements ***"
      lines: titleLines.slice(1),
      hasOr: /\bOR\b/.test(clean(el.querySelector('.reqHeader')?.textContent)),
      earned: totals(el.querySelector('tr.reqEarned')),
      needs: totals(el.querySelector('tr.reqNeeds')),
      courses: direct.map(takenCourse),
      subrequirements: subs.map(subrequirement),
    };
  }

  function header(doc) {
    const out = {};
    const titleBox = doc.querySelector('.auditTitle');
    if (titleBox) {
      const l = lines(titleBox).filter((x) => !/Request Audit/.test(x));
      out.programTitle = l[l.length - 1] || null; // first line is the student's name, which we don't keep
    }
    const map = { 'Prepared On': 'preparedOn', 'Program Code': 'programCode', 'Catalog Year': 'catalogYear', 'Graduation Date': 'graduationDate' };
    doc.querySelectorAll('.auditHeaderTable th').forEach((th) => {
      const key = map[clean(th.textContent)];
      if (key) out[key] = clean(th.nextElementSibling?.textContent) || null;
    });
    return out;
  }

  function parse(doc) {
    const reqEls = [...doc.querySelectorAll('.requirement')];
    if (!reqEls.length) return null;
    const all = reqEls.map(requirement);
    const transcript = all.filter((r) => r.category === 'Transcript').flatMap((r) => [...r.courses, ...r.subrequirements.flatMap((s) => s.courses)]);
    // Pseudo-requirements: the legend, the transcript and the "changes to registrations" block.
    const isPseudo = (r) => r.category === 'Transcript' || ['LEGEND', 'IP'].includes(r.id) || /\*\*\*\* (LEGEND|Explanatory)/i.test(r.title || '');
    const requirements = all.filter((r) => !isPseudo(r));
    // Current registrations (RG/RX), wherever they appear; uAchieve lists them in the "changes to registrations" block.
    const current = new Map();
    for (const r of all) for (const c of [...r.courses, ...r.subrequirements.flatMap((s) => s.courses)]) if (c.inProgress) current.set(c.code, c);
    const text = clean(doc.body.textContent);
    return {
      kind: 'uachieve-audit',
      parserVersion: PARSER_VERSION,
      header: header(doc),
      allMet: /AT LEAST ONE REQUIREMENT HAS NOT BEEN SATISFIED/.test(text) ? false : /ALL REQUIREMENTS (HAVE BEEN )?(SATISFIED|COMPLETED)/i.test(text) ? true : null,
      requirements,
      transcript,
      current: [...current.values()],
      summary: summarize(requirements, [...current.values()].reduce((t, c) => t + (c.credits || 0), 0)),
    };
  }

  const credits = (list, ip) => list.filter((c) => !c.excluded && !!c.inProgress === ip).reduce((t, c) => t + (c.credits || 0), 0);
  // Split a finished share between completed and in-progress work using the courses' credits.
  // With no course detail, earned work counts as done unless the caller says it's in progress.
  const split = (share, courses, noCoursesIsIp = false) => {
    const d = credits(courses, false), i = credits(courses, true);
    if (!(d + i)) return noCoursesIsIp ? { done: 0, ip: share } : { done: share, ip: 0 };
    return { done: (share * d) / (d + i), ip: (share * i) / (d + i) };
  };

  // One sub-requirement: its progress and its weight (credits applied plus credits still needed, at least 3).
  // uAchieve often leaves finished parts without a status icon, so unlabeled parts are judged by their courses.
  function partProgress(s, parentStatus) {
    const counted = s.courses.filter((c) => !c.excluded);
    const have = counted.reduce((t, c) => t + (c.credits || 0), 0);
    const n = s.needs || {}, e = s.earned || {};
    const stillNeed = n.hours || (n.courses || n.sets || 0) * 3;
    const weight = Math.max(3, have + stillNeed);
    let status = s.status;
    if (status === 'info') status = s.needs ? 'notMet' : counted.length ? (credits(counted, true) ? 'inProgress' : 'complete') : parentStatus;
    if (status === 'complete') return { done: 1, ip: 0, weight };
    if (status === 'inProgress') return { ...split(1, counted, true), weight };
    const share = n.courses && e.courses ? e.courses / (e.courses + n.courses) : n.hours && e.hours ? e.hours / (e.hours + n.hours) : have / weight;
    return { ...split(share, counted), weight };
  }

  // Checks that span the whole record (GPA, total hours, residency) count like one course, so they don't swamp
  // the coursework sections; everything else is weighted by its size in credit hours.
  const META = /GPA|Average|Hours Outside|Total Hours|Residency|Advanced Hours/i;
  const isMeta = (r) => META.test(`${r.title} ${r.category}`) || /^UHOURS/.test(r.id || '');

  function requirementProgress(r, currentIpCredits) {
    if (r.status === 'info' || r.heading) return null;
    const courses = [...r.courses, ...r.subrequirements.flatMap((s) => s.courses)];
    const applied = courses.filter((c) => !c.excluded).reduce((t, c) => t + (c.credits || 0), 0);
    const e = r.earned || {}, n = r.needs || {};
    const meta = isMeta(r);
    const size = (w) => (meta ? 3 : Math.max(3, w));
    if (r.status === 'complete') return { done: 1, ip: 0, weight: size(e.hours || applied) };
    // Hours-based sections (e.g. Signature Inquiries: earned 4, needs 5).
    if (e.hours && n.hours) return { ...split(e.hours / (e.hours + n.hours), courses), weight: size(e.hours + n.hours) };
    // Total-hours requirements list no courses (e.g. "124 Hours"): use earned hours against the target in the title.
    const target = Number(((r.title || '') + ' ' + r.lines.join(' ')).match(/(\d{2,3})\s*Hours/i)?.[1]);
    if (!courses.length && e.hours && target) {
      const done = Math.min(1, Math.max(0, e.hours - currentIpCredits) / target);
      return { done, ip: Math.max(0, Math.min(1, e.hours / target) - done), weight: 3 };
    }
    const parts = r.subrequirements.filter((s) => s.status !== 'info' || s.courses.length || s.needs).map((s) => partProgress(s, r.status));
    // Unmet groups uAchieve doesn't list as parts still count against the section.
    const missing = Math.max(0, (n.subgroups || 0) - parts.filter((p) => p.done + p.ip < 1).length);
    for (let i = 0; i < missing; i++) parts.push({ done: 0, ip: 0, weight: 3 });
    if (!parts.length) return r.status === 'inProgress' ? { done: 0, ip: 1, weight: 3 } : { done: 0, ip: 0, weight: 3 };
    const w = parts.reduce((t, p) => t + p.weight, 0);
    return { done: parts.reduce((t, p) => t + p.done * p.weight, 0) / w, ip: parts.reduce((t, p) => t + p.ip * p.weight, 0) / w, weight: size(w) };
  }

  function summarize(reqs, currentIpCredits = 0) {
    const counted = reqs.filter((r) => r.status !== 'info' && !r.heading);
    const by = (s) => counted.filter((r) => r.status === s).length;
    for (const r of counted) r.progress = requirementProgress(r, currentIpCredits);
    const W = counted.reduce((t, r) => t + r.progress.weight, 0) || 1;
    const share = (k) => counted.reduce((t, r) => t + r.progress[k] * r.progress.weight, 0) / W;
    return {
      total: counted.length, complete: by('complete'), inProgress: by('inProgress'), notMet: by('notMet'),
      // Share of all requirement work finished (sections weighted by credit hours), counting finished parts
      // of sections that are still in progress.
      pctComplete: share('done'),
      pctInProgress: share('ip'),
    };
  }

  // uAchieve's audit list (audit/list.html): job id (from each "View Audit" link) -> 'declared' | 'whatif'.
  // The report page itself doesn't say which kind it is; the list's "Audit Type" column does.
  function auditTypes(doc) {
    const out = {};
    for (const table of doc.querySelectorAll('table')) {
      const heads = [...table.querySelectorAll('th')].map((th) => th.textContent.trim().toLowerCase());
      const col = heads.indexOf('audit type');
      if (col < 0) continue;
      for (const tr of table.querySelectorAll('tbody tr')) {
        const link = tr.querySelector('a[href*="read.html"]');
        const id = link && new URLSearchParams((link.getAttribute('href') || '').split('?')[1] || '').get('id');
        const type = (tr.children[col]?.textContent || '').trim();
        if (id && type) out[id] = /what.?if/i.test(type) ? 'whatif' : /declared/i.test(type) ? 'declared' : 'other';
      }
    }
    return out;
  }

  const api = { parse, summarize, courseList, splitCode, auditTypes, PARSER_VERSION };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OneStopAuditParser = api;
})(typeof window !== 'undefined' ? window : globalThis);
