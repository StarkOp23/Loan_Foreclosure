/**
 * OfferEngine.js
 * Personalised Loan Offer Generator
 *
 * Generates RBI-guideline-compliant, personalised loan offers
 * at the time of foreclosure — based on the customer's loan
 * profile, repayment behaviour, and current RBI benchmarks.
 *
 * RBI References:
 *  - EBLR (External Benchmark Lending Rate) linked pricing — RBI circular Aug 2019
 *  - LTV ratios for home loans — RBI Master Circular on Housing Loans
 *  - Risk-based pricing — RBI Guidelines on Credit Risk
 *  - Foreclosure charge waiver — RBI circular May 2014 (floating rate loans)
 *  - FOIR norms — RBI Fair Practice Code for Lenders
 */

class OfferEngine {

  /**
   * RBI EBLR / Repo Rate benchmarks (as of 2025)
   * In production: fetch from RBI API or config DB
   */
  static RBI = {
    repoRate:           6.50,   // RBI Repo Rate %
    eblr:               9.15,   // External Benchmark Lending Rate (Repo + spread)
    mclrOneYear:        8.85,   // MCLR 1-year (indicative)
    riskPremiumLow:     0.25,   // Low risk premium (excellent track record)
    riskPremiumMedium:  0.75,   // Medium risk premium
    riskPremiumHigh:    1.50,   // High risk premium (poor track record)
    maxLTV_home:        80,     // Max LTV % for home loans (RBI norm)
    maxLTV_lap:         60,     // Max LTV % for LAP
    maxFOIR:            50,     // Max Fixed Obligation to Income Ratio %
    processingFeeCap:   0.50,   // Max processing fee % (indicative)
  };

  /**
   * RBI loan amount slabs for home loans (in ₹)
   * Determines applicable LTV and priority sector classification
   */
  static HOME_LOAN_SLABS = [
    { max: 3000000,   ltv: 90, label: 'Upto ₹30L',     prioritySector: true  },
    { max: 7500000,   ltv: 80, label: '₹30L – ₹75L',   prioritySector: true  },
    { max: Infinity,  ltv: 75, label: 'Above ₹75L',    prioritySector: false },
  ];

  /**
   * Master offer catalog — offer types the engine can generate.
   * Eligibility and terms are computed dynamically per customer.
   */
  static OFFER_CATALOG = [
    'TOP_UP_LOAN',
    'FRESH_HOME_LOAN',
    'BALANCE_TRANSFER',
    'PERSONAL_LOAN',
    'LOAN_AGAINST_PROPERTY',
    'GOLD_LOAN',
    'TENURE_RESTRUCTURE',
  ];

  // ─────────────────────────────────────────────────────
  //  MAIN ENTRY POINT
  // ─────────────────────────────────────────────────────

  /**
   * Generate personalised offers for a customer based on their
   * loan profile at the time of foreclosure.
   *
   * @param {Object} loan         - Loan master record
   * @param {Array}  schedule     - Full amortization schedule
   * @param {Object} foreclosure  - Foreclosure calculation result
   * @returns {Object}            - Offer result with profile + offers array
   */
  static generateOffers(loan, schedule, foreclosure) {
    // Step 1: Build customer profile from loan behaviour
    const profile = this._buildProfile(loan, schedule, foreclosure);

    // Step 2: Determine risk tier
    const riskTier = this._getRiskTier(profile);

    // Step 3: Compute applicable interest rate
    const baseRate = this._computeBaseRate(riskTier);

    // Step 4: Generate all applicable offers
    const offers = this._generateAllOffers(loan, profile, riskTier, baseRate, foreclosure);

    // Step 5: Sort by relevance score (highest first)
    offers.sort((a, b) => b.relevanceScore - a.relevanceScore);

    return {
      customerId:          loan.customerId,
      customerName:        loan.customerName,
      loanId:              loan.loanId,
      existingLoanType:    loan.loanType,
      generatedAt:         new Date().toISOString().split('T')[0],
      rbiRepoRate:         `${this.RBI.repoRate}%`,
      customerProfile:     profile,
      riskTier,
      baseRateOffered:     `${baseRate}%`,
      totalOffersGenerated: offers.length,
      offers,
      disclaimer: [
        'All offers are indicative and subject to credit appraisal, KYC verification, and bank approval.',
        'Interest rates are linked to RBI External Benchmark Lending Rate (EBLR) and may vary.',
        'Final terms will be confirmed after formal loan application and processing.',
        'Offers are valid for 30 days from date of generation.',
        'RBI guidelines and bank\'s internal credit policy will govern final disbursement.'
      ]
    };
  }

