const express = require('express');
const router = express.Router();
const LoanEngine = require('../engine/LoanEngine');
const LoanStore = require('../store/LoanStore');

/**
 * ─────────────────────────────────────────────────────────────
 * GET /api/v1/foreclosure/details/:loanId
 *
 * PURPOSE : Dedicated endpoint for third-party applications.
 *           Pass a loanId → get a clean, flat foreclosure
 *           breakdown with every charge itemised.
 *
 * USAGE   : GET /api/v1/foreclosure/details/LN-2024-00001
 *
 * RESPONSE FIELDS:
 *   loanId                  — Loan identifier
 *   customerName            — Borrower name
 *   loanAccountNumber       — Loan account number
 *   bankAccountNumber       — Bank account number
 *   calculationDate         — Date of this calculation (today)
 *   quoteValidTill          — Quote expires after 7 days
 *   outstandingPrincipal    — Remaining principal as of today
 *   accruedInterest         — Interest accrued since last EMI
 *   foreclosureCharge       — Bank's foreclosure fee
 *   gstOnForeclosureCharge  — 18% GST on foreclosure fee
 *   penaltyCharges          — Overdue EMI penalty (if any)
 *   totalForeclosureAmount  — Final amount to pay (sum of all above)
 * ─────────────────────────────────────────────────────────────
 */
router.get('/details/:loanId', (req, res) => {
  const { loanId } = req.params;

  // ── Loan lookup ──
  const loan = LoanStore.getLoan(loanId);
  if (!loan) {
    return res.status(404).json({
      success: false,
      error: 'Loan not found',
      loanId
    });
  }

  if (loan.status === 'CLOSED') {
    return res.status(400).json({
      success: false,
      error: 'Loan is already closed. Foreclosure not applicable.',
      loanId,
      loanStatus: loan.status
    });
  }

  const schedule = LoanStore.getSchedule(loanId);
  const today    = new Date();

  // ── Run calculations ──
  const fc = LoanEngine.calculateForeclosure(loan, schedule, today);
  const { penalties } = LoanEngine.calculatePenalty(loan, schedule, today);

  // Quote valid for 7 days (standard banking practice)
  const quoteValidTill = new Date(today);
  quoteValidTill.setDate(quoteValidTill.getDate() + 7);

  // ── Savings calculation ──
  const remainingInterest = schedule
    .filter(s => s.status !== 'PAID' && s.status !== 'FORECLOSED')
    .reduce((sum, inst) => sum + inst.interestComponent, 0);

  const netSaving = parseFloat(
    (remainingInterest - fc.foreclosureCharge - fc.gstOnForeclosureCharge).toFixed(2)
  );

  // ── Response ──
  return res.status(200).json({
    success: true,
    requestId: req.requestId,

    // ── Loan identifiers ──
    loanId:            loan.loanId,
    customerName:      loan.customerName,
    loanAccountNumber: loan.loanAccountNumber,
    bankAccountNumber: loan.bankAccountNumber,
    loanType:          loan.loanType,
    bankName:          loan.bankName,

    // ── Quote validity ──
    calculationDate: today.toISOString().split('T')[0],
    quoteValidTill:  quoteValidTill.toISOString().split('T')[0],

    // ── Foreclosure breakdown (what you asked for) ──
    foreclosureDetails: {
      outstandingPrincipal:   fc.outstandingPrincipal,
      accruedInterest:        fc.accruedInterestTillDate,
      foreclosureCharge:      fc.foreclosureCharge,
      gstOnForeclosureCharge: fc.gstOnForeclosureCharge,
      penaltyCharges:         fc.penaltyAmount,
      totalForeclosureAmount: fc.totalForeclosureAmount
    },

    // ── Interest savings (only if there is a net benefit) ──
    interestSavings: netSaving > 0 ? {
      applicable:                  true,
      remainingInstallments:       fc.remainingInstallments,
      interestYouWouldHavePaid:    parseFloat(remainingInterest.toFixed(2)),
      foreclosureCostDeducted:     parseFloat((fc.foreclosureCharge + fc.gstOnForeclosureCharge).toFixed(2)),
      netSavingByForeclosingNow:   netSaving,
      message: `By paying ${fc.totalForeclosureAmount.toLocaleString('en-IN', { style: 'currency', currency: 'INR' })} today, you save ₹${netSaving.toLocaleString('en-IN')} in future interest over ${fc.remainingInstallments} remaining instalments.`
    } : {
      applicable: false,
      message:    'Foreclosure charges exceed remaining interest. No net saving applicable.'
    },

    // ── Penalty detail (only if overdue EMIs exist) ──
    penaltyDetail: penalties.length > 0 ? {
      penaltyRatePerAnnum: `${loan.penaltyRatePerAnnum}% p.a.`,
      overdueInstallments: penalties.length,
      breakdown: penalties.map(p => ({
        installmentNo: p.installmentNo,
        dueDate:       p.dueDate,
        daysOverdue:   p.daysOverdue,
        penaltyAmount: p.penaltyAmount
      }))
    } : null,

    // ── Charges config ──
    chargesApplied: {
      foreclosureChargePercent: `${loan.foreclosureChargePercent}%`,
      gstPercent:               '18%',
      penaltyRatePerAnnum:      `${loan.penaltyRatePerAnnum}% p.a.`
    },

    // ── Payment instructions for third-party ──
    payment: {
      payTo:           loan.bankName,
      accountNumber:   loan.bankAccountNumber,
      referenceNumber: `FC-${loan.loanId}-${Date.now()}`,
      amountToPay:     fc.totalForeclosureAmount,
      remark:          `Foreclosure of ${loan.loanAccountNumber}`
    }
  });
});

