/**
 * SRStore.js
 * In-memory store for Service Requests (SRs)
 * In production: replace with Oracle DB / MongoDB
 */

const { v4: uuidv4 } = require('uuid');

class SRStore {
  constructor() {
    this.srs = new Map();
  }

  /**
   * Auto-detect severity from user query keywords
   * CRITICAL  → account blocked, fraud, unable to pay, legal
   * HIGH      → foreclosure, overdue, penalty, urgent, cannot access
   * MEDIUM    → EMI, schedule, statement, prepayment, interest
   * LOW       → general query, information, know, help, update
   */
  _detectSeverity(query) {
    const q = query.toLowerCase();

    const criticalKw = ['fraud', 'block', 'blocked', 'stolen', 'legal', 'court', 'cheat', 'scam', 'unable to pay', 'bankrupt'];
    const highKw     = ['foreclose', 'foreclosure', 'overdue', 'penalty', 'urgent', 'immediate', 'cannot access', 'not working', 'dispute', 'wrong amount', 'incorrect'];
    const mediumKw   = ['emi', 'schedule', 'statement', 'prepayment', 'interest', 'certificate', 'noc', 'receipt', 'account', 'loan', 'balance', 'outstanding'];

    if (criticalKw.some(k => q.includes(k))) return 'CRITICAL';
    if (highKw.some(k => q.includes(k)))     return 'HIGH';
    if (mediumKw.some(k => q.includes(k)))   return 'MEDIUM';
    return 'LOW';
  }

  /**
   * Generate SR ID — format: SR-YYYYMMDD-XXXX
   */
  _generateSRId() {
    const date = new Date();
    const datePart = date.toISOString().slice(0, 10).replace(/-/g, '');
    const seq = String(this.srs.size + 1).padStart(4, '0');
    return `SR-${datePart}-${seq}`;
  }

  /**
   * Create a new Service Request
   */
  createSR(query) {
    const now      = new Date();
    const srId     = this._generateSRId();
    const severity = this._detectSeverity(query);

    const sr = {
      srId,
      userQuery:    query,
      description:  query,
      severity,
      status:       'OPEN',
      creationDate: now.toISOString().split('T')[0],
      creationTime: now.toTimeString().split(' ')[0],
      createdAt:    now.toISOString(),
      closureDate:  null,
      closureTime:  null,
      closedAt:     null,
      remarks:      null
    };

    this.srs.set(srId, sr);
    return sr;
  }

  /**
   * Get SR by ID
   */
  getSR(srId) {
    return this.srs.get(srId) || null;
  }

  /**
   * Get all SRs (optionally filtered by status)
   */
  getAllSRs(status = null) {
    const all = Array.from(this.srs.values()).sort(
      (a, b) => new Date(b.createdAt) - new Date(a.createdAt)
    );
    return status ? all.filter(sr => sr.status === status.toUpperCase()) : all;
  }

  /**
   * Close an SR by ID
   */
  closeSR(srId, remarks = null) {
    const sr = this.srs.get(srId);
    if (!sr) return null;
    if (sr.status === 'CLOSED') return { alreadyClosed: true, sr };

    const now = new Date();
    sr.status      = 'CLOSED';
    sr.closureDate = now.toISOString().split('T')[0];
    sr.closureTime = now.toTimeString().split(' ')[0];
    sr.closedAt    = now.toISOString();
    sr.remarks     = remarks || 'Closed by user request';

    return { alreadyClosed: false, sr };
  }
}

module.exports = new SRStore(); // Singleton