  // ─────────────────────────────────────────────────────
  //  STEP 1: BUILD CUSTOMER PROFILE
  // ─────────────────────────────────────────────────────

  static _buildProfile(loan, schedule, foreclosure) {
    const today        = new Date();
    const paidEMIs     = schedule.filter(s => s.status === 'PAID');
    const overdueEMIs  = schedule.filter(s => s.status === 'OVERDUE' ||
      (s.status === 'PENDING' && new Date(s.dueDate) < today));
    const totalEMIs    = schedule.length;
    const disbDate     = new Date(loan.disbursementDate);

    // Months since disbursement
    const monthsElapsed = Math.floor(
      (today - disbDate) / (1000 * 60 * 60 * 24 * 30.44)
    );

    // Tenure completion %
    const tenureCompletionPct = parseFloat(
      ((paidEMIs.length / totalEMIs) * 100).toFixed(1)
    );

    // On-time payment rate
    const onTimeRate = paidEMIs.length > 0
      ? parseFloat((((paidEMIs.length - overdueEMIs.length) / paidEMIs.length) * 100).toFixed(1))
      : 100;

    // Total principal repaid
    const principalRepaid = parseFloat(
      paidEMIs.reduce((s, i) => s + i.principalComponent, 0).toFixed(2)
    );

    // Foreclosing early? (before 50% tenure)
    const foreClosingEarly = tenureCompletionPct < 50;

    // Estimated credit score bucket (approximated from behaviour)
    const estimatedCreditScore = this._estimateCreditScore(
      onTimeRate, overdueEMIs.length, tenureCompletionPct, loan.principal
    );

    return {
      monthsElapsed,
      totalEMIsPaid:         paidEMIs.length,
      totalEMIs,
      overdueCount:          overdueEMIs.length,
      onTimePaymentRate:     `${onTimeRate}%`,
      onTimeRateNum:         onTimeRate,
      tenureCompletionPct,
      foreClosingEarly,
      principalRepaid,
      outstandingPrincipal:  foreclosure.outstandingPrincipal,
      loanHealthScore:       this._computeHealthScore(onTimeRate, overdueEMIs.length),
      estimatedCreditScore,
      loanType:              loan.loanType,
      originalPrincipal:     loan.principal,
      existingRate:          loan.annualInterestRate,
    };
  }

  static _estimateCreditScore(onTimeRate, overdueCount, tenureCompletion, principal) {
    let score = 750; // start at good baseline
    if (onTimeRate === 100)       score += 50;
    else if (onTimeRate >= 95)    score += 20;
    else if (onTimeRate >= 85)    score -= 30;
    else                          score -= 80;
    if (overdueCount === 0)       score += 20;
    else if (overdueCount <= 2)   score -= 40;
    else                          score -= 100;
    if (tenureCompletion > 50)    score += 15;
    if (principal >= 5000000)     score += 10; // high-value customer
    return Math.min(900, Math.max(550, score));
  }

  static _computeHealthScore(onTimeRate, overdueCount) {
    if (overdueCount === 0) return 100;
    const base = onTimeRate - (overdueCount * 8);
    return Math.max(0, Math.round(base));
  }

  // ─────────────────────────────────────────────────────
  //  STEP 2: RISK TIER
  // ─────────────────────────────────────────────────────

