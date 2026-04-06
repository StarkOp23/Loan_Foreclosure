/**
 * LoanEngine.js
 * Core financial calculation engine for Loan Foreclosure Service
 * Implements RBI-standard EMI, penalty, and foreclosure calculations
 */

const Decimal = require('decimal.js');
Decimal.set({ precision: 20, rounding: Decimal.ROUND_HALF_UP });

class LoanEngine {

  /**
   * Calculate EMI using standard reducing balance formula
   * EMI = P * r * (1+r)^n / ((1+r)^n - 1)
   * @param {number} principal - Loan amount
   * @param {number} annualRate - Annual interest rate in %
   * @param {number} tenureMonths - Loan tenure in months
   */
  static calculateEMI(principal, annualRate, tenureMonths) {
    const P = new Decimal(principal);
    const r = new Decimal(annualRate).div(100).div(12); // monthly rate
    const n = new Decimal(tenureMonths);

    if (r.isZero()) {
      return P.div(n).toDecimalPlaces(2).toNumber();
    }

    const onePlusR_n = r.plus(1).pow(n);
    const emi = P.mul(r).mul(onePlusR_n).div(onePlusR_n.minus(1));

    return emi.toDecimalPlaces(2).toNumber();
  }

  /**
   * Generate full amortization schedule
   * Each month: interest = outstanding * monthly_rate
   *             principal = EMI - interest
   *             closing = opening - principal_component
   */
  static generateAmortizationSchedule(loan) {
    const { principal, annualInterestRate, tenureMonths, disbursementDate, emiDay } = loan;
    const emi = this.calculateEMI(principal, annualInterestRate, tenureMonths);
    const monthlyRate = new Decimal(annualInterestRate).div(100).div(12);

    const schedule = [];
    let outstandingBalance = new Decimal(principal);
    let currentDate = new Date(disbursementDate);

    for (let i = 1; i <= tenureMonths; i++) {
      // Compute EMI due date
      const dueDate = this.getEMIDueDate(currentDate, emiDay, i);

      const openingBalance = outstandingBalance;
      const interestComponent = outstandingBalance.mul(monthlyRate).toDecimalPlaces(2);
      let principalComponent = new Decimal(emi).minus(interestComponent).toDecimalPlaces(2);

      // Last EMI adjustment to clear residual
      if (i === tenureMonths) {
        principalComponent = outstandingBalance;
        const lastEmi = openingBalance.plus(interestComponent).toDecimalPlaces(2);
        outstandingBalance = new Decimal(0);

        schedule.push({
          installmentNo: i,
          dueDate: dueDate.toISOString().split('T')[0],
          openingBalance: openingBalance.toDecimalPlaces(2).toNumber(),
          emi: lastEmi.toNumber(),
          principalComponent: principalComponent.toDecimalPlaces(2).toNumber(),
          interestComponent: interestComponent.toNumber(),
          closingBalance: 0,
          status: 'PENDING'
        });
        break;
      }

      outstandingBalance = outstandingBalance.minus(principalComponent);

      schedule.push({
        installmentNo: i,
        dueDate: dueDate.toISOString().split('T')[0],
        openingBalance: openingBalance.toDecimalPlaces(2).toNumber(),
        emi: parseFloat(emi.toFixed(2)),
        principalComponent: principalComponent.toNumber(),
        interestComponent: interestComponent.toNumber(),
        closingBalance: outstandingBalance.toDecimalPlaces(2).toNumber(),
        status: 'PENDING'
      });
    }

    return schedule;
  }

  /**
   * Get EMI due date for a given installment
   */
  static getEMIDueDate(disbursementDate, emiDay, installmentNo) {
    const d = new Date(disbursementDate);
    let month = d.getMonth() + installmentNo;
    let year = d.getFullYear() + Math.floor(month / 12);
    month = month % 12;

    // Handle edge: if emiDay > days in month, use last day
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const day = Math.min(emiDay, daysInMonth);

    return new Date(year, month, day);
  }

  /**
   * Calculate outstanding principal as of today
   * based on paid EMIs
   */
  static getOutstandingPrincipal(schedule, paidInstallments) {
    const lastPaid = schedule[paidInstallments - 1];
    if (!lastPaid) return schedule[0]?.openingBalance || 0;
    return lastPaid.closingBalance;
  }

