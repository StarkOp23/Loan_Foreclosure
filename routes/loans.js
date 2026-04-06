const express = require('express');
const router = express.Router();
const LoanStore = require('../store/LoanStore');
const LoanEngine = require('../engine/LoanEngine');
const { validateLoanCreate } = require('../middleware/validators');

/**
 * GET /api/v1/loans
 * List all loans (optionally filtered by customerId)
 */
router.get('/', (req, res) => {
  const { customerId, status } = req.query;
  let loans = LoanStore.getAllLoans(customerId);

  if (status) {
    loans = loans.filter(l => l.status === status.toUpperCase());
  }

  res.json({
    requestId: req.requestId,
    count: loans.length,
    loans: loans.map(l => ({
      loanId: l.loanId,
      customerName: l.customerName,
      loanAccountNumber: l.loanAccountNumber,
      loanType: l.loanType,
      principal: l.principal,
      annualInterestRate: l.annualInterestRate,
      tenureMonths: l.tenureMonths,
      disbursementDate: l.disbursementDate,
      status: l.status
    }))
  });
});

/**
 * POST /api/v1/loans
 * Create a new loan
 */
router.post('/', validateLoanCreate, (req, res) => {
  const { loan, schedule } = LoanStore.createLoan(req.body);
  const emi = LoanEngine.calculateEMI(loan.principal, loan.annualInterestRate, loan.tenureMonths);

  res.status(201).json({
    requestId: req.requestId,
    message: 'Loan created successfully',
    loan,
    emi: parseFloat(emi.toFixed(2)),
    firstEMIDate: schedule[0]?.dueDate,
    lastEMIDate: schedule[schedule.length - 1]?.dueDate,
    totalInstallments: schedule.length
  });
});

/**
 * GET /api/v1/loans/:loanId
 * Get full loan details with real-time summary
 */
router.get('/:loanId', (req, res) => {
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found', loanId: req.params.loanId });

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const summary = LoanEngine.getLoanSummary(loan, schedule);

  res.json({
    requestId: req.requestId,
    ...summary
  });
});

/**
 * GET /api/v1/loans/account/:accountNumber
 * Look up loan by loan account number or bank account number
 */
router.get('/account/:accountNumber', (req, res) => {
  const loan = LoanStore.getLoanByAccountNumber(req.params.accountNumber);
  if (!loan) return res.status(404).json({ error: 'No loan found for account number', accountNumber: req.params.accountNumber });

  const schedule = LoanStore.getSchedule(loan.loanId);
  const summary = LoanEngine.getLoanSummary(loan, schedule);

  res.json({
    requestId: req.requestId,
    ...summary
  });
});

/**
 * GET /api/v1/loans/:loanId/amortization
 * Full amortization schedule
 */
router.get('/:loanId/amortization', (req, res) => {
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });

  const schedule = LoanStore.getSchedule(req.params.loanId);

  const totalInterest = schedule.reduce((s, i) => s + i.interestComponent, 0);
  const totalPrincipal = schedule.reduce((s, i) => s + i.principalComponent, 0);
  const totalPayable = schedule.reduce((s, i) => s + i.emi, 0);

  res.json({
    requestId: req.requestId,
    loanId: loan.loanId,
    loanAccountNumber: loan.loanAccountNumber,
    principal: loan.principal,
    annualInterestRate: loan.annualInterestRate,
    emi: LoanEngine.calculateEMI(loan.principal, loan.annualInterestRate, loan.tenureMonths),
    summary: {
      totalPrincipal: parseFloat(totalPrincipal.toFixed(2)),
      totalInterest: parseFloat(totalInterest.toFixed(2)),
      totalPayable: parseFloat(totalPayable.toFixed(2))
    },
    schedule
  });
});

/**
 * PATCH /api/v1/loans/:loanId/emi/:installmentNo/pay
 * Mark an EMI as paid
 */
router.patch('/:loanId/emi/:installmentNo/pay', (req, res) => {
  const { loanId, installmentNo } = req.params;
  const { paidAmount } = req.body;

  const loan = LoanStore.getLoan(loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });

  const updated = LoanStore.updateEMIStatus(loanId, parseInt(installmentNo), 'PAID', paidAmount);
  if (!updated) return res.status(404).json({ error: 'Installment not found' });

  res.json({
    requestId: req.requestId,
    message: 'EMI marked as paid',
    installment: updated
  });
});

module.exports = router;