  static _getRiskTier(profile) {
    const { estimatedCreditScore, overdueCount, onTimeRateNum, loanHealthScore } = profile;

    if (estimatedCreditScore >= 780 && overdueCount === 0 && onTimeRateNum === 100) {
      return { tier: 'PRIME',        label: 'Prime Customer',        premium: this.RBI.riskPremiumLow    };
    }
    if (estimatedCreditScore >= 720 && overdueCount <= 1 && onTimeRateNum >= 92) {
      return { tier: 'NEAR_PRIME',   label: 'Near-Prime Customer',   premium: this.RBI.riskPremiumMedium };
    }
    if (estimatedCreditScore >= 660 && overdueCount <= 3 && onTimeRateNum >= 80) {
      return { tier: 'STANDARD',     label: 'Standard Customer',     premium: this.RBI.riskPremiumHigh   };
    }
    return   { tier: 'SUBPRIME',     label: 'Restricted Eligibility', premium: this.RBI.riskPremiumHigh + 0.5 };
  }

  // ─────────────────────────────────────────────────────
  //  STEP 3: BASE RATE
  // ─────────────────────────────────────────────────────

  static _computeBaseRate(riskTier) {
    // EBLR + risk premium (RBI mandated spread-based pricing)
    const rate = this.RBI.eblr + riskTier.premium;
    return parseFloat(rate.toFixed(2));
  }

  // ─────────────────────────────────────────────────────
  //  STEP 4: OFFER GENERATORS
  // ─────────────────────────────────────────────────────

  static _generateAllOffers(loan, profile, riskTier, baseRate, foreclosure) {
    const offers = [];
    const generators = {
      HOME_LOAN:       ['TOP_UP_LOAN', 'FRESH_HOME_LOAN', 'BALANCE_TRANSFER', 'PERSONAL_LOAN', 'LOAN_AGAINST_PROPERTY'],
      PERSONAL_LOAN:   ['FRESH_PERSONAL_LOAN', 'TOP_UP_LOAN', 'GOLD_LOAN', 'LOAN_AGAINST_PROPERTY'],
      CAR_LOAN:        ['FRESH_CAR_LOAN', 'PERSONAL_LOAN', 'TOP_UP_LOAN', 'GOLD_LOAN'],
      EDUCATION_LOAN:  ['PERSONAL_LOAN', 'GOLD_LOAN', 'FRESH_EDUCATION_LOAN'],
      BUSINESS_LOAN:   ['FRESH_BUSINESS_LOAN', 'LOAN_AGAINST_PROPERTY', 'TOP_UP_LOAN', 'GOLD_LOAN'],
      GOLD_LOAN:       ['PERSONAL_LOAN', 'FRESH_GOLD_LOAN', 'LOAN_AGAINST_PROPERTY'],
      LAP:             ['TOP_UP_LOAN', 'FRESH_LAP', 'PERSONAL_LOAN', 'BALANCE_TRANSFER'],
    };

    const applicable = generators[loan.loanType] || generators['PERSONAL_LOAN'];

    applicable.forEach(offerType => {
      const offer = this._buildOffer(offerType, loan, profile, riskTier, baseRate, foreclosure);
      if (offer && offer.eligible) {
        offers.push(offer);
      }
    });

    return offers;
  }