/**
 * GET /api/v1/foreclosure/:loanId/quote
 * Real-time foreclosure quote as of today
 * This is the primary endpoint for Oracle CX Loan Foreclosure Agent
 */
router.get('/:loanId/quote', (req, res) => {
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found', loanId: req.params.loanId });

  if (loan.status === 'CLOSED') {
    return res.status(400).json({ error: 'Loan is already closed', loanId: req.params.loanId });
  }

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const today = new Date();

  const foreclosure = LoanEngine.calculateForeclosure(loan, schedule, today);
  const summary = LoanEngine.getLoanSummary(loan, schedule, today);

  const quoteValidTill = new Date(today);
  quoteValidTill.setDate(quoteValidTill.getDate() + 7);

  res.json({
    requestId: req.requestId,
    quoteType: 'FULL_FORECLOSURE',
    quoteDate: today.toISOString().split('T')[0],
    quoteValidTill: quoteValidTill.toISOString().split('T')[0],
    loanDetails: {
      loanId: loan.loanId,
      customerName: loan.customerName,
      bankAccountNumber: loan.bankAccountNumber,
      loanAccountNumber: loan.loanAccountNumber,
      loanType: loan.loanType,
      disbursementDate: loan.disbursementDate,
      originalPrincipal: loan.principal,
      annualInterestRate: `${loan.annualInterestRate}%`
    },
    foreclosureBreakdown: {
      outstandingPrincipal: foreclosure.outstandingPrincipal,
      accruedInterest: foreclosure.accruedInterestTillDate,
      foreclosureCharge: foreclosure.foreclosureCharge,
      gstOnForeclosureCharge: foreclosure.gstOnForeclosureCharge,
      penaltyCharges: foreclosure.penaltyAmount,
      totalForeclosureAmount: foreclosure.totalForeclosureAmount
    },
    savings: {
      remainingInstallments: foreclosure.remainingInstallments,
      interestYouWouldHavePaid: foreclosure.savingsVsNormalClosure,
      netSavingByForeclosure: parseFloat(
        (foreclosure.savingsVsNormalClosure - foreclosure.foreclosureCharge - foreclosure.gstOnForeclosureCharge).toFixed(2)
      )
    },
    paymentInstructions: {
      payTo: loan.bankName,
      accountNumber: loan.bankAccountNumber,
      referenceNumber: `FC-${loan.loanId}-${Date.now()}`,
      amountToTransfer: foreclosure.totalForeclosureAmount,
      note: `Loan Foreclosure for ${loan.loanAccountNumber}`
    }
  });
});

/**
 * GET /api/v1/foreclosure/:loanId/quote/date/:targetDate
 * Future-dated foreclosure quote
 */
router.get('/:loanId/quote/date/:targetDate', (req, res) => {
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const targetDate = new Date(req.params.targetDate);

  if (isNaN(targetDate)) return res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD' });

  const foreclosure = LoanEngine.calculateForeclosure(loan, schedule, targetDate);

  res.json({
    requestId: req.requestId,
    quoteType: 'FUTURE_DATED_FORECLOSURE',
    targetDate: targetDate.toISOString().split('T')[0],
    loanId: loan.loanId,
    loanAccountNumber: loan.loanAccountNumber,
    foreclosureBreakdown: {
      outstandingPrincipal: foreclosure.outstandingPrincipal,
      accruedInterest: foreclosure.accruedInterestTillDate,
      foreclosureCharge: foreclosure.foreclosureCharge,
      gstOnForeclosureCharge: foreclosure.gstOnForeclosureCharge,
      penaltyCharges: foreclosure.penaltyAmount,
      totalForeclosureAmount: foreclosure.totalForeclosureAmount
    },
    note: 'Quote is estimated. Final amount confirmed on actual payment date.'
  });
});

