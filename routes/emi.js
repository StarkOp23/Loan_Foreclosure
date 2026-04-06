const express = require('express');
const router = express.Router();
const LoanEngine = require('../engine/LoanEngine');
const LoanStore = require('../store/LoanStore');

/**
 * POST /api/v1/emi/calculate
 * Pure EMI calculator — no loan needed
 */
router.post('/calculate', (req, res) => {
  const { principal, annualInterestRate, tenureMonths } = req.body;

  if (!principal || !annualInterestRate || !tenureMonths) {
    return res.status(400).json({ error: 'principal, annualInterestRate, tenureMonths are required' });
  }

  const emi = LoanEngine.calculateEMI(principal, annualInterestRate, tenureMonths);
  const totalPayable = parseFloat((emi * tenureMonths).toFixed(2));
  const totalInterest = parseFloat((totalPayable - principal).toFixed(2));

  res.json({
    requestId: req.requestId,
    principal,
    annualInterestRate: `${annualInterestRate}%`,
    tenureMonths,
    tenureYears: parseFloat((tenureMonths / 12).toFixed(1)),
    monthlyEMI: parseFloat(emi.toFixed(2)),
    totalPayable,
    totalInterest,
    interestToLoanRatio: `${((totalInterest / principal) * 100).toFixed(2)}%`
  });
});

/**
 * GET /api/v1/emi/:loanId/upcoming
 * List upcoming EMIs for a loan (default next 6)
 */
router.get('/:loanId/upcoming', (req, res) => {
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const count = parseInt(req.query.count) || 6;
  const today = new Date();

  const upcoming = schedule
    .filter(i => i.status === 'PENDING' && new Date(i.dueDate) >= today)
    .slice(0, count);

  const overdue = schedule.filter(i => i.status === 'PENDING' && new Date(i.dueDate) < today);

  res.json({
    requestId: req.requestId,
    loanId: loan.loanId,
    loanAccountNumber: loan.loanAccountNumber,
    overdueCount: overdue.length,
    overdueAmount: parseFloat(overdue.reduce((s, i) => s + i.emi, 0).toFixed(2)),
    upcomingEMIs: upcoming
  });
});

/**
 * GET /api/v1/emi/:loanId/history
 * Paid EMI history
 */
router.get('/:loanId/history', (req, res) => {
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const paid = schedule.filter(i => i.status === 'PAID');

  const totalPaidPrincipal = parseFloat(paid.reduce((s, i) => s + i.principalComponent, 0).toFixed(2));
  const totalPaidInterest = parseFloat(paid.reduce((s, i) => s + i.interestComponent, 0).toFixed(2));

  res.json({
    requestId: req.requestId,
    loanId: loan.loanId,
    loanAccountNumber: loan.loanAccountNumber,
    paidInstallments: paid.length,
    totalPaidPrincipal,
    totalPaidInterest,
    totalPaid: parseFloat((totalPaidPrincipal + totalPaidInterest).toFixed(2)),
    history: paid
  });
});

/**
 * GET /api/v1/emi/:loanId/overdue
 * Overdue EMI details with penalty
 */
router.get('/:loanId/overdue', (req, res) => {
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const today = new Date();

  const overdue = schedule.filter(i => i.status === 'PENDING' && new Date(i.dueDate) < today);
  const { penalties, totalPenalty } = LoanEngine.calculatePenalty(loan, schedule, today);

  const totalOverdueEMI = parseFloat(overdue.reduce((s, i) => s + i.emi, 0).toFixed(2));

  res.json({
    requestId: req.requestId,
    loanId: loan.loanId,
    loanAccountNumber: loan.loanAccountNumber,
    overdueInstallments: overdue.length,
    totalOverdueEMI,
    totalPenalty,
    totalAmountDue: parseFloat((totalOverdueEMI + totalPenalty).toFixed(2)),
    penaltyRate: `${loan.penaltyRatePerAnnum}% p.a.`,
    breakdown: penalties,
    overdueInstallmentDetails: overdue.map(i => ({
      ...i,
      daysOverdue: Math.floor((today - new Date(i.dueDate)) / (1000 * 60 * 60 * 24))
    }))
  });
});

module.exports = router;