  static _buildOffer(type, loan, profile, riskTier, baseRate, foreclosure) {
    const { outstandingPrincipal, originalPrincipal, overdueCount,
            onTimeRateNum, tenureCompletionPct, estimatedCreditScore } = profile;

    // Subprime customers get limited offers
    if (riskTier.tier === 'SUBPRIME' &&
      !['GOLD_LOAN', 'FRESH_GOLD_LOAN'].includes(type)) {
      return null;
    }

    switch (type) {

      // ── TOP-UP LOAN ──────────────────────────────────
      case 'TOP_UP_LOAN': {
        if (overdueCount > 2 || onTimeRateNum < 85) return null;
        // Top-up = 70–100% of principal repaid, capped at ₹50L
        const maxTopUp     = Math.min(profile.principalRepaid * 0.80, 5000000);
        const offerAmount  = this._roundToLakh(maxTopUp);
        if (offerAmount < 100000) return null;
        const rate         = parseFloat((baseRate + 0.25).toFixed(2)); // slight spread
        const tenure       = 60; // 5 years standard top-up
        const emi          = this._calcEMI(offerAmount, rate, tenure);
        return {
          offerId:         this._genOfferId('TU'),
          offerType:       'TOP_UP_LOAN',
          offerTitle:      'Top-Up Loan',
          tagline:         'Extra funds on your existing relationship — no new documentation needed',
          eligible:        true,
          relevanceScore:  onTimeRateNum === 100 ? 95 : 80,
          offerAmount,
          interestRate:    `${rate}% p.a. (EBLR linked)`,
          interestRateNum: rate,
          tenureMonths:    tenure,
          tenureLabel:     `${tenure / 12} years`,
          estimatedEMI:    emi,
          processingFee:   this._processingFee(offerAmount, 0.50),
          rbiNote:         'Rate linked to EBLR as per RBI circular dated 04 Sep 2019',
          keyBenefits: [
            'Minimal documentation — existing KYC valid',
            'Funds disbursed within 48–72 hours of approval',
            'No collateral required for amounts up to ₹50L',
            'Pre-approved based on your repayment history'
          ],
          eligibilityUsed: {
            creditScore:        estimatedCreditScore,
            onTimePaymentRate:  `${onTimeRateNum}%`,
            overdueInstallments: overdueCount
          }
        };
      }

      // ── FRESH HOME LOAN ──────────────────────────────
      case 'FRESH_HOME_LOAN': {
        if (loan.loanType !== 'HOME_LOAN') return null;
        if (overdueCount > 1 || estimatedCreditScore < 700) return null;
        // Offer fresh home loan up to 80% LTV (RBI norm)
        const slab        = this._getHomeLoanSlab(originalPrincipal);
        const offerAmount = this._roundToLakh(originalPrincipal * 1.20); // 20% more than old loan
        const rate        = parseFloat((baseRate - 0.10).toFixed(2));    // loyalty discount
        const tenure      = 240; // 20 years
        const emi         = this._calcEMI(offerAmount, rate, tenure);
        return {
          offerId:         this._genOfferId('HL'),
          offerType:       'FRESH_HOME_LOAN',
          offerTitle:      'Fresh Home Loan',
          tagline:         'Upgrade your home or buy a new property at today\'s lowest rates',
          eligible:        true,
          relevanceScore:  88,
          offerAmount,
          interestRate:    `${rate}% p.a. (EBLR linked)`,
          interestRateNum: rate,
          tenureMonths:    tenure,
          tenureLabel:     '20 years',
          estimatedEMI:    emi,
          processingFee:   this._processingFee(offerAmount, 0.35),
          maxLTV:          `${slab.ltv}% of property value`,
          rbiNote:         `LTV capped at ${slab.ltv}% as per RBI Master Circular on Housing Loans`,
          keyBenefits: [
            `Higher loan amount — up to ${slab.ltv}% of property value`,
            `Loyalty rate discount of 0.10% vs standard rate`,
            'Tax benefit under Section 80C & 24(b) of Income Tax Act',
            slab.prioritySector ? 'Eligible for Priority Sector classification' : 'High-value home loan with premium service',
            'No prepayment penalty for floating rate (RBI circular May 2014)'
          ],
          eligibilityUsed: {
            creditScore:       estimatedCreditScore,
            ltvApplicable:     `${slab.ltv}%`,
            loanAmountSlab:    slab.label,
            prioritySector:    slab.prioritySector
          }
        };
      }

      // ── BALANCE TRANSFER ─────────────────────────────
      case 'BALANCE_TRANSFER': {
        if (overdueCount > 0 || onTimeRateNum < 95) return null;
        // Only valuable if we can offer lower rate than existing
        const rate = parseFloat((baseRate - 0.25).toFixed(2));
        if (rate >= loan.annualInterestRate) return null; // not beneficial
        const offerAmount = outstandingPrincipal;
        const tenure      = Math.max(12, loan.tenureMonths - profile.totalEMIsPaid);
        const emi         = this._calcEMI(offerAmount, rate, tenure);
        const savings     = this._interestSavings(offerAmount, loan.annualInterestRate, rate, tenure);
        return {
          offerId:         this._genOfferId('BT'),
          offerType:       'BALANCE_TRANSFER',
          offerTitle:      'Balance Transfer',
          tagline:         `Switch to ${rate}% and save ${this._fmtINR(savings)} in interest`,
          eligible:        true,
          relevanceScore:  92,
          offerAmount,
          interestRate:    `${rate}% p.a. (vs current ${loan.annualInterestRate}%)`,
          interestRateNum: rate,
          rateReduction:   `${(loan.annualInterestRate - rate).toFixed(2)}% lower`,
          tenureMonths:    tenure,
          tenureLabel:     `${Math.round(tenure / 12)} years`,
          estimatedEMI:    emi,
          estimatedInterestSavings: savings,
          processingFee:   this._processingFee(offerAmount, 0.40),
          rbiNote:         'No foreclosure penalty on floating rate balance transfer — RBI circular May 2014',
          keyBenefits: [
            `Save ${this._fmtINR(savings)} in total interest over remaining tenure`,
            `Rate reduced by ${(loan.annualInterestRate - rate).toFixed(2)}% from current loan`,
            'Seamless transfer — bank handles existing loan closure',
            'No penalty on existing floating rate loan closure',
            'Same tenure maintained — no EMI shock'
          ],
          eligibilityUsed: {
            creditScore:      estimatedCreditScore,
            paymentHistory:   `${onTimeRateNum}% on-time`,
            overdueCount:     overdueCount
          }
        };
      }

      // ── PERSONAL LOAN ────────────────────────────────
      case 'PERSONAL_LOAN':
      case 'FRESH_PERSONAL_LOAN': {
        if (overdueCount > 3 || estimatedCreditScore < 680) return null;
        // PL offer: up to 30% of original principal, capped at ₹25L
        const offerAmount = this._roundToLakh(
          Math.min(originalPrincipal * 0.30, 2500000)
        );
        if (offerAmount < 50000) return null;
        const rate    = parseFloat((baseRate + 2.50).toFixed(2)); // PL spread over EBLR
        const tenure  = 60;
        const emi     = this._calcEMI(offerAmount, rate, tenure);
        return {
          offerId:         this._genOfferId('PL'),
          offerType:       'PERSONAL_LOAN',
          offerTitle:      'Personal Loan',
          tagline:         'Instant funds for any purpose — no collateral, no questions asked',
          eligible:        true,
          relevanceScore:  overdueCount === 0 ? 75 : 55,
          offerAmount,
          interestRate:    `${rate}% p.a.`,
          interestRateNum: rate,
          tenureMonths:    tenure,
          tenureLabel:     '5 years',
          estimatedEMI:    emi,
          processingFee:   this._processingFee(offerAmount, 1.0),
          rbiNote:         'Unsecured lending — rate as per bank\'s risk-based pricing policy',
          keyBenefits: [
            'Zero collateral required',
            'Disbursal within 24 hours for pre-approved customers',
            'Flexible end-use — travel, medical, home renovation, education',
            'Minimal documentation for existing bank customers'
          ],
          eligibilityUsed: {
            creditScore:   estimatedCreditScore,
            unsecured:     true,
            maxAmount:     '₹25,00,000'
          }
        };
      }

      // ── LOAN AGAINST PROPERTY ────────────────────────
      case 'LOAN_AGAINST_PROPERTY': {
        if (loan.loanType !== 'HOME_LOAN' && loan.loanType !== 'LAP') return null;
        if (overdueCount > 1 || estimatedCreditScore < 700) return null;
        // LAP: up to 60% LTV (RBI norm)
        const offerAmount = this._roundToLakh(originalPrincipal * 0.60);
        const rate        = parseFloat((baseRate + 0.75).toFixed(2));
        const tenure      = 180; // 15 years
        const emi         = this._calcEMI(offerAmount, rate, tenure);
        return {
          offerId:         this._genOfferId('LA'),
          offerType:       'LOAN_AGAINST_PROPERTY',
          offerTitle:      'Loan Against Property',
          tagline:         'Unlock the equity in your property at attractive rates',
          eligible:        true,
          relevanceScore:  78,
          offerAmount,
          interestRate:    `${rate}% p.a. (EBLR linked)`,
          interestRateNum: rate,
          tenureMonths:    tenure,
          tenureLabel:     '15 years',
          estimatedEMI:    emi,
          processingFee:   this._processingFee(offerAmount, 0.50),
          maxLTV:          '60% of property market value (RBI norm)',
          rbiNote:         'LTV restricted to 60% for LAP as per RBI Master Directions',
          keyBenefits: [
            'Higher loan amount by leveraging property equity',
            'Lower rate than personal loan due to secured nature',
            'Long tenure reduces monthly EMI burden',
            'Continue residing in / using mortgaged property',
            'Business or personal end-use permitted'
          ],
          eligibilityUsed: {
            creditScore:  estimatedCreditScore,
            maxLTV:       '60%',
            collateral:   'Residential / Commercial Property'
          }
        };
      }

      // ── GOLD LOAN ────────────────────────────────────
      case 'GOLD_LOAN':
      case 'FRESH_GOLD_LOAN': {
        // Gold loans available even to subprime — asset-backed
        const offerAmount = this._roundToLakh(
          Math.min(originalPrincipal * 0.40, 2000000)
        );
        if (offerAmount < 25000) return null;
        const rate    = parseFloat((this.RBI.repoRate + 3.50).toFixed(2)); // gold loan spread
        const tenure  = 12; // typically 12 months bullet/EMI
        const emi     = this._calcEMI(offerAmount, rate, tenure);
        return {
          offerId:         this._genOfferId('GL'),
          offerType:       'GOLD_LOAN',
          offerTitle:      'Gold Loan',
          tagline:         'Instant liquidity against your gold — lowest rates, fastest disbursal',
          eligible:        true,
          relevanceScore:  riskTier.tier === 'SUBPRIME' ? 90 : 60,
          offerAmount,
          interestRate:    `${rate}% p.a.`,
          interestRateNum: rate,
          tenureMonths:    tenure,
          tenureLabel:     '12 months',
          estimatedEMI:    emi,
          processingFee:   this._processingFee(offerAmount, 0.25),
          maxLTV:          '75% of gold value (RBI norm for NBFCs: 75%, Banks: 85%)',
          rbiNote:         'LTV for gold loans capped at 75% as per RBI circular Sep 2020',
          keyBenefits: [
            'Disbursal in 30 minutes — no income proof required',
            'Minimal documentation — KYC + gold',
            'No credit score dependency — fully asset-backed',
            'Bullet repayment or EMI option available',
            'Gold stored safely in bank vault'
          ],
          eligibilityUsed: {
            assetBacked:     true,
            creditIndependent: true,
            maxLTV:          '75–85%'
          }
        };
      }

      // ── FRESH CAR LOAN ───────────────────────────────
      case 'FRESH_CAR_LOAN': {
        if (overdueCount > 1 || estimatedCreditScore < 700) return null;
        const offerAmount = this._roundToLakh(
          Math.min(originalPrincipal * 0.80, 2000000)
        );
        const rate   = parseFloat((baseRate + 0.50).toFixed(2));
        const tenure = 84; // 7 years max for car loans
        const emi    = this._calcEMI(offerAmount, rate, tenure);
        return {
          offerId:         this._genOfferId('CL'),
          offerType:       'FRESH_CAR_LOAN',
          offerTitle:      'Car Loan',
          tagline:         'Drive home your next vehicle with our best-in-class rates',
          eligible:        true,
          relevanceScore:  72,
          offerAmount,
          interestRate:    `${rate}% p.a.`,
          interestRateNum: rate,
          tenureMonths:    tenure,
          tenureLabel:     '7 years',
          estimatedEMI:    emi,
          processingFee:   this._processingFee(offerAmount, 0.50),
          rbiNote:         'Secured auto loan — vehicle hypothecated to bank',
          keyBenefits: [
            'Up to 100% on-road funding for select models',
            'Pre-approved offer — faster processing',
            'No foreclosure charges after 12 months',
            'Valid for new and certified pre-owned vehicles'
          ],
          eligibilityUsed: {
            creditScore: estimatedCreditScore,
            maxFunding:  '100% on-road price for select models'
          }
        };
      }

      // ── FRESH EDUCATION LOAN ─────────────────────────
      case 'FRESH_EDUCATION_LOAN': {
        const offerAmount = 2500000; // standard ₹25L
        const rate        = parseFloat((this.RBI.repoRate + 3.25).toFixed(2));
        const tenure      = 120;
        const emi         = this._calcEMI(offerAmount, rate, tenure);
        return {
          offerId:         this._genOfferId('EL'),
          offerType:       'FRESH_EDUCATION_LOAN',
          offerTitle:      'Education Loan',
          tagline:         'Fund higher education in India or abroad — with moratorium period',
          eligible:        true,
          relevanceScore:  65,
          offerAmount,
          interestRate:    `${rate}% p.a.`,
          interestRateNum: rate,
          tenureMonths:    tenure,
          tenureLabel:     '10 years',
          estimatedEMI:    emi,
          processingFee:   0,
          rbiNote:         'Priority sector education loan — interest subsidy available under Govt schemes',
          keyBenefits: [
            '1–2 year moratorium (course duration + 6 months)',
            'Tax benefit on interest under Section 80E — no cap',
            'Covers tuition, hostel, books, laptop, travel',
            'No collateral up to ₹7.5L (RBI norms)',
            'Applicable for IITs, IIMs, top foreign universities'
          ],
          eligibilityUsed: {
            prioritySector: true,
            moratorium:     '12–18 months',
            noCollateral:   'Up to ₹7.5L'
          }
        };
      }

      // ── FRESH BUSINESS LOAN ──────────────────────────
      case 'FRESH_BUSINESS_LOAN': {
        if (overdueCount > 2 || estimatedCreditScore < 700) return null;
        const offerAmount = this._roundToLakh(
          Math.min(originalPrincipal * 0.60, 5000000)
        );
        const rate   = parseFloat((baseRate + 1.50).toFixed(2));
        const tenure = 84;
        const emi    = this._calcEMI(offerAmount, rate, tenure);
        return {
          offerId:         this._genOfferId('BL'),
          offerType:       'FRESH_BUSINESS_LOAN',
          offerTitle:      'Business Loan',
          tagline:         'Fuel your business growth with collateral-free funding',
          eligible:        true,
          relevanceScore:  80,
          offerAmount,
          interestRate:    `${rate}% p.a.`,
          interestRateNum: rate,
          tenureMonths:    tenure,
          tenureLabel:     '7 years',
          estimatedEMI:    emi,
          processingFee:   this._processingFee(offerAmount, 1.0),
          rbiNote:         'MSME loans up to ₹10Cr covered under RBI Priority Sector norms',
          keyBenefits: [
            'Collateral-free up to ₹2Cr under CGTMSE scheme',
            'Working capital + term loan options',
            'MSME classification provides priority sector benefits',
            'GST turnover-based eligibility — minimal CA certification'
          ],
          eligibilityUsed: {
            creditScore: estimatedCreditScore,
            msmeEligible: true,
            maxAmount:   '₹50,00,000'
          }
        };
      }

      // ── TENURE RESTRUCTURE ───────────────────────────
      case 'TENURE_RESTRUCTURE': {
        // Only offer if customer is struggling (some overdue)
        if (overdueCount === 0) return null;
        if (overdueCount > 6)   return null; // too many — not eligible
        const newTenure   = loan.tenureMonths - profile.totalEMIsPaid + 24; // extend by 2 years
        const newEMI      = this._calcEMI(foreclosure.outstandingPrincipal, loan.annualInterestRate, newTenure);
        const currentEMI  = this._calcEMI(loan.principal, loan.annualInterestRate, loan.tenureMonths);
        const emiReduction = parseFloat((currentEMI - newEMI).toFixed(2));
        return {
          offerId:         this._genOfferId('TR'),
          offerType:       'TENURE_RESTRUCTURE',
          offerTitle:      'Loan Restructuring',
          tagline:         `Reduce your EMI by ${this._fmtINR(emiReduction)} — breathe easy`,
          eligible:        true,
          relevanceScore:  overdueCount > 0 ? 88 : 30,
          offerAmount:     foreclosure.outstandingPrincipal,
          interestRate:    `${loan.annualInterestRate}% p.a. (unchanged)`,
          interestRateNum: loan.annualInterestRate,
          tenureMonths:    newTenure,
          tenureLabel:     `${Math.round(newTenure / 12)} years (extended by 24 months)`,
          currentEMI,
          newEMI,
          emiReductionAmount: emiReduction,
          processingFee:   this._processingFee(foreclosure.outstandingPrincipal, 0.25),
          rbiNote:         'Restructuring permitted under RBI Prudential Framework for Resolution of Stressed Assets',
          keyBenefits: [
            `Monthly EMI reduces by ${this._fmtINR(emiReduction)}`,
            'Same interest rate — no repricing',
            'No foreclosure — existing relationship continues',
            'NPA classification deferred during moratorium',
            'Credit bureau reporting continues as Restructured — not Defaulted'
          ],
          eligibilityUsed: {
            overdueCount,
            rbiFramework: 'Prudential Framework for Resolution of Stressed Assets',
            maxExtension: '24 months'
          }
        };
      }

      // ── FRESH LAP ────────────────────────────────────
      case 'FRESH_LAP': {
        if (overdueCount > 1) return null;
        const offerAmount = this._roundToLakh(
          Math.min(originalPrincipal * 0.70, 10000000)
        );
        const rate   = parseFloat((baseRate + 0.50).toFixed(2));
        const tenure = 180;
        const emi    = this._calcEMI(offerAmount, rate, tenure);
        return {
          offerId:         this._genOfferId('FL'),
          offerType:       'FRESH_LAP',
          offerTitle:      'Fresh Loan Against Property',
          tagline:         'Higher loan, longer tenure — unlock maximum value from your property',
          eligible:        true,
          relevanceScore:  82,
          offerAmount,
          interestRate:    `${rate}% p.a. (EBLR linked)`,
          interestRateNum: rate,
          tenureMonths:    tenure,
          tenureLabel:     '15 years',
          estimatedEMI:    emi,
          processingFee:   this._processingFee(offerAmount, 0.50),
          maxLTV:          '60% of property value (RBI norm)',
          rbiNote:         'LAP LTV capped at 60% as per RBI Master Directions',
          keyBenefits: [
            'Larger loan amount vs personal loan',
            'Lower rate due to secured nature',
            'Business and personal end-use allowed',
            'Continue using the property during loan tenure'
          ],
          eligibilityUsed: {
            creditScore:  estimatedCreditScore,
            maxLTV:       '60%',
            collateral:   'Property'
          }
        };
      }

      default:
        return null;
    }
  }