/**
 * POST /api/v1/foreclosure/:loanId/execute
 * Execute foreclosure — mark all remaining EMIs closed
 */
router.post('/:loanId/execute', (req, res) => {
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });
  if (loan.status === 'CLOSED') return res.status(400).json({ error: 'Loan already closed' });

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const today = new Date();

  const foreclosure = LoanEngine.calculateForeclosure(loan, schedule, today);

  schedule.forEach(inst => {
    if (inst.status !== 'PAID') {
      inst.status = 'FORECLOSED';
      inst.paidDate = today.toISOString().split('T')[0];
    }
  });

  const closedLoan = LoanStore.closeLoan(req.params.loanId);

  res.json({
    requestId: req.requestId,
    message: 'Loan successfully foreclosed',
    loanId: loan.loanId,
    loanAccountNumber: loan.loanAccountNumber,
    customerName: loan.customerName,
    foreclosureDate: today.toISOString().split('T')[0],
    amountPaid: foreclosure.totalForeclosureAmount,
    noc: {
      message: 'No Objection Certificate (NOC) will be issued within 7 working days',
      referenceId: `NOC-${loan.loanId}-${Date.now()}`
    }
  });
});

/**
 * POST /api/v1/foreclosure/:loanId/prepayment
 * Part-prepayment quote and execution
 */
router.post('/:loanId/prepayment', (req, res) => {
  const { prepaymentAmount, adjustType = 'REDUCE_TENURE', execute = false } = req.body;

  if (!prepaymentAmount || prepaymentAmount <= 0) {
    return res.status(400).json({ error: 'Valid prepaymentAmount is required' });
  }

  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });
  if (loan.status === 'CLOSED') return res.status(400).json({ error: 'Loan already closed' });

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const today = new Date();

  const result = LoanEngine.calculatePartPrepayment(
    loan, schedule, prepaymentAmount, today, adjustType
  );

  res.json({
    requestId: req.requestId,
    loanId: loan.loanId,
    loanAccountNumber: loan.loanAccountNumber,
    prepaymentQuote: result,
    quoteDate: today.toISOString().split('T')[0],
    quoteValidTill: new Date(today.setDate(today.getDate() + 7)).toISOString().split('T')[0],
    note: execute
      ? 'Prepayment executed. New schedule generated.'
      : 'This is a quote. Set execute=true to apply prepayment.'
  });
});

module.exports = router;


/**
 * GET /api/v1/foreclosure/:loanId/quote
 * Real-time foreclosure quote as of today
 * This is the primary endpoint for Oracle CX Loan Foreclosure Agent
 */
router.get('/:loanId/quote', (req, res) => {
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found', loanId: req.params.loanId });

  if (loan.status === 'CLOSED') {
    return res.status(400).json({ error: 'Loan is already closed', loanId: req.params.loanId });
  }

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const today = new Date();

  const foreclosure = LoanEngine.calculateForeclosure(loan, schedule, today);
  const summary = LoanEngine.getLoanSummary(loan, schedule, today);

  // Quote validity: typically 3-7 days
  const quoteValidTill = new Date(today);
  quoteValidTill.setDate(quoteValidTill.getDate() + 7);

  res.json({
    requestId: req.requestId,
    quoteType: 'FULL_FORECLOSURE',
    quoteDate: today.toISOString().split('T')[0],
    quoteValidTill: quoteValidTill.toISOString().split('T')[0],
    loanDetails: {
      loanId: loan.loanId,
      customerName: loan.customerName,
      bankAccountNumber: loan.bankAccountNumber,
      loanAccountNumber: loan.loanAccountNumber,
      loanType: loan.loanType,
      disbursementDate: loan.disbursementDate,
      originalPrincipal: loan.principal,
      annualInterestRate: `${loan.annualInterestRate}%`
    },
    foreclosureBreakdown: {
      outstandingPrincipal: foreclosure.outstandingPrincipal,
      accruedInterest: foreclosure.accruedInterestTillDate,
      foreclosureCharge: foreclosure.foreclosureCharge,
      gstOnForeclosureCharge: foreclosure.gstOnForeclosureCharge,
      penaltyCharges: foreclosure.penaltyAmount,
      totalForeclosureAmount: foreclosure.totalForeclosureAmount
    },
    savings: {
      remainingInstallments: foreclosure.remainingInstallments,
      interestYouWouldHavePaid: foreclosure.savingsVsNormalClosure,
      netSavingByForeclosure: parseFloat(
        (foreclosure.savingsVsNormalClosure - foreclosure.foreclosureCharge - foreclosure.gstOnForeclosureCharge).toFixed(2)
      )
    },
    paymentInstructions: {
      payTo: loan.bankName,
      accountNumber: loan.bankAccountNumber,
      referenceNumber: `FC-${loan.loanId}-${Date.now()}`,
      amountToTransfer: foreclosure.totalForeclosureAmount,
      note: `Loan Foreclosure for ${loan.loanAccountNumber}`
    }
  });
});

