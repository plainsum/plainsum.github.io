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
if (typeof Refi === 'undefined' && typeof require === 'function') globalThis.Refi = require('./engine.js');   // the shared loan engine
// USDA home loan from a private lender (single family housing section 502), on top of the shared loan engine. 7 CFR 3555.107(g): the up-front fee is a percentage of the principal obligation, so a fee added to the loan is
// charged on itself (loan / 0.99). 3555.107(h): the annual fee is a percentage of each year's average scheduled unpaid balance, for the life of the loan. Fiscal year 2027: 1% and 0.35%.
// 3555.151(h): payment with fees at most 29% of repayment income, all debts at most 41%. Terms: 30 years, fixed (3555.104).
const Usda = (() => {
  const UP = 1, YEARLY = .35, N = 360, cents = x => Math.round(x * 100 + 1e-7) / 100;
  const loan = a => {
    const base = a.price * (1 - a.downPct / 100), owed = a.financed ? base / (1 - UP / 100) : base, fee = cents(owed * UP / 100), pi = Refi.pay(owed, a.rate, N), years = [];
    for (let y = 0; y < 30; y++) { let sum = 0; for (let m = 0; m < 12; m++) sum += Refi.bal(owed, a.rate, N, y * 12 + m); years.push(sum / 12 * YEARLY / 1200); }
    const tax = a.price * a.tax / 1200, ins = a.ins / 12, payment = pi + years[0] + tax + ins + a.hoa, byHome = payment / .29, byDebt = (payment + a.debts) / .41;
    return { base, loan: owed, fee, pi, years, monthly: years[0], totalFee: years.reduce((t, x) => t + 12 * x, 0), other: tax + ins + a.hoa, payment, cash: a.price - base + (a.financed ? 0 : fee),
      income: 12 * Math.max(byHome, byDebt), debtBinds: byDebt > byHome };
  };
  return { loan, UP, YEARLY };
})();
if (typeof module !== 'undefined') module.exports = Usda;
