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
// Federal student loans under the Repayment Assistance Plan (RAP), open since July 1, 2026. Rules: 34 CFR 685.209 (b)(2), (f)(5), (g)(3), (h)(4), (k)(7), (o)(2); 20 U.S.C. 1087e(q).
// Fixed plans: 34 CFR 685.208(c)(1). IBR: 34 CFR 685.209(f)(2)-(3) and (g)(1)(iii), on the 2026 HHS poverty guidelines. Pure functions, no page access.
const Rap = (() => {
  const cents = x => Math.round(x * 100 + 1e-7) / 100;
  const POVERTY = { states: [15960, 5680], alaska: [19950, 7100], hawaii: [18360, 6530] };   // one person, each further person
  // Percent of the whole income, by income: 1% over $10,000, one point more for each further $10,000, at most 10%. $10,000 or less: $120 a year.
  const percent = agi => agi <= 1e4 ? 0 : Math.min(10, Math.ceil(agi / 1e4) - 1);
  const payment = (agi, kids, share = 1) => cents(Math.max(10, Math.max(10, (agi <= 1e4 ? 120 : agi * percent(agi) / 100) / 12 - 50 * kids) * share));
  const level = (b, rate, n) => { const i = rate / 1200; return i * n < 1e-12 ? b / n : b * i / -Math.expm1(-n * Math.log1p(i)); };
  // Years on the Tiered Standard plan, by what is owed when repayment starts.
  const tier = b => b < 25000 ? 10 : b < 50000 ? 15 : b < 1e5 ? 20 : 25;
  const ibr = (agi, size, where, pct, cap) => { const [one, more] = POVERTY[where], p = Math.min(cap, Math.max(0, agi - 1.5 * (one + more * (size - 1))) * pct / 1200); return p < 5 ? 0 : cents(Math.max(10, p)); };
  // A plan with one payment for life: what is paid in all, and the balance each year.
  const fixed = (b, rate, years) => {
    const p = Math.max(Math.min(50, b), level(b, rate, years * 12)), line = [b]; let owed = b, paid = 0, months = 0;
    while (owed > .005 && months < years * 12) { const due = owed * (1 + rate / 1200), x = Math.min(due, p); owed = due - x; paid += x; if (++months % 12 === 0) line.push(Math.max(0, owed)); }
    if (months % 12) line.push(0); return { pay: p, years, months, paid, line };
  };
  // a: { agi, kids (dependents claimed), bal, rate, grow (% a year the income rises), need (payments until forgiveness: 360, or 120 for public service), done (payments already counted),
  //      spouse (a joint filer's spouse's eligible loans, 0 if none), joint (true/false), when: 'new' (any loan since July 1, 2026), 'mid' (first borrowed since July 1, 2014), 'old', where }
  // Every payment is on time. Interest the payment doesn't cover is dropped. If the payment takes less than $50 off the principal, the government makes up the rest of $50, or of the payment if that is smaller.
  const plan = a => {
    const share = a.spouse ? a.bal / (a.bal + a.spouse) : 1, left = Math.max(1, a.need - a.done), line = [a.bal];
    let owed = a.bal, paid = 0, waived = 0, match = 0, months = 0, top = 0, first = null;
    while (owed > .005 && months < left) {
      const due = payment(a.agi * Math.pow(1 + a.grow / 100, Math.floor(months / 12)), a.kids, share), int = owed * a.rate / 1200, p = Math.min(due, owed + int), principal = Math.max(0, p - int);
      const gift = principal < 50 && p < owed + int ? Math.min(owed - principal, Math.max(0, Math.min(50, p) - principal)) : 0;
      if (!first) first = { pay: p, interest: int, waived: Math.max(0, int - p), principal, gift };
      paid += p; waived += Math.max(0, int - p); match += gift; owed = Math.max(0, owed - principal - gift); top = Math.max(top, p);
      if (++months % 12 === 0) line.push(owed);
    }
    if (months % 12) line.push(owed);
    const ten = Math.max(Math.min(50, a.bal), level(a.bal, a.rate, 120)), std = fixed(a.bal, a.rate, a.when === 'new' ? tier(a.bal) : 10), floor = a.agi <= 1e4 ? null : Math.min(1e5, (Math.ceil(a.agi / 1e4) - 1) * 1e4);
    const due = payment(a.agi, a.kids, share), below = floor ? payment(floor, a.kids, share) : null;
    return { pay: first.pay, percent: percent(a.agi), first, months, paid, waived, match, forgiven: owed > .005 ? owed : 0, top, line, std, floor, over: floor ? a.agi - floor : 0, below, drop: floor ? due - below : 0,
      ibr: a.when === 'new' || a.spouse ? null : ibr(a.agi, 1 + a.kids + (a.joint ? 1 : 0), a.where, a.when === 'mid' ? 10 : 15, ten) };
  };
  return { plan, payment, percent, tier, ibr, fixed };
})();
if (typeof module !== 'undefined') module.exports = Rap;
