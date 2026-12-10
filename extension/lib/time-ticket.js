// Registration time tickets from Banner's own messages. When a student tries to register before their window opens,
// Banner's term selection shows an error such as "You can register from 11/09/2026 08:00 AM to 01/15/2027 11:59 PM"
// (wording varies; Prepare for Registration can show the same line). This pulls the dates out of that text.
// Works in the browser (window.OneStopTimeTicket) and in Node tests (module.exports).
(function (root) {
  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  // "8:00 AM", "8:00 p.m." or 24-hour "20:00".
  const TIME = String.raw`(\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AaPp]\.?[Mm]\.?)?)`;
  // 11/09/2026 [at] 08:00 AM   |   Nov 09, 2026 [at] 8:00 AM   |   2026-11-09 08:00
  const DATE_TIME = new RegExp(String.raw`(\d{1,2}/\d{1,2}/\d{4}|[A-Z][a-z]{2,8}\.? \d{1,2},? \d{4}|\d{4}-\d{2}-\d{2})(?:,?\s*(?:at\s*)?${TIME})?`, 'g');
  const NONE = /no (registration )?time ticket|not (been )?assigned a time ticket|time ticket (has )?not been assigned/i;
  const TICKET = /time ticket|register (from|beginning|starting|on or after)|registration (window|time|begins|opens|start)|eligible to register|you (may|can) register/i;

  function toParts(date, time) {
    let y, m, d;
    if (/\//.test(date)) [m, d, y] = date.split('/').map(Number);
    else if (/-/.test(date)) [y, m, d] = date.split('-').map(Number);
    else { const p = date.replace(/[.,]/g, '').split(/\s+/); m = MONTHS[p[0].slice(0, 3).toLowerCase()]; d = Number(p[1]); y = Number(p[2]); }
    if (!m || !d || !y) return null;
    let hh = 0, mm = 0;
    if (time) {
      const t = time.match(/(\d{1,2}):(\d{2})/);
      const ampm = /[ap]\.?m/i.test(time);
      hh = ampm ? Number(t[1]) % 12 + (/p/i.test(time) ? 12 : 0) : Number(t[1]);
      mm = Number(t[2]);
    }
    // Local time as written by Banner (Oxford, Eastern), stored without a zone: 2026-11-09T08:00.
    const pad = (n) => String(n).padStart(2, '0');
    return { at: `${y}-${pad(m)}-${pad(d)}T${pad(hh)}:${pad(mm)}`, hasTime: !!time };
  }

  // Returns null when the text isn't about a time ticket; { none: true } when Banner says there isn't one;
  // otherwise { start, end } (end may be null) as local "YYYY-MM-DDTHH:MM" strings, plus the message itself.
  function parse(text) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return null;
    if (NONE.test(clean)) return { none: true, start: null, end: null, message: sentence(clean, NONE) };
    if (!TICKET.test(clean)) return null;
    const found = [...clean.matchAll(DATE_TIME)].map((m) => toParts(m[1], m[2])).filter(Boolean);
    if (!found.length) return null;
    return { none: false, start: found[0].at, end: found[1]?.at || null, message: sentence(clean, TICKET) };
  }
  // The sentence that mentions the ticket, for showing Banner's own words.
  function sentence(text, re) {
    const parts = text.split(/(?<=[.!])\s+/);
    return (parts.find((p) => re.test(p)) || text).slice(0, 240);
  }

  // Open / upcoming / closed relative to now (local time).
  function state(ticket, now = new Date()) {
    if (!ticket || ticket.none || !ticket.start) return null;
    const start = new Date(ticket.start), end = ticket.end ? new Date(ticket.end) : null;
    // Calendar days until it opens (0 = today, 1 = tomorrow).
    const midnight = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
    if (now < start) return { phase: 'upcoming', days: Math.round((midnight(start) - midnight(now)) / 864e5) };
    if (!end || now <= end) return { phase: 'open' };
    return { phase: 'closed' };
  }

  const api = { parse, state };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OneStopTimeTicket = api;
})(typeof window !== 'undefined' ? window : globalThis);
