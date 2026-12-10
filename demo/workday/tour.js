// Workday edition demo: a short tour the first time the planner opens, pointing at the real parts of the page in
// the order a student uses them (see where you stand, find what's needed, plan, register, track). Shown once per
// browser (localStorage 'wd-tour-done'); the Tour button in the top bar shows it again, and Reset demo clears it.
(function () {
  const KEY = 'wd-tour-done';
  const STEPS = [
    { title: 'Welcome to One Stop Planner', text: 'Your degree progress, classes and registration, all from Workday in one place. Here’s how it fits together, in five quick steps.', next: 'Show me around', skip: 'Skip' },
    { sel: '.dash-progress', step: 'See where you stand', text: 'Your degree progress, straight from Workday. Green is finished, blue is in progress (this semester and classes you’ve registered for), purple is what your plan will cover, and teal is anything you’ve marked as covered yourself.' },
    // The first still-needed requirement with courses to choose from: its heading and its first list of options.
    // (The major's if it has one, since that's what most students look for first.)
    { find: () => {
      const open = [...document.querySelectorAll('.req-wrap .req-block.st-open')].filter((x) => x.querySelector('.rule .opt-list'));
      const b = open.find((x) => /^Major$/i.test(x.querySelector('.rh-cat')?.textContent.trim() || '')) || open[0] || document.querySelector('.req-wrap .req-block');
      return b && [b.querySelector('.req-head'), b.querySelector('.rule .opts') || b];
    },
      sel: '.req-wrap', step: 'Find what’s still needed', text: 'Open a requirement to see the courses that count. Click any course for its description, prerequisites and live sections, then add it to your plan.' },
    { sel: '.view-tabs [data-v="planner"]', step: 'Build your semesters', text: 'Arrange each semester on a weekly calendar without time conflicts, and lay out the years ahead on the roadmap.' },
    { sel: '.dash-next', step: 'Plan, then register in one click', text: 'Plan courses here from what your audit still needs. Once they’re planned, one button registers you for the whole semester. A full section offers its waitlist or an override request.' },
    { sel: '.view-tabs [data-v="register"]', step: 'Track it all', text: 'Your schedule, waitlists and override requests live here. Classes you register for show as In progress everywhere, right away.' },
    { title: 'You’re all set', text: 'Click any course code, anywhere, to see where it counts. You can replay this tour from the Tour button at the top.', next: 'Start planning' },
  ];
  const STOPS = STEPS.filter((s) => s.sel).length;
  let i = 0, root = null, hole = null, card = null;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // What a step points at: an element, or (find) several, outlined together.
  const targets = (s) => (s.find ? (s.find() || []).filter(Boolean) : s.sel ? [s.sel.split(',').map((x) => document.querySelector(x.trim())).find(Boolean)].filter(Boolean) : []);
  const target = (s) => targets(s)[0] || null;
  function rectOf(s) {
    const rs = targets(s).map((el) => el.getBoundingClientRect());
    if (!rs.length) return null;
    const top = Math.min(...rs.map((r) => r.top)), left = Math.min(...rs.map((r) => r.left));
    const bottom = Math.max(...rs.map((r) => r.bottom)), right = Math.max(...rs.map((r) => r.right));
    return { top, left, bottom, right, width: right - left, height: bottom - top };
  }

  function place() {
    if (!root) return;
    const s = STEPS[i], r = rectOf(s);
    if (!r) { hole.hidden = true; card.classList.add('center'); root.classList.add('dim'); return; }
    root.classList.remove('dim');
    const pad = 6;
    hole.hidden = false;
    Object.assign(hole.style, { top: `${r.top - pad}px`, left: `${r.left - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    card.classList.remove('center');
    const c = card.getBoundingClientRect(), gap = 14, vw = innerWidth, vh = innerHeight;
    const clampTop = (t) => Math.min(vh - c.height - 12, Math.max(12, t));
    let top, left;
    if (r.bottom + gap + c.height <= vh - 12) { top = r.bottom + gap; left = r.left + r.width / 2 - c.width / 2; }
    else if (r.top - gap - c.height >= 12) { top = r.top - gap - c.height; left = r.left + r.width / 2 - c.width / 2; }
    // A tall card: beside it, where there's room, else over its lower part.
    else if (r.right + gap + c.width <= vw - 12) { left = r.right + gap; top = clampTop(r.top + 24); }
    else if (r.left - gap - c.width >= 12) { left = r.left - gap - c.width; top = clampTop(r.top + 24); }
    else { left = r.left + r.width / 2 - c.width / 2; top = clampTop(Math.min(vh, r.bottom) - c.height - 16); }
    left = Math.min(vw - c.width - 12, Math.max(12, left));
    Object.assign(card.style, { top: `${top}px`, left: `${left}px` });
  }

  function show() {
    const s = STEPS[i];
    const stop = s.sel ? STEPS.slice(0, i + 1).filter((x) => x.sel).length : 0;
    card.innerHTML = `<button class="icon-btn sm tour-x" data-tour="end" aria-label="Close the tour"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
      ${stop ? `<div class="tour-step">Step ${stop} of ${STOPS}</div>` : ''}
      <h3>${esc(s.title || s.step)}</h3><p>${esc(s.text)}</p>
      <div class="tour-f">${stop ? `<span class="tour-dots">${Array.from({ length: STOPS }, (_, k) => `<i class="${k < stop ? 'on' : ''}"></i>`).join('')}</span>` : '<span class="grow"></span>'}
        ${s.skip ? `<button class="btn sm ghost" data-tour="end">${esc(s.skip)}</button>` : i > 0 && stop ? '<button class="btn sm ghost" data-tour="back">Back</button>' : ''}
        <button class="btn sm primary" data-tour="next">${esc(s.next || 'Next')}</button></div>`;
    // Bring the spot into view (an instant jump, so the outline lands on it right away).
    const el = target(s);
    if (el) {
      const r = el.getBoundingClientRect();
      if (r.top < 70 || r.bottom > innerHeight - 40) el.scrollIntoView({ block: 'center' });
    }
    place();
    requestAnimationFrame(place);
    card.querySelector('[data-tour="next"]').focus({ preventScroll: true });
  }

  function start() {
    end(false);
    // The tour points at the Degree progress tab; open it (and close any course) first.
    if (!document.querySelector('.dash-progress')) document.querySelector('[data-act="view"][data-v="audit"]')?.click();
    document.querySelector('.drawer-scrim')?.click();
    i = 0;
    root = Object.assign(document.createElement('div'), { className: 'tour dim' });
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', 'Quick tour');
    root.innerHTML = '<div class="tour-hole" hidden></div><div class="tour-card center"></div>';
    document.body.appendChild(root);
    hole = root.querySelector('.tour-hole');
    card = root.querySelector('.tour-card');
    window.scrollTo({ top: 0 });
    setTimeout(show, 60);
    follow = setInterval(place, 250);
  }
  // The page can still shift under the tour (a section finishes loading): keep the outline on its spot.
  let follow = null;
  function end(done = true) {
    clearInterval(follow); follow = null;
    if (root) { root.remove(); root = null; }
    if (done) try { localStorage.setItem(KEY, '1'); } catch {}
  }
  const go = (d) => { i += d; if (i >= STEPS.length) return end(); if (i < 0) i = 0; show(); };

  document.addEventListener('click', (ev) => {
    const b = ev.target.closest?.('[data-tour]');
    if (b) { const a = b.dataset.tour; if (a === 'next') go(1); else if (a === 'back') go(-1); else end(); return; }
    if (ev.target.closest?.('#tour-btn')) start();
  });
  document.addEventListener('keydown', (ev) => {
    if (!root) return;
    if (ev.key === 'Escape') { ev.stopPropagation(); end(); } else if (ev.key === 'ArrowRight') go(1); else if (ev.key === 'ArrowLeft') go(-1);
  }, true);
  addEventListener('resize', place);
  addEventListener('scroll', place, { passive: true });

  // First visit: once the page has loaded its data from Workday.
  let seen = false;
  try { seen = !!localStorage.getItem(KEY); } catch {}
  if (!seen) addEventListener('wd-ready', () => setTimeout(() => { if (!root) start(); }, 450), { once: true });
})();
