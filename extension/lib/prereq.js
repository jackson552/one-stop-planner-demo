// Prerequisite strings from Course List / Banner ("(ACC 221 or ACC 221H) and (CSA 148 or CSE 148)") -> expression -> check.
// Placement tests, standing and permissions are treated as non-blocking: the planner can't see them.
(function (root) {
  function parse(str) {
    if (!str || str === 'None') return null;
    str = str.replace(/<[^>]+>/g, ' ');
    let prev;
    do { prev = str; str = str.replace(/\(([^()]*)\)/g, (m, inner) => (/[A-Z]{2,4} \d{3}/.test(inner) || /\b(and|or)\b/i.test(inner) ? m : ' ')); } while (str !== prev);
    const tokens = str.match(/\(|\)|\band\b|\bor\b|[A-Z]{2,4} \d{3}[A-Z]?|[^()\s]+/gi) || [];
    let i = 0;
    const peek = () => tokens[i];
    const isCode = (t) => /^[A-Z]{2,4} \d{3}[A-Z]?$/.test(t || '');
    function factor() {
      const t = tokens[i++];
      if (t === '(') { const e = expr(); if (peek() === ')') i++; return e; }
      if (isCode(t)) return t;
      while (peek() && !/^(\(|\)|and|or)$/i.test(peek()) && !isCode(peek())) i++;
      return null;
    }
    function term() {
      const parts = [factor()];
      while (peek() && /^and$/i.test(peek())) { i++; parts.push(factor()); }
      const f = parts.filter(Boolean);
      return f.length === 0 ? null : f.length === 1 ? f[0] : { and: f };
    }
    function expr() {
      const parts = [term()];
      let hadNull = parts[0] === null;
      while (peek() && /^or$/i.test(peek())) { i++; const t = term(); if (t === null) hadNull = true; parts.push(t); }
      const f = parts.filter(Boolean);
      if (hadNull && parts.length > 1) return null; // "X or placement test" can't be checked
      return f.length === 0 ? null : f.length === 1 ? f[0] : { or: f };
    }
    try { return expr(); } catch { return null; }
  }

  // have: Set of course codes completed or planned before the term. Honors/lab variants count as the base course.
  function check(expr, have) {
    if (!expr) return { ok: true, missing: [] };
    if (typeof expr === 'string') {
      const ok = have.has(expr) || have.has(expr.replace(/[A-Z]$/, ''));
      return { ok, missing: ok ? [] : [expr] };
    }
    if (expr.and) {
      const parts = expr.and.map((e) => check(e, have));
      return { ok: parts.every((p) => p.ok), missing: parts.flatMap((p) => p.missing) };
    }
    const parts = expr.or.map((e) => check(e, have));
    if (parts.some((p) => p.ok)) return { ok: true, missing: [] };
    // Report the simplest alternatives, e.g. "FIN 301 or FIN 311".
    return { ok: false, missing: [parts.map((p) => p.missing.join(' + ')).filter((x) => !/[A-Z]{3} \d{3}[A-Z]\b/.test(x)).slice(0, 3).join(' or ') || parts[0].missing.join(' + ')] };
  }

  const api = { parse, check };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OneStopPrereq = api;
})(typeof window !== 'undefined' ? window : globalThis);