  /**
   * Calculate penalty for overdue EMIs
   * RBI guideline: typically 1-2% per month on overdue amount
   */
  static calculatePenalty(loan, schedule, today = new Date()) {
    const penalties = [];
    let totalPenalty = new Decimal(0);
    const penaltyRate = new Decimal(loan.penaltyRatePerAnnum || 24).div(100).div(12); // monthly

    schedule.forEach((inst) => {
      if (inst.status === 'OVERDUE' || (inst.status === 'PENDING' && new Date(inst.dueDate) < today)) {
        const overdueDate = new Date(inst.dueDate);
        const daysOverdue = Math.floor((today - overdueDate) / (1000 * 60 * 60 * 24));
        const monthsOverdue = new Decimal(daysOverdue).div(30);

        const penaltyOnEMI = new Decimal(inst.emi)
          .mul(penaltyRate)
          .mul(monthsOverdue)
          .toDecimalPlaces(2);

        totalPenalty = totalPenalty.plus(penaltyOnEMI);

        penalties.push({
          installmentNo: inst.installmentNo,
          dueDate: inst.dueDate,
          daysOverdue,
          overdueAmount: inst.emi,
          penaltyRate: `${loan.penaltyRatePerAnnum || 24}% p.a.`,
          penaltyAmount: penaltyOnEMI.toNumber()
        });
      }
    });

    return {
      penalties,
      totalPenalty: totalPenalty.toDecimalPlaces(2).toNumber()
    };
  }

  /**
   * Foreclosure calculation
   * Outstanding Principal + Accrued Interest till today + Foreclosure Charges - Unearned Interest rebate
   */
  static calculateForeclosure(loan, schedule, today = new Date()) {
    const paidCount = schedule.filter(s => s.status === 'PAID').length;
    const remainingSchedule = schedule.filter(s => s.status !== 'PAID');

    if (remainingSchedule.length === 0) {
      return { foreclosureAmount: 0, message: 'Loan already closed' };
    }

    // Outstanding principal
    const outstandingPrincipal = new Decimal(
      paidCount > 0 ? schedule[paidCount - 1].closingBalance : loan.principal
    );

    // Accrued interest from last EMI date to today
    const lastPaidEMI = paidCount > 0 ? schedule[paidCount - 1] : null;
    const lastEMIDate = lastPaidEMI ? new Date(lastPaidEMI.dueDate) : new Date(loan.disbursementDate);
    const daysSinceLastEMI = Math.max(0, Math.floor((today - lastEMIDate) / (1000 * 60 * 60 * 24)));

    const dailyRate = new Decimal(loan.annualInterestRate).div(100).div(365);
    const accruedInterest = outstandingPrincipal
      .mul(dailyRate)
      .mul(daysSinceLastEMI)
      .toDecimalPlaces(2);

    // Future interest on remaining EMIs (unearned interest - for rebate on fixed interest loans)
    const futureInterest = remainingSchedule.reduce((sum, inst) => {
      return sum.plus(inst.interestComponent);
    }, new Decimal(0));

    // Foreclosure charge: typically 2-5% of outstanding principal (RBI allows for floating; fixed: up to 2%)
    const foreclosureChargeRate = new Decimal(loan.foreclosureChargePercent || 2).div(100);
    const foreclosureCharge = outstandingPrincipal
      .mul(foreclosureChargeRate)
      .toDecimalPlaces(2);

    // GST on foreclosure charge (18%)
    const gstOnCharge = foreclosureCharge.mul(0.18).toDecimalPlaces(2);

    // Penalty if any
    const { totalPenalty } = this.calculatePenalty(loan, schedule, today);

    // Total foreclosure amount
    const foreclosureAmount = outstandingPrincipal
      .plus(accruedInterest)
      .plus(foreclosureCharge)
      .plus(gstOnCharge)
      .plus(totalPenalty)
      .toDecimalPlaces(2);

    return {
      calculationDate: today.toISOString().split('T')[0],
      outstandingPrincipal: outstandingPrincipal.toNumber(),
      accruedInterestTillDate: accruedInterest.toNumber(),
      daysSinceLastEMI,
      foreclosureChargePercent: loan.foreclosureChargePercent || 2,
      foreclosureCharge: foreclosureCharge.toNumber(),
      gstOnForeclosureCharge: gstOnCharge.toNumber(),
      penaltyAmount: parseFloat(totalPenalty.toFixed(2)),
      futureInterestRebate: 0, // Reducing balance loans don't have unearned interest
      totalForeclosureAmount: foreclosureAmount.toNumber(),
      savingsVsNormalClosure: futureInterest.toDecimalPlaces(2).toNumber(),
      remainingInstallments: remainingSchedule.length
    };
  }

