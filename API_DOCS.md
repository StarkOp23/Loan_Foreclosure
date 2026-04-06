# Loan Foreclosure REST Service
### Oracle CX Integration — Node.js API Documentation

---

## Overview

This REST service provides all loan lifecycle calculations required by the **Oracle CX Loan Foreclosure Agent**. It is built on Node.js/Express and implements RBI-standard financial calculations using reducing balance method with `decimal.js` for precision arithmetic.

**Base URL:** `http://localhost:3000/api/v1`

---

## Architecture

```
┌───────────────────────────────────────────────────────────────┐
│                     Oracle CX Agent                           │
│         (Loan Foreclosure Conversation Flow)                  │
└───────────────────────┬───────────────────────────────────────┘
                        │ REST/JSON
                        ▼
┌───────────────────────────────────────────────────────────────┐
│              Loan Foreclosure REST Service                     │
│                                                               │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────────────┐  │
│  │  /loans      │  │ /foreclosure │  │  /emi             │  │
│  │  /statement  │  │  /prepayment │  │  /statement       │  │
│  └──────────────┘  └──────────────┘  └───────────────────┘  │
│                                                               │
│  ┌─────────────────────────────────────────────────────────┐ │
│  │              LoanEngine.js (Core Calculations)          │ │
│  │  • EMI (Reducing Balance)  • Amortization Schedule      │ │
│  │  • Penalty Calculation     • Foreclosure Amount         │ │
│  │  • Part-Prepayment         • Outstanding Balance        │ │
│  └─────────────────────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────────┘
```

---

## Quick Start

```bash
npm install
npm start
# Service running on http://localhost:3000
```

---

## Financial Formulas Used

### EMI (Reducing Balance)
```
EMI = P × r × (1+r)^n / ((1+r)^n - 1)

Where:
  P = Principal loan amount
  r = Monthly interest rate (Annual Rate / 12 / 100)
  n = Tenure in months
```

### Monthly Amortization
```
Interest Component  = Outstanding Balance × Monthly Rate
Principal Component = EMI - Interest Component
Closing Balance     = Opening Balance - Principal Component
```

### Foreclosure Amount
```
Total = Outstanding Principal
      + Accrued Interest (daily rate × days since last EMI)
      + Foreclosure Charge (% of outstanding principal)
      + GST on Foreclosure Charge (18%)
      + Penalty (if overdue EMIs exist)
```

### Penalty
```
Penalty = Overdue EMI × (Penalty Rate p.a. / 12 / 100) × Months Overdue
```

---

## Endpoints

---

### 🏥 Health Check

**GET** `/health`

```json
{
  "status": "UP",
  "timestamp": "2025-01-15T10:30:00.000Z",
  "service": "Loan Foreclosure REST Service",
  "version": "1.0.0"
}
```

---

### 💰 Loans

#### List All Loans
**GET** `/loans?customerId=CUST-001&status=ACTIVE`

#### Create Loan
**POST** `/loans`

```json
{
  "customerId": "CUST-004",
  "customerName": "Anjali Mehta",
  "panNumber": "RSTU1234V",
  "bankAccountNumber": "AXIS001234567",
  "bankName": "Axis Bank",
  "loanAccountNumber": "AXISHL2025004",
  "loanType": "HOME_LOAN",
  "principal": 3000000,
  "annualInterestRate": 8.9,
  "tenureMonths": 180,
  "disbursementDate": "2025-01-15",
  "emiDay": 10,
  "penaltyRatePerAnnum": 24,
  "foreclosureChargePercent": 2,
  "prepaymentChargePercent": 0
}
```

**loanType values:** `HOME_LOAN | PERSONAL_LOAN | CAR_LOAN | EDUCATION_LOAN | BUSINESS_LOAN | GOLD_LOAN | LAP`

#### Get Loan Details (Real-time Summary)
**GET** `/loans/:loanId`

Returns complete loan summary with outstanding balance, next EMI, overdue details, loan health score.

#### Get Loan by Account Number
**GET** `/loans/account/:accountNumber`

Works with both `loanAccountNumber` and `bankAccountNumber`.

#### Get Amortization Schedule
**GET** `/loans/:loanId/amortization`

Returns full month-by-month schedule with principal/interest split.

#### Mark EMI as Paid
**PATCH** `/loans/:loanId/emi/:installmentNo/pay`

```json
{ "paidAmount": 28500.00 }
```

---

### 📅 EMI

#### Calculate EMI (No Loan Required)
**POST** `/emi/calculate`

```json
{
  "principal": 1000000,
  "annualInterestRate": 9.5,
  "tenureMonths": 120
}
```

**Response:**
```json
{
  "monthlyEMI": 12940.19,
  "totalPayable": 1552822.80,
  "totalInterest": 552822.80,
  "interestToLoanRatio": "55.28%"
}
```

#### Upcoming EMIs
**GET** `/emi/:loanId/upcoming?count=6`

#### EMI Payment History
**GET** `/emi/:loanId/history`

#### Overdue EMIs with Penalty
**GET** `/emi/:loanId/overdue`

