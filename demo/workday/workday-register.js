// Workday edition demo: registering happens right here, the way a Workday-native One Stop Planner would do it
// through Workday's registration API. In this demo the fake server stands in for Workday: a register, waitlist or
// drop takes effect at once, and the seat counts and the student's schedule update to match.
(function (root) {
  const post = async (path, body) => {
    const res = await fetch(`/fake-banner/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
    return res.json();
  };
  // After a change: the planner reads the new seats and the new schedule.
  const refresh = (term) => {
    root.OneStopBanner?.reset();
    root.PlannerView?.refreshRegistrations(term);
    root.dispatchEvent(new CustomEvent('onestop-registered', { detail: { term } }));
  };
  const list = (xs) => (xs.length > 2 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : xs.join(' and '));
  // Workday takes a moment to process a registration; the demo waits about as long (longer for more classes).
  const lag = (min, max) => new Promise((r) => setTimeout(r, min + Math.random() * (max - min)));

  // Register for each section, or join its waitlist when it's full. A full section whose waitlist is full too
  // takes an override request, so it's left out and named in the message.
  // Returns { ok, message, registered, waitlisted, blocked, failed } (course codes).
  async function start(items, term) {
    const todo = items.filter((i) => i.crn);
    if (!todo.length) return { ok: false, message: 'Pick a section first.' };
    await lag(Math.min(2200, 700 + 250 * todo.length), Math.min(2800, 1100 + 300 * todo.length));
    const done = [], waited = [], blocked = [], failed = [];
    for (const i of todo) {
      try {
        const rows = await root.OneStopBanner.sections(i.code, term);
        const s = rows.find((x) => x.crn === i.crn);
        const full = s && s.open != null && s.open <= 0;
        const waitRoom = s && (s.waitCapacity || 0) > 0 && (s.waitOpen ?? s.waitCapacity - (s.waitCount || 0)) > 0;
        if (full && !waitRoom) { blocked.push(i.code); continue; }
        await post('wd-register', { term, crn: i.crn, action: full ? 'waitlist' : 'register' });
        (full ? waited : done).push(i.code);
      } catch { failed.push(i.code); }
    }
    refresh(term);
    const label = root.OneStopTerms.label(term);
    const parts = [];
    if (done.length) parts.push(`You're registered for ${list(done)} in ${label}.`);
    if (waited.length) parts.push(`${list(waited)} ${waited.length > 1 ? 'were' : 'was'} full, so you're on the waitlist.`);
    if (blocked.length) parts.push(`${list(blocked)} ${blocked.length > 1 ? 'are' : 'is'} full with no waitlist room. Request an override from the course.`);
    if (failed.length) parts.push(`Couldn't register for ${list(failed)}. Try again.`);
    return { ok: !failed.length && (done.length + waited.length) > 0, message: parts.join(' '), registered: done, waitlisted: waited, blocked, failed };
  }

  async function drop(item, term) {
    await lag(700, 1100);
    await post('wd-register', { term, crn: item.crn, action: 'drop' });
    refresh(term);
    return { ok: true, message: `Dropped ${item.code}. Your seat is open for someone else.` };
  }

  // A full section with no waitlist room: send an override request to the department, tracked under Registration.
  async function override(item, term) {
    if (!item?.crn) return { ok: false, message: 'Pick a section first.' };
    await lag(800, 1300);
    const { overrideRequests = {} } = await chrome.storage.local.get('overrideRequests');
    const key = Object.keys(overrideRequests).find((k) => root.OneStopTerms.fromLabel(k) === term) || root.OneStopTerms.label(term);
    const list = (overrideRequests[key] ||= { term: key, rows: [] });
    list.capturedAt = new Date().toISOString();
    list.rows = list.rows.filter((r) => r.code !== item.code);
    list.rows.unshift({ code: item.code, status: 'Pending', sections: [{ section: item.section || '', status: 'Requested' }], date: { kind: 'Requested', on: new Date().toLocaleDateString() }, comment: 'Sent to the department' });
    await chrome.storage.local.set({ overrideRequests });
    root.dispatchEvent(new CustomEvent('onestop-overrides'));
    return { ok: true, message: `Override request for ${item.code} section ${item.section || item.crn} sent to the department. You'll see their answer under Registration.` };
  }

  // Put the demo back: no registrations or seat changes made here.
  const reset = () => post('wd-reset', {});

  // The toast link after start(): the schedule when something was registered, else the waitlist, else nothing.
  const resultAction = (r, term) => (r?.registered?.length ? { label: 'View schedule', act: 'goto', v: 'register', tab: term, target: 'reg-schedule' }
    : r?.waitlisted?.length ? { label: 'View waitlist', act: 'goto', v: 'register', tab: term, target: 'reg-waitlists' } : null);

  // Its toast style: a warning when nothing went through.
  const resultKind = (r) => (r?.registered?.length || r?.waitlisted?.length ? 'ok' : 'warn');

  root.OneStopRegister = { start, drop, override, reset, resultAction, resultKind };
})(typeof window !== 'undefined' ? window : globalThis);