  /**
   * Part-prepayment calculation
   * Reduces outstanding principal; recalculates EMI or tenure
   */
  static calculatePartPrepayment(loan, schedule, prepaymentAmount, today = new Date(), adjustType = 'REDUCE_TENURE') {
    const paidCount = schedule.filter(s => s.status === 'PAID').length;
    const outstandingPrincipal = new Decimal(
      paidCount > 0 ? schedule[paidCount - 1].closingBalance : loan.principal
    );

    const prepayAmt = new Decimal(prepaymentAmount);

    if (prepayAmt.gte(outstandingPrincipal)) {
      return {
        message: 'Prepayment amount >= outstanding. Consider full foreclosure.',
        suggestForeclosure: true
      };
    }

    const newPrincipal = outstandingPrincipal.minus(prepayAmt);
    const remainingMonths = loan.tenureMonths - paidCount;

    // Prepayment charge: 0% for floating, up to 2% for fixed (RBI)
    const prepayChargeRate = new Decimal(loan.prepaymentChargePercent || 0).div(100);
    const prepayCharge = prepayAmt.mul(prepayChargeRate).toDecimalPlaces(2);
    const gstOnCharge = prepayCharge.mul(0.18).toDecimalPlaces(2);

    let newEMI, newTenure;

    if (adjustType === 'REDUCE_EMI') {
      newTenure = remainingMonths;
      newEMI = this.calculateEMI(newPrincipal.toNumber(), loan.annualInterestRate, newTenure);
    } else {
      // REDUCE_TENURE: keep EMI same, reduce tenure
      const currentEMI = this.calculateEMI(loan.principal, loan.annualInterestRate, loan.tenureMonths);
      newEMI = currentEMI;
      newTenure = this.calculateTenureForEMI(newPrincipal.toNumber(), loan.annualInterestRate, currentEMI);
    }

    const tenureReduced = remainingMonths - newTenure;
    const interestSaved = this.calculateInterestSaved(
      outstandingPrincipal.toNumber(),
      newPrincipal.toNumber(),
      loan.annualInterestRate,
      remainingMonths
    );

    return {
      currentOutstandingPrincipal: outstandingPrincipal.toNumber(),
      prepaymentAmount: prepayAmt.toNumber(),
      prepaymentCharge: prepayCharge.toNumber(),
      gstOnCharge: gstOnCharge.toNumber(),
      totalAmountToPayNow: prepayAmt.plus(prepayCharge).plus(gstOnCharge).toDecimalPlaces(2).toNumber(),
      newOutstandingPrincipal: newPrincipal.toDecimalPlaces(2).toNumber(),
      adjustmentType: adjustType,
      newEMI: parseFloat(newEMI.toFixed(2)),
      newRemainingTenure: newTenure,
      tenureReducedByMonths: Math.max(0, tenureReduced),
      estimatedInterestSaved: interestSaved
    };
  }

  /**
   * Reverse-calculate tenure from EMI
   * n = -ln(1 - Pr/EMI) / ln(1+r)
   */
  static calculateTenureForEMI(principal, annualRate, emi) {
    const P = new Decimal(principal);
    const r = new Decimal(annualRate).div(100).div(12);
    const E = new Decimal(emi);

    const numerator = Decimal.ln(E.div(E.minus(P.mul(r))));
    const denominator = Decimal.ln(r.plus(1));

    return Math.ceil(numerator.div(denominator).toNumber());
  }

