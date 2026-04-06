const express = require('express');
const router = express.Router();
const LoanEngine = require('../engine/LoanEngine');
const LoanStore = require('../store/LoanStore');

/**
 * GET /api/v1/statement/:loanId/annual
 * Annual statement (for tax purposes / IT returns)
 */
router.get('/:loanId/annual', (req, res) => {
  const year = parseInt(req.query.year) || new Date().getFullYear();
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });

  const schedule = LoanStore.getSchedule(req.params.loanId);

  // Financial year: April to March
  const fyStart = new Date(`${year - 1}-04-01`);
  const fyEnd = new Date(`${year}-03-31`);

  const fyInstallments = schedule.filter(inst => {
    const d = new Date(inst.dueDate);
    return d >= fyStart && d <= fyEnd;
  });

  const paidInFY = fyInstallments.filter(i => i.status === 'PAID');
  const principalPaidFY = parseFloat(paidInFY.reduce((s, i) => s + i.principalComponent, 0).toFixed(2));
  const interestPaidFY = parseFloat(paidInFY.reduce((s, i) => s + i.interestComponent, 0).toFixed(2));

  res.json({
    requestId: req.requestId,
    statementType: 'ANNUAL_LOAN_STATEMENT',
    financialYear: `FY ${year - 1}-${String(year).slice(-2)}`,
    loanId: loan.loanId,
    customerName: loan.customerName,
    loanAccountNumber: loan.loanAccountNumber,
    loanType: loan.loanType,
    bankName: loan.bankName,
    period: {
      from: fyStart.toISOString().split('T')[0],
      to: fyEnd.toISOString().split('T')[0]
    },
    summary: {
      openingBalance: fyInstallments.length > 0 ? fyInstallments[0].openingBalance : 0,
      closingBalance: paidInFY.length > 0 ? paidInFY[paidInFY.length - 1].closingBalance : 0,
      totalEMIsPaid: paidInFY.length,
      principalRepaid: principalPaidFY,
      interestPaid: interestPaidFY,
      totalPaid: parseFloat((principalPaidFY + interestPaidFY).toFixed(2))
    },
    taxBenefits: {
      section80C: {
        eligibleAmount: Math.min(principalPaidFY, 150000),
        note: 'Principal repayment eligible under Sec 80C (max ₹1,50,000)'
      },
      section24b: {
        eligibleAmount: loan.loanType === 'HOME_LOAN' ? Math.min(interestPaidFY, 200000) : 0,
        note: 'Home loan interest deduction under Sec 24(b) (max ₹2,00,000 self-occupied)'
      }
    },
    installmentDetails: fyInstallments
  });
});

/**
 * GET /api/v1/statement/:loanId/outstanding
 * Current outstanding statement
 */
router.get('/:loanId/outstanding', (req, res) => {
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const today = new Date();
  const summary = LoanEngine.getLoanSummary(loan, schedule, today);
  const foreclosure = LoanEngine.calculateForeclosure(loan, schedule, today);
  const { penalties, totalPenalty } = LoanEngine.calculatePenalty(loan, schedule, today);

  res.json({
    requestId: req.requestId,
    statementType: 'OUTSTANDING_BALANCE_STATEMENT',
    asOfDate: today.toISOString().split('T')[0],
    loanId: loan.loanId,
    customerName: loan.customerName,
    bankAccountNumber: loan.bankAccountNumber,
    loanAccountNumber: loan.loanAccountNumber,
    outstandingPrincipal: summary.outstandingPrincipal,
    accruedInterest: foreclosure.accruedInterestTillDate,
    penaltyCharges: totalPenalty,
    totalOutstanding: parseFloat(
      (summary.outstandingPrincipal + foreclosure.accruedInterestTillDate + totalPenalty).toFixed(2)
    ),
    foreclosureAmount: foreclosure.totalForeclosureAmount,
    remainingInstallments: summary.installmentsSummary.pending,
    estimatedClosureDate: summary.estimatedClosureDate,
    penaltyBreakdown: penalties
  });
});

/**
 * GET /api/v1/statement/:loanId/interest-certificate
 * Interest certificate for a specific year
 */
router.get('/:loanId/interest-certificate', (req, res) => {
  const year = parseInt(req.query.year) || new Date().getFullYear();
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const fyStart = new Date(`${year - 1}-04-01`);
  const fyEnd = new Date(`${year}-03-31`);

  const paidInFY = schedule.filter(inst =>
    inst.status === 'PAID' &&
    new Date(inst.dueDate) >= fyStart &&
    new Date(inst.dueDate) <= fyEnd
  );

  const totalInterest = parseFloat(paidInFY.reduce((s, i) => s + i.interestComponent, 0).toFixed(2));

  res.json({
    requestId: req.requestId,
    documentType: 'INTEREST_CERTIFICATE',
    certificateNumber: `IC-${loan.loanId}-FY${year}`,
    issueDate: new Date().toISOString().split('T')[0],
    financialYear: `FY ${year - 1}-${String(year).slice(-2)}`,
    borrowerDetails: {
      name: loan.customerName,
      panNumber: loan.panNumber,
      contactPhone: loan.contactPhone,
      contactEmail: loan.contactEmail
    },
    loanDetails: {
      loanAccountNumber: loan.loanAccountNumber,
      loanType: loan.loanType,
      disbursementDate: loan.disbursementDate,
      originalLoanAmount: loan.principal
    },
    interestStatement: {
      totalInterestPaid: totalInterest,
      noOfInstallments: paidInFY.length,
      monthlyBreakdown: paidInFY.map(i => ({
        month: i.dueDate.slice(0, 7),
        interestComponent: i.interestComponent
      }))
    },
    note: 'This certificate is generated for income tax purposes.'
  });
});

module.exports = router;