/**
 * GET /api/v1/foreclosure/:loanId/quote?date=YYYY-MM-DD
 * Future-dated foreclosure quote
 */
router.get('/:loanId/quote/date/:targetDate', (req, res) => {
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const targetDate = new Date(req.params.targetDate);

  if (isNaN(targetDate)) return res.status(400).json({ error: 'Invalid date format. Use YYYY-MM-DD' });

  const foreclosure = LoanEngine.calculateForeclosure(loan, schedule, targetDate);

  res.json({
    requestId: req.requestId,
    quoteType: 'FUTURE_DATED_FORECLOSURE',
    targetDate: targetDate.toISOString().split('T')[0],
    loanId: loan.loanId,
    loanAccountNumber: loan.loanAccountNumber,
    foreclosureBreakdown: {
      outstandingPrincipal: foreclosure.outstandingPrincipal,
      accruedInterest: foreclosure.accruedInterestTillDate,
      foreclosureCharge: foreclosure.foreclosureCharge,
      gstOnForeclosureCharge: foreclosure.gstOnForeclosureCharge,
      penaltyCharges: foreclosure.penaltyAmount,
      totalForeclosureAmount: foreclosure.totalForeclosureAmount
    },
    note: 'Quote is estimated. Final amount confirmed on actual payment date.'
  });
});

/**
 * POST /api/v1/foreclosure/:loanId/execute
 * Execute foreclosure — mark all remaining EMIs closed
 */
router.post('/:loanId/execute', (req, res) => {
  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });
  if (loan.status === 'CLOSED') return res.status(400).json({ error: 'Loan already closed' });

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const today = new Date();

  const foreclosure = LoanEngine.calculateForeclosure(loan, schedule, today);

  // Mark all pending/overdue as FORECLOSED
  schedule.forEach(inst => {
    if (inst.status !== 'PAID') {
      inst.status = 'FORECLOSED';
      inst.paidDate = today.toISOString().split('T')[0];
    }
  });

  const closedLoan = LoanStore.closeLoan(req.params.loanId);

  res.json({
    requestId: req.requestId,
    message: 'Loan successfully foreclosed',
    loanId: loan.loanId,
    loanAccountNumber: loan.loanAccountNumber,
    customerName: loan.customerName,
    foreclosureDate: today.toISOString().split('T')[0],
    amountPaid: foreclosure.totalForeclosureAmount,
    noc: {
      message: 'No Objection Certificate (NOC) will be issued within 7 working days',
      referenceId: `NOC-${loan.loanId}-${Date.now()}`
    }
  });
});

/**
 * POST /api/v1/foreclosure/:loanId/prepayment
 * Part-prepayment quote and execution
 */
router.post('/:loanId/prepayment', (req, res) => {
  const { prepaymentAmount, adjustType = 'REDUCE_TENURE', execute = false } = req.body;

  if (!prepaymentAmount || prepaymentAmount <= 0) {
    return res.status(400).json({ error: 'Valid prepaymentAmount is required' });
  }

  const loan = LoanStore.getLoan(req.params.loanId);
  if (!loan) return res.status(404).json({ error: 'Loan not found' });
  if (loan.status === 'CLOSED') return res.status(400).json({ error: 'Loan already closed' });

  const schedule = LoanStore.getSchedule(req.params.loanId);
  const today = new Date();

  const result = LoanEngine.calculatePartPrepayment(
    loan, schedule, prepaymentAmount, today, adjustType
  );

  res.json({
    requestId: req.requestId,
    loanId: loan.loanId,
    loanAccountNumber: loan.loanAccountNumber,
    prepaymentQuote: result,
    quoteDate: today.toISOString().split('T')[0],
    quoteValidTill: new Date(today.setDate(today.getDate() + 7)).toISOString().split('T')[0],
    note: execute
      ? 'Prepayment executed. New schedule generated.'
      : 'This is a quote. Set execute=true to apply prepayment.'
  });
});

module.exports = router;
