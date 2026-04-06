/**
 * LoanStore.js
 * In-memory data store for loans and EMI schedules
 * In production: replace with Oracle DB / MongoDB
 */

const { v4: uuidv4 } = require('uuid');
const LoanEngine = require('../engine/LoanEngine');

class LoanStore {
  constructor() {
    this.loans = new Map();
    this.schedules = new Map();
    this._seedData();
  }

  _seedData() {
    const seedLoans = [
      {
        loanId: 'LN-2024-00001',
        customerId: 'CUST-001',
        customerName: 'Rajesh Kumar Sharma',
        panNumber: 'ABCDE1234F',
        bankAccountNumber: 'SBI000123456789',
        bankName: 'State Bank of India',
        loanAccountNumber: 'SBIHL2024001',
        loanType: 'HOME_LOAN',
        principal: 5000000,
        annualInterestRate: 8.5,
        tenureMonths: 240,
        disbursementDate: '2023-04-01',
        emiDay: 5,
        status: 'ACTIVE',
        penaltyRatePerAnnum: 24,
        foreclosureChargePercent: 2,
        prepaymentChargePercent: 0,
        interestType: 'REDUCING_BALANCE',
        contactEmail: 'rajesh.sharma@email.com',
        contactPhone: '+91-9876543210'
      },
      {
        loanId: 'LN-2024-00002',
        customerId: 'CUST-002',
        customerName: 'Priya Nair',
        panNumber: 'FGHIJ5678K',
        bankAccountNumber: 'HDFC009876543',
        bankName: 'HDFC Bank',
        loanAccountNumber: 'HDFCPL2024002',
        loanType: 'PERSONAL_LOAN',
        principal: 500000,
        annualInterestRate: 13.5,
        tenureMonths: 48,
        disbursementDate: '2024-01-15',
        emiDay: 15,
        status: 'ACTIVE',
        penaltyRatePerAnnum: 30,
        foreclosureChargePercent: 4,
        prepaymentChargePercent: 2,
        interestType: 'REDUCING_BALANCE',
        contactEmail: 'priya.nair@email.com',
        contactPhone: '+91-9123456789'
      },
      {
        loanId: 'LN-2024-00003',
        customerId: 'CUST-003',
        customerName: 'Mohammed Imran Sheikh',
        panNumber: 'LMNOP9012Q',
        bankAccountNumber: 'ICICI007654321',
        bankName: 'ICICI Bank',
        loanAccountNumber: 'ICICICAL2024003',
        loanType: 'CAR_LOAN',
        principal: 800000,
        annualInterestRate: 9.75,
        tenureMonths: 60,
        disbursementDate: '2022-08-10',
        emiDay: 10,
        status: 'ACTIVE',
        penaltyRatePerAnnum: 24,
        foreclosureChargePercent: 2,
        prepaymentChargePercent: 2,
        interestType: 'REDUCING_BALANCE',
        contactEmail: 'imran.sheikh@email.com',
        contactPhone: '+91-9988776655'
      }
    ];

    seedLoans.forEach(loan => {
      this.loans.set(loan.loanId, loan);
      const schedule = LoanEngine.generateAmortizationSchedule(loan);

      // Mark past EMIs as PAID for realistic demo
      const today = new Date();
      schedule.forEach(inst => {
        if (new Date(inst.dueDate) < today) {
          // Simulate some overdue for CUST-002
          if (loan.loanId === 'LN-2024-00002' &&
            Math.floor((today - new Date(inst.dueDate)) / (1000*60*60*24)) < 45) {
            inst.status = 'OVERDUE';
          } else {
            inst.status = 'PAID';
            inst.paidDate = inst.dueDate;
            inst.paidAmount = inst.emi;
          }
        }
      });

      this.schedules.set(loan.loanId, schedule);
    });
  }

  createLoan(loanData) {
    const loanId = `LN-${new Date().getFullYear()}-${String(this.loans.size + 1).padStart(5, '0')}`;
    const loan = {
      loanId,
      ...loanData,
      status: 'ACTIVE',
      createdAt: new Date().toISOString(),
      penaltyRatePerAnnum: loanData.penaltyRatePerAnnum || 24,
      foreclosureChargePercent: loanData.foreclosureChargePercent || 2,
      prepaymentChargePercent: loanData.prepaymentChargePercent || 0,
      interestType: 'REDUCING_BALANCE'
    };

    this.loans.set(loanId, loan);
    const schedule = LoanEngine.generateAmortizationSchedule(loan);
    this.schedules.set(loanId, schedule);

    return { loan, schedule };
  }

  getLoan(loanId) {
    return this.loans.get(loanId) || null;
  }

  getLoanByAccountNumber(accountNo) {
    for (const loan of this.loans.values()) {
      if (loan.loanAccountNumber === accountNo || loan.bankAccountNumber === accountNo) {
        return loan;
      }
    }
    return null;
  }

  getSchedule(loanId) {
    return this.schedules.get(loanId) || null;
  }

  getAllLoans(customerId = null) {
    const loans = Array.from(this.loans.values());
    if (customerId) return loans.filter(l => l.customerId === customerId);
    return loans;
  }

  updateEMIStatus(loanId, installmentNo, status, paidAmount = null) {
    const schedule = this.schedules.get(loanId);
    if (!schedule) return null;

    const inst = schedule.find(i => i.installmentNo === installmentNo);
    if (!inst) return null;

    inst.status = status;
    if (paidAmount) {
      inst.paidAmount = paidAmount;
      inst.paidDate = new Date().toISOString().split('T')[0];
    }

    return inst;
  }

  closeLoan(loanId) {
    const loan = this.loans.get(loanId);
    if (!loan) return null;
    loan.status = 'CLOSED';
    loan.closedDate = new Date().toISOString().split('T')[0];
    return loan;
  }
}

module.exports = new LoanStore(); // Singleton