```json
{
  "overdueInstallments": 2,
  "totalOverdueEMI": 26780.00,
  "totalPenalty": 534.20,
  "totalAmountDue": 27314.20,
  "penaltyRate": "24% p.a."
}
```

---

### 🔒 Foreclosure

#### Get Foreclosure Quote (Today)
**GET** `/foreclosure/:loanId/quote`

Primary endpoint for Oracle CX agent. Returns real-time foreclosure amount.

```json
{
  "quoteType": "FULL_FORECLOSURE",
  "quoteDate": "2025-01-15",
  "quoteValidTill": "2025-01-22",
  "loanDetails": { ... },
  "foreclosureBreakdown": {
    "outstandingPrincipal": 4250000.00,
    "accruedInterest": 12458.90,
    "foreclosureCharge": 85000.00,
    "gstOnForeclosureCharge": 15300.00,
    "penaltyCharges": 0.00,
    "totalForeclosureAmount": 4362758.90
  },
  "savings": {
    "remainingInstallments": 216,
    "interestYouWouldHavePaid": 2840000.00,
    "netSavingByForeclosure": 2739700.00
  },
  "paymentInstructions": {
    "payTo": "State Bank of India",
    "amountToTransfer": 4362758.90,
    "referenceNumber": "FC-LN-2024-00001-1736932200000"
  }
}
```

#### Future-Dated Foreclosure Quote
**GET** `/foreclosure/:loanId/quote/date/2025-06-01`

#### Execute Foreclosure
**POST** `/foreclosure/:loanId/execute`

Marks all remaining EMIs as FORECLOSED, closes the loan, generates NOC reference.

#### Part-Prepayment Quote & Execution
**POST** `/foreclosure/:loanId/prepayment`

```json
{
  "prepaymentAmount": 500000,
  "adjustType": "REDUCE_TENURE",
  "execute": false
}
```

`adjustType`: `REDUCE_TENURE` (keep EMI same) | `REDUCE_EMI` (keep tenure same)

```json
{
  "prepaymentQuote": {
    "currentOutstandingPrincipal": 4250000,
    "prepaymentAmount": 500000,
    "prepaymentCharge": 0,
    "newOutstandingPrincipal": 3750000,
    "newRemainingTenure": 185,
    "tenureReducedByMonths": 31,
    "estimatedInterestSaved": 280000
  }
}
```

---

### 📄 Statements

#### Annual Loan Statement (IT Returns)
**GET** `/statement/:loanId/annual?year=2025`

Returns FY summary with **Section 80C** and **Section 24(b)** eligible amounts.

#### Outstanding Balance Statement
**GET** `/statement/:loanId/outstanding`

#### Interest Certificate
**GET** `/statement/:loanId/interest-certificate?year=2025`

---

## Oracle CX Integration Guide

### Recommended REST Connectors in Oracle CX

```
1. Loan Lookup         → GET /loans/account/{accountNumber}
2. Foreclosure Quote   → GET /foreclosure/{loanId}/quote
3. EMI Schedule        → GET /emi/{loanId}/upcoming
4. Overdue Check       → GET /emi/{loanId}/overdue
5. Execute Foreclosure → POST /foreclosure/{loanId}/execute
6. Prepayment Quote    → POST /foreclosure/{loanId}/prepayment
```

### Sample Oracle CX Flow
```
Customer: "I want to close my loan"
    │
    ├─ Extract account number from context
    │
    ├─ GET /loans/account/{accountNumber}
    │    → Retrieve loanId, customerName, outstanding
    │
    ├─ GET /foreclosure/{loanId}/quote
    │    → Get exact foreclosure amount (valid for 7 days)
    │
    ├─ Present breakdown to customer
    │
    ├─ On confirmation: POST /foreclosure/{loanId}/execute
    │
    └─ Issue NOC reference number
```

### Authentication (Production)
Add to request headers:
```
Authorization: Bearer <JWT_TOKEN>
X-API-Key: <YOUR_API_KEY>
X-Request-ID: <UUID>
```

---

## Error Responses

```json
{
  "error": "Loan not found",
  "loanId": "LN-2024-99999",
  "requestId": "550e8400-e29b-41d4-a716-446655440000"
}
```

| Code | Meaning |
|------|---------|
| 200  | Success |
| 201  | Loan Created |
| 400  | Bad Request / Validation Error |
| 404  | Loan / Resource Not Found |
| 500  | Internal Server Error |

---

## Demo Loan IDs (Pre-seeded)

| Loan ID | Customer | Type | Rate | Status |
|---------|----------|------|------|--------|
| LN-2024-00001 | Rajesh Kumar Sharma | HOME_LOAN | 8.5% | ACTIVE |
| LN-2024-00002 | Priya Nair | PERSONAL_LOAN | 13.5% | ACTIVE (has overdue) |
| LN-2024-00003 | Mohammed Imran Sheikh | CAR_LOAN | 9.75% | ACTIVE |

---

*Service built for Oracle CX Loan Foreclosure Agent integration.*
*All calculations follow RBI guidelines and Indian banking standards.*
