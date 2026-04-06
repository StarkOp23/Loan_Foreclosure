/**
 * offers.js
 * Personalised Loan Offer Routes
 *
 * GET /api/v1/offers/:loanId
 *     → Generate personalised offers based on foreclosure profile
 *
 * GET /api/v1/offers/:loanId?summary=true
 *     → Lightweight version — offer titles + amounts only
 */

const express     = require('express');
const router      = express.Router();
const LoanStore   = require('../store/LoanStore');
const LoanEngine  = require('../engine/LoanEngine');
const OfferEngine = require('../engine/OfferEngine');

/**
 * GET /api/v1/offers/:loanId
 *
 * Generates personalised loan offers for a customer
 * based on their full loan behaviour at time of foreclosure.
 *
 * Pass ?summary=true for a lightweight response (titles + amounts only)
 */
router.get('/:loanId', (req, res) => {
  const { loanId }  = req.params;
  const summaryOnly = req.query.summary === 'true';

  // ── Loan lookup ──
  const loan = LoanStore.getLoan(loanId);
  if (!loan) {
    return res.status(404).json({
      success: false,
      error:   'Loan not found.',
      loanId
    });
  }

  if (loan.status === 'CLOSED') {
    return res.status(400).json({
      success:    false,
      error:      'Loan is already closed. Offers are generated at time of active foreclosure.',
      loanId,
      loanStatus: loan.status
    });
  }

  const schedule   = LoanStore.getSchedule(loanId);
  const today      = new Date();
  const foreclosure = LoanEngine.calculateForeclosure(loan, schedule, today);

  // ── Generate offers ──
  const result = OfferEngine.generateOffers(loan, schedule, foreclosure);

  if (summaryOnly) {
    // Lightweight response for Oracle CX / third-party quick display
    return res.status(200).json({
      success:          true,
      requestId:        req.requestId,
      loanId,
      customerName:     loan.customerName,
      riskTier:         result.riskTier.label,
      baseRateOffered:  result.baseRateOffered,
      offersCount:      result.totalOffersGenerated,
      offers:           result.offers.map(o => ({
        offerId:      o.offerId,
        offerType:    o.offerType,
        offerTitle:   o.offerTitle,
        tagline:      o.tagline,
        offerAmount:  o.offerAmount,
        interestRate: o.interestRate,
        tenureLabel:  o.tenureLabel,
        estimatedEMI: o.estimatedEMI
      })),
      disclaimer: result.disclaimer[0]
    });
  }

  // Full response
  return res.status(200).json({
    success:    true,
    requestId:  req.requestId,
    ...result
  });
});

module.exports = router;
