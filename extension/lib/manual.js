// Manual coverage: the student marks a requirement (or one part of it) as covered when they know something uAchieve
// doesn't show yet: an advisor-approved substitution, a course that should count, a minor or second major that
// covers it, a waiver, credit that hasn't posted. Kept on this device and always labeled as the student's own
// entry; uAchieve's status is never changed.
//
// entries: { 'REQ-ID': entry, 'REQ-ID#engineering core': entry }   (whole requirement, or one part by name;
//          parts without a unique name use their position, 'REQ-ID#2')
// entry:   { kind, course?, program?, credits?, source?, confirmedBy?, note?, savedAt }
// Returns a copy of the audit (after the plan overlay) with:
//   requirement.manual = { covers, share, entry? }   part.manual = entry
//   requirement.progress.manual = fraction of the section covered manually (plan reduced so totals stay ≤ 1)
//   summary.pctManual, summary.manualCredits, summary.coveredManually
(function (root) {
  const KINDS = {
    course: { label: 'Satisfied by another course', short: 'Another course', needs: ['course'] },
    substitution: { label: 'Advisor-approved substitution', short: 'Substitution', needs: ['confirmedBy'] },
    program: { label: 'Covered by my minor or other major', short: 'Covered by program', needs: ['program'] },
    credit: { label: 'Transfer, AP or test credit not posted yet', short: 'Credit not posted', needs: ['source'] },
    placement: { label: 'Met by placement or proficiency exam', short: 'Placement', needs: [] },
    waiver: { label: 'Waived by the department or advisor', short: 'Waived', needs: ['confirmedBy'] },
    other: { label: 'Other reason', short: 'Other', needs: ['note'] },
  };

  // One line describing an entry, e.g. "Satisfied by CSE 271" or "Covered by Computer Science Minor".
  function describe(e) {
    if (!e) return '';
    const by = e.confirmedBy ? ` (approved by ${e.confirmedBy})` : '';
    switch (e.kind) {
      case 'course': return `Satisfied by ${e.course || 'another course'}${by}`;
      case 'substitution': return `Substitution${e.course ? `: ${e.course}` : ''}${by}`;
      case 'program': return `Covered by ${e.program || 'another program'}`;
      case 'credit': return `Credit not posted yet${e.source ? `: ${e.source}` : ''}`;
      case 'placement': return `Met by placement${e.source ? `: ${e.source}` : ''}`;
      case 'waiver': return `Waived${by}`;
      default: return e.note || 'Marked as covered';
    }
  }

  // Missing required fields for an entry, as labels (empty when it's complete).
  const missing = (e) => (KINDS[e.kind]?.needs || []).filter((f) => !String(e[f] || '').trim());

  const units = (n) => (n ? n.hours || (n.courses || 0) * 3 : 0);

  // Key for one part of a requirement: its name ("EGM-EC#engineering core"), so a note stays on the right part if a
  // new audit numbers the parts differently. Untitled or duplicate-named parts fall back to their position.
  const slug = (s) => String(s?.title || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  function partKey(r, i) {
    const name = slug(r.subrequirements[i]);
    const unique = name && !/^\d+$/.test(name) && r.subrequirements.filter((x) => slug(x) === name).length === 1;
    return `${r.id || r.title}#${unique ? name : i}`;
  }
  // The saved entry for a part: by name, else by position (notes saved before parts were keyed by name).
  function find(entries, r, i) {
    const key = partKey(r, i), legacy = `${r.id || r.title}#${i}`;
    if (entries[key]) return { key, entry: entries[key], legacy: null };
    if (entries[legacy]) return { key, entry: entries[legacy], legacy: legacy !== key ? legacy : null };
    return { key, entry: null, legacy: null };
  }

  function apply(audit, entries = {}) {
    const a = JSON.parse(JSON.stringify(audit));
    let credits = 0;
    for (const r of a.requirements) {
      if (r.heading || r.status === 'info') continue;
      const whole = entries[r.id || r.title];
      const parts = r.subrequirements.map((s, i) => ({ s, e: find(entries, r, i).entry }));
      for (const { s, e } of parts) if (e && s.status !== 'complete') s.manual = e;
      if (r.status === 'complete') continue;
      const open = parts.filter(({ s }) => s.status !== 'complete' && (s.needs || s.selectFrom.length || s.status === 'notMet'));
      let share;
      if (whole) share = 1;
      else {
        // Share of what's left, by units still needed (hours, or 3 per course; 3 for a part with no count).
        const left = open.reduce((t, { s }) => t + (units(s.needs) || 3), 0);
        const covered = open.filter(({ s }) => s.manual).reduce((t, { s }) => t + (units(s.needs) || 3), 0);
        share = left ? covered / left : 0;
      }
      if (!share) continue;
      r.manual = { covers: share >= 1, share, entry: whole || null };
      if (r.progress) {
        const rest = Math.max(0, 1 - r.progress.done - r.progress.ip);
        const manual = rest * share;
        r.progress = { ...r.progress, manual, plan: Math.min(r.progress.plan || 0, rest - manual) };
      }
      // Credit hours this entry stands for: what the student entered, else what was still needed.
      const entriesHere = whole ? [{ e: whole, need: r.needs }] : open.filter(({ s }) => s.manual).map(({ s }) => ({ e: s.manual, need: s.needs }));
      for (const { e, need } of entriesHere) credits += Number(e.credits) || units(need) || 0;
    }
    const counted = a.requirements.filter((r) => r.progress);
    const W = counted.reduce((t, r) => t + (r.progress.weight || 1), 0) || 1;
    if (a.summary) {
      a.summary.pctManual = counted.reduce((t, r) => t + (r.progress.manual || 0) * (r.progress.weight || 1), 0) / W;
      a.summary.pctPlanned = counted.reduce((t, r) => t + (r.progress.plan || 0) * (r.progress.weight || 1), 0) / W;
      a.summary.manualCredits = credits;
      a.summary.coveredManually = counted.filter((r) => r.manual?.covers).length;
    }
    return a;
  }

  const api = { KINDS, apply, describe, missing, partKey, find };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OneStopManual = api;
})(typeof window !== 'undefined' ? window : globalThis);
