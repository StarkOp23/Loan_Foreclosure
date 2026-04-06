/**
 * servicerequest.js
 * Service Request (SR) module routes
 *
 * Endpoints:
 *   POST   /api/v1/sr/create?query=<user query>   → Create SR (query in params)
 *   PATCH  /api/v1/sr/close/:srId                 → Close SR by SR ID
 *   GET    /api/v1/sr/:srId                        → Get SR by ID
 *   GET    /api/v1/sr                              → List all SRs
 */

const express = require('express');
const router  = express.Router();
const SRStore = require('../store/SRStore');

/* ─────────────────────────────────────────
   POST /api/v1/sr/create
        /api/v1/sr/create?query=<text>

   Create a new Service Request.
   'query' is accepted from EITHER:
     • Request body  : { "query": "your question" }
     • URL parameter : ?query=your+question
   Body takes priority if both are provided.
───────────────────────────────────────── */
router.post('/create', (req, res) => {
  const query = (req.body?.query || req.query?.query || '').trim();

  if (!query) {
    return res.status(400).json({
      success: false,
      error:   'query is required — pass it in the request body or as a URL parameter.',
      examples: {
        body:  { query: 'I want to foreclose my home loan LN-2024-00001' },
        param: 'POST /api/v1/sr/create?query=I+want+to+foreclose+my+loan'
      }
    });
  }

  const sr = SRStore.createSR(query.trim());

  return res.status(201).json({
    success:      true,
    requestId:    req.requestId,
    message:      'Service Request created successfully.',

    srId:          sr.srId,
    userQuery:     sr.userQuery,
    description:   sr.description,
    severity:      sr.severity,
    status:        sr.status,
    creationDate:  sr.creationDate,
    creationTime:  sr.creationTime
  });
});

/* ─────────────────────────────────────────
   GET /api/v1/sr/close/:srId
       /api/v1/sr/close?srId=<id>

   Close an existing Service Request.
   GET method — no body supported.
   'srId' accepted from EITHER:
     • Route param   : /api/v1/sr/close/SR-20260323-0001
     • URL parameter : /api/v1/sr/close?srId=SR-20260323-0001
   Route param takes priority if both provided.
───────────────────────────────────────── */
router.get('/close',        handleClose);
router.get('/close/:srId',  handleClose);

function handleClose(req, res) {
  // GET has no body — pick from route param first, then URL param
  const srId   = (req.params?.srId || req.query?.srId || '').trim();
  const remarks = (req.query?.remarks || '').trim() || null;

  if (!srId) {
    return res.status(400).json({
      success: false,
      error:   'srId is required — pass it as a route segment or URL parameter.',
      examples: {
        routeParam: 'GET /api/v1/sr/close/SR-20260323-0001',
        urlParam:   'GET /api/v1/sr/close?srId=SR-20260323-0001'
      }
    });
  }

  const result = SRStore.closeSR(srId, remarks);

  if (!result) {
    return res.status(404).json({
      success: false,
      error:   'Service Request not found.',
      srId
    });
  }

  if (result.alreadyClosed) {
    return res.status(400).json({
      success:     false,
      error:       'Service Request is already closed.',
      srId,
      status:      'CLOSED',
      closureDate: result.sr.closureDate,
      closureTime: result.sr.closureTime
    });
  }

  const { sr } = result;
  return res.status(200).json({
    success:     true,
    requestId:   req.requestId,
    message:     'Service Request closed successfully.',
    srId:        sr.srId,
    status:      sr.status,
    closureDate: sr.closureDate,
    closureTime: sr.closureTime,
    remarks:     sr.remarks
  });
}

/* ─────────────────────────────────────────
   GET /api/v1/sr/:srId
   Fetch a single SR by its SR ID.
───────────────────────────────────────── */
router.get('/:srId', (req, res) => {
  const sr = SRStore.getSR(req.params.srId);

  if (!sr) {
    return res.status(404).json({
      success: false,
      error:   'Service Request not found.',
      srId:    req.params.srId
    });
  }

  return res.status(200).json({
    success:   true,
    requestId: req.requestId,
    sr: {
      srId:         sr.srId,
      userQuery:    sr.userQuery,
      description:  sr.description,
      severity:     sr.severity,
      status:       sr.status,
      creationDate: sr.creationDate,
      creationTime: sr.creationTime,
      closureDate:  sr.closureDate,
      closureTime:  sr.closureTime,
      remarks:      sr.remarks
    }
  });
});

/* ─────────────────────────────────────────
   GET /api/v1/sr
   List all SRs. Optional filter: ?status=OPEN|CLOSED
───────────────────────────────────────── */
router.get('/', (req, res) => {
  const { status } = req.query;
  const srs = SRStore.getAllSRs(status || null);

  return res.status(200).json({
    success:   true,
    requestId: req.requestId,
    count:     srs.length,
    filter:    status ? status.toUpperCase() : 'ALL',
    srs:       srs.map(sr => ({
      srId:         sr.srId,
      userQuery:    sr.userQuery,
      severity:     sr.severity,
      status:       sr.status,
      creationDate: sr.creationDate,
      creationTime: sr.creationTime,
      closureDate:  sr.closureDate  || null,
      closureTime:  sr.closureTime  || null
    }))
  });
});

module.exports = router;