  static calculateInterestSaved(oldPrincipal, newPrincipal, annualRate, months) {
    const oldInterest = this.calculateEMI(oldPrincipal, annualRate, months) * months - oldPrincipal;
    const newInterest = this.calculateEMI(newPrincipal, annualRate, months) * months - newPrincipal;
    return parseFloat(Math.max(0, oldInterest - newInterest).toFixed(2));
  }

  /**
   * Loan summary with all current-time metrics
   */
  static getLoanSummary(loan, schedule, today = new Date()) {
    const paidInstallments = schedule.filter(s => s.status === 'PAID');
    const pendingInstallments = schedule.filter(s => s.status === 'PENDING' && new Date(s.dueDate) >= today);
    const overdueInstallments = schedule.filter(s =>
      s.status === 'PENDING' && new Date(s.dueDate) < today
    );

    const emi = this.calculateEMI(loan.principal, loan.annualInterestRate, loan.tenureMonths);
    const totalPayable = parseFloat((emi * loan.tenureMonths).toFixed(2));
    const totalInterest = parseFloat((totalPayable - loan.principal).toFixed(2));

    const paidPrincipal = paidInstallments.reduce((s, i) => s + i.principalComponent, 0);
    const paidInterest = paidInstallments.reduce((s, i) => s + i.interestComponent, 0);

    const outstandingPrincipal = paidInstallments.length > 0
      ? paidInstallments[paidInstallments.length - 1].closingBalance
      : loan.principal;

    const nextEMI = schedule.find(s => s.status === 'PENDING');

    const { totalPenalty } = this.calculatePenalty(loan, schedule, today);

    // Loan health score (0-100)
    const healthScore = this.calculateLoanHealthScore(loan, schedule, today);

    return {
      loanId: loan.loanId,
      customerName: loan.customerName,
      loanType: loan.loanType,
      bankAccountNumber: loan.bankAccountNumber,
      loanAccountNumber: loan.loanAccountNumber,
      status: loan.status,
      principalAmount: loan.principal,
      annualInterestRate: `${loan.annualInterestRate}%`,
      emi: parseFloat(emi.toFixed(2)),
      tenureMonths: loan.tenureMonths,
      disbursementDate: loan.disbursementDate,
      estimatedClosureDate: schedule[schedule.length - 1]?.dueDate,
      loanHealthScore: healthScore,
      outstandingPrincipal: parseFloat(outstandingPrincipal.toFixed(2)),
      totalAmountPayable: totalPayable,
      totalInterestPayable: totalInterest,
      paidPrincipal: parseFloat(paidPrincipal.toFixed(2)),
      paidInterest: parseFloat(paidInterest.toFixed(2)),
      totalPaid: parseFloat((paidPrincipal + paidInterest).toFixed(2)),
      remainingAmount: parseFloat((outstandingPrincipal + pendingInstallments.reduce((s, i) => s + i.interestComponent, 0)).toFixed(2)),
      totalPenalty,
      installmentsSummary: {
        total: loan.tenureMonths,
        paid: paidInstallments.length,
        pending: pendingInstallments.length,
        overdue: overdueInstallments.length
      },
      nextEMI: nextEMI ? {
        installmentNo: nextEMI.installmentNo,
        dueDate: nextEMI.dueDate,
        amount: nextEMI.emi,
        principalComponent: nextEMI.principalComponent,
        interestComponent: nextEMI.interestComponent
      } : null,
      overdueDetails: overdueInstallments.map(i => ({
        installmentNo: i.installmentNo,
        dueDate: i.dueDate,
        amount: i.emi,
        daysOverdue: Math.floor((today - new Date(i.dueDate)) / (1000 * 60 * 60 * 24))
      }))
    };
  }

  static calculateLoanHealthScore(loan, schedule, today) {
    const total = schedule.length;
    const overdue = schedule.filter(s => s.status === 'PENDING' && new Date(s.dueDate) < today).length;
    const paid = schedule.filter(s => s.status === 'PAID').length;

    if (overdue === 0) return 100;
    const overdueRatio = overdue / total;
    return Math.max(0, Math.round(100 - overdueRatio * 100 - (overdue > 3 ? 20 : 0)));
  }
}

module.exports = LoanEngine;