  // ─────────────────────────────────────────────────────
  //  HELPERS
  // ─────────────────────────────────────────────────────

  static _calcEMI(principal, annualRate, months) {
    const r = annualRate / 100 / 12;
    if (r === 0) return parseFloat((principal / months).toFixed(2));
    const x = Math.pow(1 + r, months);
    return parseFloat(((principal * r * x) / (x - 1)).toFixed(2));
  }

  static _processingFee(amount, pct) {
    const fee = parseFloat((amount * pct / 100).toFixed(2));
    return {
      amount:  fee,
      percent: `${pct}%`,
      label:   `${pct}% of loan amount + 18% GST`
    };
  }

  static _interestSavings(principal, oldRate, newRate, months) {
    const oldTotal = this._calcEMI(principal, oldRate, months) * months;
    const newTotal = this._calcEMI(principal, newRate, months) * months;
    return parseFloat(Math.max(0, oldTotal - newTotal).toFixed(2));
  }

  static _getHomeLoanSlab(amount) {
    return this.HOME_LOAN_SLABS.find(s => amount <= s.max) ||
           this.HOME_LOAN_SLABS[this.HOME_LOAN_SLABS.length - 1];
  }

  static _roundToLakh(amount) {
    return Math.round(amount / 100000) * 100000;
  }

  static _fmtINR(n) {
    return '₹' + parseFloat(n).toLocaleString('en-IN', {
      minimumFractionDigits: 0, maximumFractionDigits: 0
    });
  }

  static _genOfferId(prefix) {
    const ts = Date.now().toString(36).toUpperCase();
    return `OFR-${prefix}-${ts}`;
  }
}

module.exports = OfferEngine;
