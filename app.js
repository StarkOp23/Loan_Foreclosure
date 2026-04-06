const express = require('express');
const cors    = require('cors');
const helmet  = require('helmet');
const morgan  = require('morgan');
const path    = require('path');
const { v4: uuidv4 } = require('uuid');

const loanRoutes        = require('./routes/loans');
const emiRoutes         = require('./routes/emi');
const foreclosureRoutes = require('./routes/foreclosure');
const statementRoutes   = require('./routes/statement');
const srRoutes          = require('./routes/servicerequest');
const offerRoutes       = require('./routes/offers');
const errorHandler      = require('./middleware/errorHandler');

const app = express();

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: '*', methods: ['GET','POST','PATCH','PUT','DELETE','OPTIONS'], allowedHeaders: ['Content-Type','Authorization','x-request-id'] }));
app.use(morgan('combined'));
app.use(express.json());

app.use((req, res, next) => {
  req.requestId = req.headers['x-request-id'] || uuidv4();
  res.setHeader('x-request-id', req.requestId);
  res.setHeader('x-powered-by', 'LoanForeclosureService/1.0');
  next();
});

// Serve frontend
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => {
  res.json({ status: 'UP', timestamp: new Date().toISOString(), service: 'Loan Foreclosure REST Service', version: '1.0.0', env: process.env.NODE_ENV || 'production' });
});

app.use('/api/v1/loans',       loanRoutes);
app.use('/api/v1/emi',         emiRoutes);
app.use('/api/v1/foreclosure', foreclosureRoutes);
app.use('/api/v1/statement',   statementRoutes);
app.use('/api/v1/sr',          srRoutes);
app.use('/api/v1/offers',      offerRoutes);

app.post('/api/v1/oracle/webhook', (req, res) => {
  const { action, loanId, payload } = req.body;
  res.json({ requestId: req.requestId, action, loanId, status: 'RECEIVED', timestamp: new Date().toISOString() });
});

// Catch-all: serve index.html for any non-API route
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use(errorHandler);

const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🏦 Loan Foreclosure Service`);
  console.log(`🚀 Running on port ${PORT}`);
  console.log(`💚 Health: http://localhost:${PORT}/health`);
  console.log(`🌐 Frontend: http://localhost:${PORT}`);
  console.log(`📋 API: http://localhost:${PORT}/api/v1\n`);
});

module.exports = app;
