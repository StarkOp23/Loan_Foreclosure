const validateLoanCreate = (req, res, next) => {
  const required = [
    'customerId', 'customerName', 'panNumber',
    'bankAccountNumber', 'bankName', 'loanAccountNumber',
    'loanType', 'principal', 'annualInterestRate',
    'tenureMonths', 'disbursementDate', 'emiDay'
  ];

  const missing = required.filter(f => !req.body[f]);
  if (missing.length > 0) {
    return res.status(400).json({
      error: 'Missing required fields',
      missing
    });
  }

  const { principal, annualInterestRate, tenureMonths, emiDay } = req.body;

  if (principal <= 0) return res.status(400).json({ error: 'principal must be > 0' });
  if (annualInterestRate <= 0 || annualInterestRate > 50) return res.status(400).json({ error: 'annualInterestRate must be between 0 and 50' });
  if (tenureMonths < 1 || tenureMonths > 360) return res.status(400).json({ error: 'tenureMonths must be between 1 and 360' });
  if (emiDay < 1 || emiDay > 31) return res.status(400).json({ error: 'emiDay must be between 1 and 31' });

  const validLoanTypes = ['HOME_LOAN', 'PERSONAL_LOAN', 'CAR_LOAN', 'EDUCATION_LOAN', 'BUSINESS_LOAN', 'GOLD_LOAN', 'LAP'];
  if (!validLoanTypes.includes(req.body.loanType)) {
    return res.status(400).json({ error: `loanType must be one of: ${validLoanTypes.join(', ')}` });
  }

  next();
};

module.exports = { validateLoanCreate };
