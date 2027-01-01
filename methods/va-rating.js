/*! PlainSum calculation engine. Method cards: https://plainsum.github.io/methods/index.json
 *
 * MIT License
 *
 * Copyright (c) 2026 PlainSum
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files
 * (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge,
 * publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so,
 * subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
 * MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR
 * ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH
 * THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
 */
// VA disability compensation: the combined rating (38 CFR 4.25 and 4.26) and the monthly payment (VA's rates from December 1, 2026). Pure functions, no page access.
const VaRating = (() => {
  // Monthly pay by rating: alone, with spouse, with one child, with spouse and one child, each parent, each further child under 18, each child 18 or over in school, spouse needing Aid and Attendance.
  const PAY = { 10: [186.92], 20: [369.5],
    30: [572.36, 640.36, 617.36, 690.36, 54, 33, 109, 62], 40: [824.49, 915.49, 884.49, 981.49, 73, 45, 146, 83], 50: [1173.68, 1286.68, 1249.68, 1370.68, 91, 56, 182, 105],
    60: [1486.68, 1622.68, 1577.68, 1722.68, 109, 67, 219, 125], 70: [1873.55, 2032.55, 1979.55, 2148.55, 127, 79, 255, 146], 80: [2177.83, 2359.83, 2298.83, 2492.83, 146, 90, 292, 166],
    90: [2447.34, 2651.34, 2583.34, 2801.34, 164, 101, 328, 188], 100: [4080.37, 4307.87, 4232.51, 4474.47, 182.58, 113.04, 365.14, 208.66] };
  const near = x => Math.floor(x + .5 + 1e-9);                                    // to the nearest whole percent, halves up, as in Table I
  const two = (a, b) => near(a + (100 - a) * b / 100);
  const combine = list => [...list].sort((x, y) => y - x).reduce((t, x) => t === null ? x : two(t, x), null) || 0;
  const degree = x => Math.min(100, near(x / 10) * 10);
  // a rating is { pct, part }: part is '' or 'la', 'ra', 'll', 'rl' (left or right arm or leg). Arms pair with arms and legs with legs.
  const paired = list => { const has = p => list.some(x => x.part === p); return list.filter(x => x.part && has((x.part[0] === 'l' ? 'r' : 'l') + x.part[1])); };
  // The bilateral group is combined, raised by a tenth and then treated as one rating. 4.26(d): ratings leave the group when that gives the veteran more.
  const rate = ratings => {
    const real = ratings.filter(x => x.pct > 0), pool = paired(real), rest = real.filter(x => !pool.includes(x)).map(x => x.pct); let best = null;
    const kinds = [...new Set(pool.map(x => x.part + x.pct))].map(k => pool.filter(x => x.part + x.pct === k));       // equal ratings on the same limb are interchangeable: try how many go in, not which
    for (const take of kinds.reduce((t, k) => t.flatMap(x => Array.from({ length: k.length + 1 }, (_, n) => [...x, k.length - n])), [[]])) {
      const inside = kinds.flatMap((k, n) => k.slice(0, take[n])), outside = kinds.flatMap((k, n) => k.slice(take[n])).map(x => x.pct);
      if (paired(inside).length !== inside.length) continue;
      const base = combine(inside.map(x => x.pct)), group = inside.length ? Math.min(100, near(base * 1.1)) : 0, list = [...rest, ...outside, ...(inside.length ? [group] : [])], exact = combine(list);
      if (!best || exact > best.exact) best = { exact, base, group, inside: inside.map(x => x.pct).sort((x, y) => y - x), left: outside.length, list: list.sort((x, y) => y - x) };
    }
    const steps = []; best.list.reduce((t, x) => { const to = t === null ? x : two(t, x); if (t !== null) steps.push([t, x, to]); return to; }, null);
    return { ...best, steps, degree: degree(best.exact), sum: real.reduce((t, x) => t + x.pct, 0), count: real.length };
  };
  const pay = (d, f) => { if (!d) return 0; const r = PAY[d]; if (d < 30) return r[0];
    return Math.round(100 * (r[f.kids ? (f.spouse ? 3 : 2) : f.spouse ? 1 : 0] + r[4] * f.parents + r[5] * Math.max(0, f.kids - 1) + r[6] * f.school + (f.spouse && f.aid ? r[7] : 0))) / 100; };
  // ratings as above; f: { spouse, aid (true/false), parents 0-2, kids (under 18), school (18 or over, in school) }.
  // next: the smallest single further rating, not of an arm or leg, that lifts the rounded result, and what that pays.
  const claim = (ratings, f) => {
    const r = rate(ratings), now = pay(r.degree, f); let next = null;
    for (let x = 10; x <= 100 && !next && r.degree < 100; x += 10) { const d = rate([...ratings, { pct: x, part: '' }]).degree; if (d > r.degree) next = { add: x, degree: d, pay: pay(d, f) }; }
    return { ...r, pay: now, alone: pay(r.degree, { kids: 0, school: 0, parents: 0 }), next };
  };
  return { claim, rate, combine, two, degree, pay, PAY };
})();
if (typeof module !== 'undefined') module.exports = VaRating;
