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
// Loan arithmetic shared by the loan pages. Pure functions, no page access. Rates are annual percent, terms are months.
// "Cost" always means interest + mortgage insurance + fees. Principal is left out: paying it down is money you keep.
const Refi = (() => {
  // log1p/expm1 keep near-zero rates accurate; below FLAT the interest share is under a trillionth, so use the 0% limit.
  const FLAT = 1e-12;
  const pay = (b, r, n) => { const i = r / 1200; return i * n < FLAT ? b / n : b * i / -Math.expm1(-n * Math.log1p(i)); };
  const bal = (b, r, n, m) => {
    if (m >= n) return 0;
    const i = r / 1200; if (i * n < FLAT) return b * (1 - m / n);
    const L = Math.log1p(i); return b * Math.expm1(-(n - m) * L) / Math.expm1(-n * L);
  };
  // The payment due right after m months have passed: nothing once the loan is paid off.
  const payAfter = (b, r, n, m) => m < n ? pay(b, r, n) : 0;
  // Interest paid in the first m months of a fully amortizing loan.
  const interest = (b, r, n, m) => { const k = Math.min(m, n); return pay(b, r, n) * k - (b - bal(b, r, n, k)); };
  // Largest x in [0, 30] for which ok(x) holds, when ok is true below some rate and false above it. null if never.
  const highest = ok => {
    if (!ok(0)) return null; if (ok(30)) return 30;
    let lo = 0, hi = 30; for (let k = 0; k < 60; k++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
    return lo;
  };
  // Interest and insurance over m months when `loans` are paid with the monthly amounts budget(k), or with what the loans require if that is more.
  // Extra money goes to the highest rate first. A loan is { b, r, need(k, balance) -> scheduled payment, mi }.
  const follow = (loans, budget, m) => {
    const L = loans.map(x => ({ ...x })).sort((x, y) => y.r - x.r); let sum = 0;
    for (let k = 1; k <= m && L.some(x => x.b > 1e-6); k++) {
      const open = L.filter(x => x.b > 1e-6), due = open.map(x => x.b * (1 + x.r / 1200)), mi = open.reduce((t, x) => t + (x.mi || 0), 0);
      sum += mi + open.reduce((t, x, n) => t + due[n] - x.b, 0);
      const paid = open.map((x, n) => Math.min(due[n], x.need(k, x.b)));
      let extra = Math.max(0, budget(k) - mi - paid.reduce((t, x) => t + x, 0));
      open.forEach((x, n) => { const e = Math.min(extra, due[n] - paid[n]); extra -= e; x.b = due[n] - paid[n] - e; });
    }
    return sum;
  };
  const fixedLoan = (b, r, n, mi = 0) => { const p = pay(b, r, n); return { b, r, mi, need: () => p, at: k => k <= n ? p + mi : 0 }; };
  const refi = a => {
    const nb = a.bal + (a.financed ? a.costs : 0);
    const keep = m => interest(a.bal, a.rate, a.left, m) + a.miNow * Math.min(m, a.left);
    const move = (m, r = a.newRate) => interest(nb, r, a.term, m) + a.miNew * Math.min(m, a.term) + a.costs;
    const saves = m => keep(m) - move(m), end = Math.max(a.left, a.term), EPS = 1e-6;
    let even = null, lost = null;
    for (let m = 1; m <= end; m++) {
      if (even === null) { if (saves(m) >= -EPS) even = m; }
      else if (saves(m) < -EPS) { lost = m; break; }
    }
    const payNow = pay(a.bal, a.rate, a.left) + a.miNow, payNew = pay(nb, a.newRate, a.term) + a.miNew, drop = payNow - payNew;
    // Fair test: give the loan with the lower payment the other loan's monthly payments. Positive `fair` means refinancing still saves.
    const old = fixedLoan(a.bal, a.rate, a.left, a.miNow), neu = fixedLoan(nb, a.newRate, a.term, a.miNew);
    const fair = drop < -.5 ? follow([old], neu.at, a.hold) - move(a.hold) : drop > .5 ? keep(a.hold) - follow([neu], old.at, a.hold) - a.costs : null;
    return { payNow, payNew, drop, fair, interestSaved: interest(a.bal, a.rate, a.left, a.left) - interest(nb, a.newRate, a.term, a.term), simple: drop > 0 ? Math.ceil(a.costs / drop - 1e-9) : null, even, lost,
      savesAtHold: saves(a.hold), savesToEnd: saves(end), balKeep: bal(a.bal, a.rate, a.left, a.hold), balNew: bal(nb, a.newRate, a.term, a.hold),
      target: highest(r => keep(a.hold) >= move(a.hold, r)) };
  };
  // Interest on a credit line drawn in full on day one: interest-only for `draw` months, then repaid over `repay`.
  const line = (b, r, draw, repay, m) => b * r / 1200 * Math.min(m, draw) + (m > draw ? interest(b, r, repay, m - draw) : 0);
  const equity = a => {
    const H = a.hold, first = interest(a.bal, a.rate, a.left, H);
    const keep = (r = a.lineRate) => first + line(a.cash, r, a.draw, a.repay, H) + a.lineCosts;
    const swap = (r = a.newRate) => interest(a.bal + a.cash, r, a.term, H) + a.newCosts;
    const fixed = first + interest(a.cash, a.loanRate, a.loanTerm, H) + a.loanCosts;   // home equity loan: fixed rate, repaid from month one
    const second = Math.min(keep(), fixed);                                            // the cheaper way to leave the first mortgage alone
    const payKeep = pay(a.bal, a.rate, a.left) + (a.draw ? a.cash * a.lineRate / 1200 : pay(a.cash, a.lineRate, a.repay));
    const payFixed = pay(a.bal, a.rate, a.left) + pay(a.cash, a.loanRate, a.loanTerm), paySwap = pay(a.bal + a.cash, a.newRate, a.term);
    const owedFirst = bal(a.bal, a.rate, a.left, H), owedLine = H <= a.draw ? a.cash : bal(a.cash, a.lineRate, a.repay, H - a.draw);
    return { keep: keep(), swap: swap(), fixed, payKeep, payFixed, paySwap, owedLine,
      owedKeep: owedFirst + owedLine, owedFixed: owedFirst + bal(a.cash, a.loanRate, a.loanTerm, H), owedSwap: bal(a.bal + a.cash, a.newRate, a.term, H),
      fair: (() => {   // every losing option, given the winner's monthly payments; null when that changes nothing
        const n = a.draw + a.repay, home = fixedLoan(a.bal, a.rate, a.left), loan = fixedLoan(a.cash, a.loanRate, a.loanTerm), all = fixedLoan(a.bal + a.cash, a.newRate, a.term);
        const io = a.cash * a.lineRate / 1200, after = pay(a.cash, a.lineRate, a.repay);
        const heloc = { b: a.cash, r: a.lineRate, need: (k, b) => k <= a.draw ? b * a.lineRate / 1200 : pay(b, a.lineRate, Math.max(1, n - k + 1)) };
        const at = { keep: k => home.at(k) + (k <= a.draw ? io : k <= n ? after : 0), fixed: k => home.at(k) + loan.at(k), swap: all.at };
        const cost = { keep: keep(), fixed, swap: swap() };
        const loans = { keep: [home, heloc], fixed: [home, loan], swap: [all] }, fees = { keep: a.lineCosts, fixed: a.loanCosts, swap: a.newCosts };
        const win = Object.keys(cost).sort((x, y) => cost[x] - cost[y])[0];
        const tests = Object.keys(cost).filter(x => x !== win).map(x => ({ who: x, cost: follow(loans[x], at[win], H) + fees[x] })).filter(x => x.cost < cost[x.who] - 1);
        return tests.sort((x, y) => x.cost - y.cost)[0] || null;
      })(),
      payLater: payAfter(a.bal, a.rate, a.left, a.draw) + pay(a.cash, a.lineRate, a.repay),
      swapLater: payAfter(a.bal + a.cash, a.newRate, a.term, a.draw),
      fixedLater: payAfter(a.bal, a.rate, a.left, a.draw) + payAfter(a.cash, a.loanRate, a.loanTerm, a.draw),
      evenNew: highest(r => swap(r) <= second), evenLine: highest(r => keep(r) <= Math.min(swap(), fixed)),
      stress: [0, 1, 2, 3].map(p => ({ up: p, keep: keep(a.lineRate + p) })) };
  };
  // A lump sum used three ways, plus doing nothing. Cost = interest over the months kept, plus fees.
  // `extra`: pay the lump sum but keep making today's payment. `pay` is today's real payment when earlier extra payments left it above what the balance needs. `recast`: the lender resets the payment on the lower balance, same rate and end date.
  const recast = a => {
    const H = a.hold, b = a.bal - a.lump, now = Math.max(a.pay || 0, pay(a.bal, a.rate, a.left)), i = a.rate / 1200;
    const steps = m => { let x = b, sum = 0, k = 0; while (x > 1e-6 && k < m) { const t = x * i; sum += t; x = Math.max(0, x + t - now); k++; } return { sum, k, x }; };
    const all = steps(a.left), kept = steps(H), low = pay(b, a.rate, a.left), nothing = interest(a.bal, a.rate, a.left, H);
    const refiCost = (r = a.newRate) => interest(b, r, a.term, H) + a.costs, recastCost = interest(b, a.rate, a.left, H) + a.fee;
    return { payNow: now, payRecast: low, payRefi: pay(b, a.newRate, a.term), nothing, recast: recastCost, extra: kept.sum, refi: refiCost(),
      balNothing: bal(a.bal, a.rate, a.left, H), balRecast: bal(b, a.rate, a.left, H), balExtra: kept.x, balRefi: bal(b, a.newRate, a.term, H),
      sooner: a.left - all.k, lifeRecast: interest(b, a.rate, a.left, a.left) + a.fee, lifeExtra: all.sum,
      // The present loan, after the lump sum, paid with the refinance's monthly payment until it is paid off.
      pace: follow([fixedLoan(b, a.rate, a.left)], () => pay(b, a.newRate, a.term), H), target: highest(r => refiCost(r) <= recastCost) };
  };
  // A home purchase month by month. PMI applies while the loan is above 80% of the price; it ends by itself when the original schedule
  // reaches 78%, or just past the halfway point (Homeowners Protection Act). `ask` is the first month the real balance is at 80%.
  const monthly = (a, price) => { const loan = price - a.down, pmi = loan > .8 * price + .005 ? loan * a.pmiRate / 1200 : 0;
    return { loan, pi: pay(loan, a.rate, a.term), tax: price * a.tax / 1200, ins: a.ins / 12, pmi, hoa: a.hoa }; };
  const sum = p => p.pi + p.tax + p.ins + p.pmi + p.hoa;
  const buy = a => {
    const p = monthly(a, a.price), i = a.rate / 1200, years = [];
    let auto = 0, ask = null, b = p.loan, k = 0, interestPaid = 0, pmiPaid = 0;
    if (p.pmi) { auto = Math.ceil(a.term / 2) + 1; for (let m = 1; m <= auto; m++) if (bal(p.loan, a.rate, a.term, m) <= .78 * a.price + 1e-6) { auto = m; break; } }
    while (b > .005 && k < a.term) {
      const t = b * i, cut = Math.min(b, p.pi - t + a.extra), mi = k < auto ? p.pmi : 0; b -= cut; k++;
      if (k % 12 === 1) years.push({ year: years.length + 1, interest: 0, principal: 0, pmi: 0, bal: 0 });
      const y = years[years.length - 1]; y.interest += t; y.principal += cut; y.pmi += mi; y.bal = b < .005 ? 0 : b;
      interestPaid += t; pmiPaid += mi; if (p.pmi && ask === null && b <= .8 * a.price + 1e-6) ask = k;
    }
    const plain = interest(p.loan, a.rate, a.term, a.term), last = Math.min(auto, k);
    return { ...p, total: sum(p), months: k, interest: interestPaid, pmiPaid, years, auto: last, ask, askSaves: p.pmi && ask < last ? p.pmi * (last - ask) : 0,
      sooner: a.term - k, saved: plain - interestPaid };
  };
  // The highest price whose full monthly cost fits the budget, with the same down payment in dollars. null if even the costs alone don't fit.
  const fits = (a, budget) => {
    const ok = x => sum(monthly(a, x)) <= budget; let lo = a.down, hi = 1e10;
    if (!ok(lo)) return null; for (let n = 0; n < 80; n++) { const mid = (lo + hi) / 2; if (ok(mid)) lo = mid; else hi = mid; }
    return lo;
  };
  // Lender's debt-to-income test: the most the full housing payment can be when total monthly debts, the new payment included,
  // may be at most `limit` percent of gross monthly income and, for FHA, the housing payment alone at most `house` percent.
  // null when other debts already use the whole limit.
  const dti = (income, debts, limit, house = 100) => { const room = Math.min(income * limit / 100 - debts, income * house / 100); return room > 0 ? room : null; };
  // FHA's yearly premium in percent of the loan (HUD Handbook 4000.1 of August 12, 2026, Appendix 1.0). `ltv` is loan / price in percent.
  // FHA's yearly premium rate, % a year (HUD Mortgagee Letter 2023-05, Handbook 4000.1 Appendix 1.0). The higher rates apply above the
  // national conforming loan limit, which HUD uses as the threshold: $855,400 for 2027 (FHFA, Nov 24, 2026); it was $832,750 in 2026.
  const FHA_LIMIT = 855400;
  const mip = (loan, ltv, term) => { const big = loan > FHA_LIMIT, over = x => ltv > x + 1e-9;
    return term > 180 ? (big ? .2 : 0) + (over(95) ? .55 : .5) : big ? (over(90) ? .65 : over(78) ? .4 : .15) : over(90) ? .4 : .15; };
  // The highest FHA price for a housing payment: 1.75% up-front premium added to the loan, yearly premium at any down payment. PMI doesn't apply.
  const fitsFha = (a, budget) => {
    const cost = x => { const loan = x - a.down, m = monthly({ ...a, pmiRate: 0 }, x); return m.tax + m.ins + m.hoa + pay(loan * 1.0175, a.rate, a.term) + loan * mip(loan, 100 * loan / x, a.term) / 1200; };
    let lo = a.down, hi = 1e10; if (!(cost(lo) <= budget)) return null;
    for (let n = 0; n < 80; n++) { const mid = (lo + hi) / 2; if (cost(mid) <= budget) lo = mid; else hi = mid; }
    return lo;
  };
  // How long FHA's yearly premium lasts, in months: 11 years when the loan was 90% of the value or less, else the whole term (same table).
  const mipMonths = (loan, ltv, term) => (ltv <= 90 + 1e-9 ? Math.min(132, term) : term);
  // HUD's own monthly premium method (hud.gov "Monthly (Periodic) Mortgage Insurance Premium Calculation"): each year averages 12 balances
  // of the original schedule, worked in cents (year 1: the loan amount and the balances after payments 1-11), times the yearly rate; if
  // the up-front premium was added to the loan, divide by 1 + that factor; then divide by 12. Every step rounds to the cent.
  const cents = x => Math.round((x + Math.sign(x) * 1e-9) * 100) / 100;
  const fhaMip = (loan, rate, term, pct, factor = 0, pi = cents(pay(loan, rate, term))) => {
    const out = []; let b = loan, k = 0;
    for (let y = 0; y < Math.ceil(term / 12); y++) {
      let sum = 0;
      for (let m = 0; m < 12; m++, k++) { sum += Math.max(0, b); if (k < term) b = b + cents(cents(b * rate) / 1200) - pi; }
      out.push(cents(cents(cents(sum / 12 * pct / 100) / (1 + factor)) / 12));
    }
    return out;
  };
  // An FHA purchase: base loan = price - down payment; 1.75% up-front premium, added to the loan or paid at closing; the yearly premium
  // by HUD's method, for as long as HUD's table says. FHA's minimum down payment is 3.5% (credit score 580 or higher).
  const fha = a => {
    const base = a.price * (1 - a.downPct / 100), ltv = 100 * base / a.price, upfront = cents(base * .0175), loan = a.financed ? base + upfront : base;
    const pct = mip(base, ltv, a.term), months = mipMonths(base, ltv, a.term), pi = cents(pay(loan, a.rate, a.term));
    const years = fhaMip(loan, a.rate, a.term, pct, a.financed ? .0175 : 0, pi), monthly = years[0];
    let total = 0; for (let k = 0; k < months; k++) total += years[Math.floor(k / 12)];
    const tax = a.price * a.tax / 1200, ins = a.ins / 12;
    return { base, ltv, upfront, loan, pct, months, pi, monthly, years, totalMip: cents(total), tax, ins, hoa: a.hoa, payment: pi + monthly + tax + ins + a.hoa,
             cash: a.price - base + (a.financed ? 0 : upfront), interest: pi * a.term - loan, above: base > FHA_LIMIT, limit: FHA_LIMIT };
  };
  // VA funding fee, % of the loan (va.gov "VA funding fee and loan closing costs", rates effective April 7, 2023). The down payment tier is
  // a share of the price, as in VA's own example ($10,000 down on $200,000 is 5%). Exempt borrowers (disability compensation, DIC, Purple
  // Heart on active duty) pay none. Cash-out refinance: 2.15% / 3.3%; rate-reduction refinance (IRRRL): 0.5%.
  const vaFee = (downPct, first, exempt) => exempt ? 0 : downPct >= 10 - 1e-9 ? 1.25 : downPct >= 5 - 1e-9 ? 1.5 : first ? 2.15 : 3.3;
  // A VA purchase: no monthly mortgage insurance; the funding fee is the only cost VA lets you add to the loan.
  const va = a => {
    const base = a.price * (1 - a.downPct / 100), pct = vaFee(a.downPct, a.first, a.exempt), fee = cents(base * pct / 100), loan = a.financed ? base + fee : base;
    const pi = cents(pay(loan, a.rate, a.term)), tax = a.price * a.tax / 1200, ins = a.ins / 12;
    return { base, pct, fee, loan, pi, tax, ins, hoa: a.hoa, payment: pi + tax + ins + a.hoa, cash: a.price - base + (a.financed ? 0 : fee), interest: pi * a.term - loan };
  };
  // Discount points: pay `points` % of the loan at closing for rate `with` instead of `rate`. gain(k) is what you are ahead after k payments
  // if you then sell or refinance: payments saved plus the lower balance you owe, minus the price of the points. With `earn` (% a year), the
  // price of the points and each month's saving are grown at that rate, as if invested. `even` is the first month gain >= 0 (null if never);
  // `simple` is the usual cost / payment drop. `fair` is the rate with points at which the points just pay back by `keep` years.
  const points = a => {
    const n = a.term, cost = a.loan * a.points / 100, p0 = pay(a.loan, a.rate, n), p1 = pay(a.loan, a.with, n), drop = p0 - p1, g = 1 + (a.earn || 0) / 1200;
    const walk = (r1, upto, each = () => {}) => { const q1 = pay(a.loan, r1, n), i0 = a.rate / 1200, i1 = r1 / 1200; let b0 = a.loan, b1 = a.loan, saved = 0, grown = cost, out = 0;
      for (let k = 1; k <= upto; k++) { b0 = Math.max(0, b0 * (1 + i0) - p0); b1 = Math.max(0, b1 * (1 + i1) - q1); saved = saved * g + (p0 - q1); grown *= g; out = saved + b0 - b1 - grown; each(k, out); }
      return out; };
    const gain = [-cost]; let even = null; walk(a.with, n, (k, x) => { gain.push(x); if (even === null && x >= -1e-9) even = k; });
    const keep = Math.min(n, Math.round(a.keep * 12));
    let lo = 0, hi = a.rate, fair = null;
    if (cost > 0 && walk(0, keep) > 0) { for (let t = 0; t < 60; t++) { const mid = (lo + hi) / 2; if (walk(mid, keep) >= 0) lo = mid; else hi = mid; } fair = lo; }
    return { cost, p0, p1, drop, simple: drop > 0 ? cost / drop : null, even, gain, keep, atKeep: gain[keep], atEnd: gain[n], fair,
      interest0: p0 * n - a.loan, interest1: p1 * n - a.loan };
  };
  // VA disability. Combined rating by 38 CFR 4.25: ratings in order of severity, each step c + r(100 - c)/100 rounded half up to a whole
  // percent (the value found in Table I; checked against all 684 cells), then rounded once to the nearest 10, with 5 going up. Bilateral
  // factor, 38 CFR 4.26: paired-limb ratings are combined, a tenth of that is added (not combined), and the result is one disability; under
  // 4.26(d) items are left out of the factor when that gives the veteran a higher rating. Pay: VA's table effective December 1, 2026.
  const VA_PAY = {"low":{"10":186.92,"20":369.5},"basic":{"alone":{"30":572.36,"40":824.49,"50":1173.68,"60":1486.68,"70":1873.55,"80":2177.83,"90":2447.34,"100":4080.37},"spouse":{"30":640.36,"40":915.49,"50":1286.68,"60":1622.68,"70":2032.55,"80":2359.83,"90":2651.34,"100":4307.87},"spouse_1parent":{"30":694.36,"40":988.49,"50":1377.68,"60":1731.68,"70":2159.55,"80":2505.83,"90":2815.34,"100":4490.45},"spouse_2parents":{"30":748.36,"40":1061.49,"50":1468.68,"60":1840.68,"70":2286.55,"80":2651.83,"90":2979.34,"100":4673.03},"1parent":{"30":626.36,"40":897.49,"50":1264.68,"60":1595.68,"70":2000.55,"80":2323.83,"90":2611.34,"100":4262.95},"2parents":{"30":680.36,"40":970.49,"50":1355.68,"60":1704.68,"70":2127.55,"80":2469.83,"90":2775.34,"100":4445.53},"child":{"30":617.36,"40":884.49,"50":1249.68,"60":1577.68,"70":1979.55,"80":2298.83,"90":2583.34,"100":4232.51},"spouse_child":{"30":690.36,"40":981.49,"50":1370.68,"60":1722.68,"70":2148.55,"80":2492.83,"90":2801.34,"100":4474.47},"spouse_child_1parent":{"30":744.36,"40":1054.49,"50":1461.68,"60":1831.68,"70":2275.55,"80":2638.83,"90":2965.34,"100":4657.05},"spouse_child_2parents":{"30":798.36,"40":1127.49,"50":1552.68,"60":1940.68,"70":2402.55,"80":2784.83,"90":3129.34,"100":4839.63},"child_1parent":{"30":671.36,"40":957.49,"50":1340.68,"60":1686.68,"70":2106.55,"80":2444.83,"90":2747.34,"100":4415.09},"child_2parents":{"30":725.36,"40":1030.49,"50":1431.68,"60":1795.68,"70":2233.55,"80":2590.83,"90":2911.34,"100":4597.67}},"added":{"spouse_aid_and_attendance":{"30":62.0,"40":83.0,"50":105.0,"60":125.0,"70":146.0,"80":166.0,"90":188.0,"100":208.66},"each_additional_child_under_18":{"30":33.0,"40":45.0,"50":56.0,"60":67.0,"70":79.0,"80":90.0,"90":101.0,"100":113.04},"each_additional_child_18plus_in_school":{"30":109.0,"40":146.0,"50":182.0,"60":219.0,"70":255.0,"80":292.0,"90":328.0,"100":365.14}},"effective":"2026-12-01"};
  const half = x => Math.floor(x + 0.5 + 1e-9);
  const vaChain = list => list.slice().sort((a, b) => b - a).reduce((c, r, k) => k ? half(c + r * (100 - c) / 100) : r, 0);
  const vaCombine = (ratings, paired = []) => {
    const items = ratings.map((r, k) => ({ r, pair: !!paired[k] })).filter(x => x.r > 0), pairs = items.filter(x => x.pair), rest = items.filter(x => !x.pair);
    const run = group => { let list = rest.map(x => x.r).concat(pairs.filter(x => !group.includes(x)).map(x => x.r)), bil = null;
      if (group.length >= 2) { const c = vaChain(group.map(x => x.r)); bil = { combined: c, value: half(c * 1.1) }; list = list.concat([bil.value]); }
      const exact = list.length ? vaChain(list) : 0;
      return { exact, rating: Math.min(100, Math.floor((exact + 5) / 10) * 10), bilateral: bil, order: list.slice().sort((a, b) => b - a), leftOut: group.length >= 2 ? pairs.length - group.length : 0 }; };
    let best = run(pairs);
    for (let mask = 0; mask < (1 << pairs.length); mask++) {          // 4.26(d): the grouping most favorable to the veteran
      const g = pairs.filter((_, k) => mask & (1 << k)); if (g.length === 1) continue;
      const t = run(g); if (t.rating > best.rating || (t.rating === best.rating && t.exact > best.exact)) best = t; }
    return best;
  };
  // a = {spouse, aa (spouse receives Aid and Attendance), parents 0-2, under18, school (18-23 in school)}. VA's basic rate with a child
  // already pays for one child; each further child adds its own amount. VA's page prices that first child only as a child under 18, so a
  // first child who is in school is flagged as an approximation.
  const vaPay = (rating, a) => {
    if (rating < 10) return { pay: 0 };
    if (rating < 30) return { pay: VA_PAY.low[rating], flat: true };
    const kids = a.under18 + a.school, row = [a.spouse ? 'spouse' : '', kids ? 'child' : '', a.parents ? a.parents + (a.parents > 1 ? 'parents' : 'parent') : ''].filter(Boolean).join('_') || 'alone';
    const base = VA_PAY.basic[row][rating], moreUnder = Math.max(0, a.under18 - 1), moreSchool = a.under18 ? a.school : Math.max(0, a.school - 1), add = VA_PAY.added;
    const pay = base + moreUnder * add.each_additional_child_under_18[rating] + moreSchool * add.each_additional_child_18plus_in_school[rating] + (a.spouse && a.aa ? add.spouse_aid_and_attendance[rating] : 0);
    return { pay: Math.round(pay * 100) / 100, base, row, moreUnder, moreSchool, schoolFirst: !a.under18 && a.school > 0 };
  };
  // Rent or buy, month by month. Both start with the same cash; whoever pays less in a month invests the difference in an own account.
  // years[y-1] holds both people's wealth if they stop after y years: the buyer sells, pays off the loan and keeps the rest.
  const rentbuy = a => {
    const loan = a.price - a.down, n = a.term, p = pay(loan, a.rate, n), cash = a.down + a.price * a.closeBuy / 100, grow = (1 + a.invest / 100) ** (1 / 12), years = [];
    const pmi = loan > .8 * a.price + .005 ? loan * a.pmiRate / 1200 : 0; let auto = 0;
    if (pmi) { auto = Math.ceil(n / 2); for (let m = 1; m <= auto; m++) if (bal(loan, a.rate, n, m) <= .78 * a.price + 1e-6) { auto = m; break; } }
    let own = 0, rentAcc = cash, first = null;
    for (let k = 1; k <= a.upto * 12; k++) {
      const y = Math.ceil(k / 12), up = (1 + a.growth / 100) ** (y - 1);
      const cost = (k <= n ? p : 0) + (k <= auto ? pmi : 0) + a.price * up * (a.tax + a.upkeep) / 1200 + a.ins / 12 + a.hoa, rent = a.rent * (1 + a.rentUp / 100) ** (y - 1) + a.rentIns / 12;
      if (!first) first = { own: cost, rent };
      own = own * grow + Math.max(0, rent - cost); rentAcc = rentAcc * grow + Math.max(0, cost - rent);
      if (k % 12 === 0) { const v = a.price * (1 + a.growth / 100) ** y; years.push({ buy: v * (1 - a.sell / 100) - bal(loan, a.rate, n, k) + own, rent: rentAcc }); }
    }
    return { loan, cash, first, years };
  };
  // The answer for a stay of `stay` years, the first year from which buying stays ahead, and the rent at which both come out the same.
  const rentorbuy = a => {
    const r = rentbuy({ ...a, upto: 30 }), at = r.years[a.stay - 1], lead = x => { const y = rentbuy({ ...a, rent: x, upto: a.stay }).years[a.stay - 1]; return y.buy - y.rent; };
    let even = null; for (let y = 30; y >= 1 && r.years[y - 1].buy >= r.years[y - 1].rent; y--) even = y;
    let same = null, lo = 0, hi = a.price; if (lead(0) < 0 && lead(hi) > 0) { for (let k = 0; k < 50; k++) { const mid = (lo + hi) / 2; if (lead(mid) < 0) lo = mid; else hi = mid; } same = hi; }
    return { ...r, buy: at.buy, rentWealth: at.rent, lead: at.buy - at.rent, even, same };
  };
  // Adjustable-rate mortgage against a fixed one. The ARM keeps `start` for `lock` months, then can change every `every` months: by at most
  // `first` points the first time and `later` points after that, and never above `start` + `life`. Each change re-spreads the balance over the months left.
  // `guess` is where the rate heads after the fixed period (index + margin). Worst case: it rises as fast as the caps allow. Cost = interest + fees.
  const arm = a => {
    const n = a.term, most = a.start + a.life, payFixed = pay(a.loan, a.fixedRate, n), fixed = m => interest(a.loan, a.fixedRate, n, m) + a.fixedCosts;
    const walk = (target, upto, each = () => {}) => {
      let b = a.loan, r = a.start, p = pay(b, r, n), sum = a.armCosts, top = p, topAt = 1, high = r;
      for (let k = 1; k <= upto; k++) {
        if (k > a.lock && (k - a.lock - 1) % a.every === 0) {
          const cap = k === a.lock + 1 ? a.first : a.later, to = Math.max(0, Math.min(r + cap, most, Math.max(r - cap, target)));
          if (to !== r) { r = to; p = pay(b, r, n - k + 1); if (p > top + 1e-6) { top = p; topAt = k; } high = Math.max(high, r); }
        }
        const i = b * r / 1200; sum += i; b += i - p; each(k, fixed(k) - sum);
      }
      return { saves: fixed(upto) - sum, top, topAt, high, last: r, bal: Math.max(0, b) };
    };
    let even = a.armCosts <= a.fixedCosts ? 0 : null, safe = null, ahead = a.fixedCosts - a.armCosts;                        // worst case: ahead from month `even`, up to and including month `safe`
    const life = walk(Infinity, n, (k, s) => { ahead = Math.max(ahead, s); if (even === null) { if (s >= -1e-6) even = k; } else if (safe === null && s < -1e-6) safe = k - 1; });
    const worst = walk(Infinity, a.hold), guess = walk(a.guess, a.hold), same = walk(a.start, a.hold);
    // The highest later rate at which the ARM still costs no more over the stay. null when no change falls inside the stay, or when no rate works.
    const tip = a.hold <= a.lock || worst.saves >= 0 ? null : highest(r => walk(r, a.hold).saves >= 0);
    return { payFixed, payStart: pay(a.loan, a.start, n), worst, guess, same, peak: life.top, peakAt: life.topAt, peakRate: life.high, even, safe, ahead, tip, balFixed: bal(a.loan, a.fixedRate, n, a.hold) };
  };
  // When PMI ends on a conventional loan (Homeowners Protection Act, 12 U.S.C. 4902; same loops as buy()). Months count payments made.
  // ask: the borrower may ask in writing once the balance is first scheduled to reach 80% of the original value; askExtra: the month
  // the real balance gets there with extra payments; auto: it ends by itself when the scheduled balance reaches 78%, or after the
  // payment at the loan's midpoint if that comes first. Extra payments don't move auto: the law counts the original schedule.
  // a: { value, loan, rate, term (months), extra ($ a month), pmi ($ a month), paid (payments made so far) }
  const pmiEnd = a => {
    const p = pay(a.loan, a.rate, a.term), i = a.rate / 1200, mid = Math.ceil(a.term / 2) + 1;   // the law: the first of the month after the midpoint, so payment 180 of 360 is the last charged
    if (a.loan <= .8 * a.value + 1e-6) return { pay: p, none: true, ask: 0, askExtra: 0, auto: 0, mid, balNow: bal(a.loan, a.rate, a.term, a.paid), saves: 0, lump: 0, months: a.term };
    let ask = null, auto = mid, askExtra = null, b = a.loan, k = 0, balNow = a.loan;
    for (let m = 1; m <= a.term && ask === null; m++) if (bal(a.loan, a.rate, a.term, m) <= .8 * a.value + 1e-6) ask = m;
    for (let m = 1; m <= mid; m++) if (bal(a.loan, a.rate, a.term, m) <= .78 * a.value + 1e-6) { auto = m; break; }
    while (b > .005) { const cut = Math.min(b, p - b * i + a.extra); b -= cut; k++; if (askExtra === null && b <= .8 * a.value + 1e-6) askExtra = k; if (k === a.paid) balNow = b; }
    if (a.paid >= k) balNow = 0;
    askExtra = Math.min(askExtra, ask); auto = Math.min(auto, k); const first = Math.min(askExtra, auto);   // nothing to charge once it's paid off
    return { pay: p, none: false, ask, askExtra, auto, mid, balNow, saves: askExtra < auto ? a.pmi * (auto - askExtra) : 0, total: a.pmi * (auto - 1),   // charged with payments 1..auto-1, as in buy()
      lump: Math.max(0, balNow - .8 * a.value), months: k, first };
  };
  return { arm, pmiEnd, pay, bal, interest, line, refi, equity, recast, buy, fits, dti, mip, mipMonths, fhaMip, fha, vaFee, va, points, vaCombine, vaPay, VA_PAY, fitsFha, rentbuy, rentorbuy };
})();
if (typeof module !== 'undefined') module.exports = Refi;
