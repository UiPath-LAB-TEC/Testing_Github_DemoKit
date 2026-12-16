// Version 3.0 loan rules (made-up demo rules, not real lending policy)
//   Approved when the applicant is 18 or older, the amount is up to $100,000,
//   and the yearly repayment is no more than 40% of yearly income.
//   Rate by term: up to 3 years 6.5%, up to 5 years 7.5%, 10 years 8.5% (new in 3.0).
//   New in 3.0: loan purpose, and the result shows the rate and monthly payment.
const MAX_AMOUNT = 100000;

const rateForTerm = term => term <= 3 ? 6.5 : term <= 5 ? 7.5 : 8.5;
const monthlyPayment = (amount, rate, term) =>
  (amount * (rate / 1200)) / (1 - Math.pow(1 + rate / 1200, -term * 12));

function decideLoan({ amount, term, income, age }) {
  if (age < 18) return { approved: false, reason: 'Applicant must be 18 or older' };
  if (amount > MAX_AMOUNT) return { approved: false, reason: 'Amount is above the $100,000 limit' };
  const monthly = monthlyPayment(amount, rateForTerm(term), term);
  if (monthly * 12 > income * 0.4) return { approved: false, reason: 'Repayments are more than 40% of income' };
  return { approved: true, reason: 'Meets all loan rules', rate: rateForTerm(term), monthly };
}

// Reads and checks the form; returns the loan, or null when a field is wrong.
function submitApplication() {
  const amount = +value('amount'), term = +value('term'), income = +value('income'), age = +value('age');
  const purpose = value('purpose') || 'Not given';
  let bad = setErr('amount', !(amount > 0));
  bad = setErr('term', !term) || bad;
  bad = setErr('income', value('income') === '' || !(income >= 0)) || bad;
  bad = setErr('age', !(age > 0)) || bad;
  if (bad) return null;
  return { id: 'L' + Date.now().toString(36).toUpperCase(), amount, term, income, age, purpose, ...decideLoan({ amount, term, income, age }) };
}

function resultRows(l) {
  const rows = [['Loan ID', l.id, 'id'], ['Amount', money(l.amount), 'amount'], ['Term', l.term + ' years', 'term'],
                ['Purpose', l.purpose, 'purpose'], ['Yearly income', money(l.income), 'income'], ['Age', l.age, 'age']];
  if (l.approved) rows.push(['Interest rate', l.rate + '%', 'rate'], ['Monthly payment', money(l.monthly), 'monthly']);
  return rows.concat([['Reason', l.reason, 'reason']]);
}
