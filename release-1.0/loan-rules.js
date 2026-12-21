// Version 1.0 loan rules (made-up demo rules, not real lending policy)
//   Approved when the applicant is 18 or older and the amount is up to $100,000.
const MAX_AMOUNT = 100000;

function decideLoan({ amount, age }) {
  if (age < 18) return { approved: false, reason: 'Applicant must be 18 or older' };
  if (amount > MAX_AMOUNT) return { approved: false, reason: 'Amount is above the $100,000 limit' };
  return { approved: true, reason: 'Meets all loan rules' };
}

// Reads and checks the form; returns the loan, or null when a field is wrong.
function submitApplication() {
  const amount = +value('amount'), term = +value('term'), age = +value('age');
  let bad = setErr('amount', !(amount > 0));
  bad = setErr('term', !term) || bad;
  bad = setErr('age', !(age > 0)) || bad;
  if (bad) return null;
  return { id: 'L' + Date.now().toString(36).toUpperCase(), amount, term, age, ...decideLoan({ amount, age }) };
}

function resultRows(l) {
  return [['Loan ID', l.id, 'id'], ['Amount', money(l.amount), 'amount'], ['Term', l.term + ' years', 'term'],
          ['Age', l.age, 'age'], ['Reason', l.reason, 'reason']];
}
