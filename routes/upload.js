/**
 * Upload routes — handles file upload, OCR extraction, and preview.
 */
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const { ensureAuthenticated } = require('../middleware/auth');
const { ALLOWED_FILE_TYPES } = require('../config/dynamics');
const orchestrator = require('../agents/orchestrator');

const router = express.Router();

// ─── Multer Configuration ─────────────────────────────────────────────────────
const uploadsDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    // Create a session-specific subdirectory
    const sessionDir = path.join(uploadsDir, req.session.user?.email?.replace(/[^a-zA-Z0-9]/g, '_') || 'anonymous');
    if (!fs.existsSync(sessionDir)) {
      fs.mkdirSync(sessionDir, { recursive: true });
    }
    cb(null, sessionDir);
  },
  filename: (req, file, cb) => {
    const uniqueName = `${uuidv4()}${path.extname(file.originalname)}`;
    cb(null, uniqueName);
  },
});

const fileFilter = (req, file, cb) => {
  if (ALLOWED_FILE_TYPES.mimeTypes.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error(`File type '${file.mimetype}' is not supported. Allowed: images and PDFs.`), false);
  }
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: ALLOWED_FILE_TYPES.maxFileSize,
    files: ALLOWED_FILE_TYPES.maxFiles,
  },
});

// ─── Upload Page ──────────────────────────────────────────────────────────────
router.get('/', ensureAuthenticated, (req, res) => {
  res.render('upload', {
    title: 'Upload Receipts',
    pendingItems: req.session.pendingExpenses || [],
  });
});

// In-memory job store for SSE progress (keyed by jobId)
const jobStore = new Map();

// ─── Handle File Upload — save files and return a jobId ───────────────────────
router.post('/', ensureAuthenticated, (req, res) => {
  upload.array('receipts', ALLOWED_FILE_TYPES.maxFiles)(req, res, async (err) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({ error: `File too large. Maximum size is ${ALLOWED_FILE_TYPES.maxFileSize / (1024 * 1024)} MB.` });
      } else if (err.code === 'LIMIT_FILE_COUNT') {
        return res.status(400).json({ error: `Too many files. Maximum is ${ALLOWED_FILE_TYPES.maxFiles} files.` });
      }
      return res.status(400).json({ error: `Upload error: ${err.message}` });
    }

    if (err) {
      return res.status(400).json({ error: err.message });
    }

    if (!req.files || req.files.length === 0) {
      return res.status(400).json({ error: 'Please select at least one file to upload.' });
    }

    const category = req.body.category || 'meal';
    const jobId = uuidv4();

    // Store job info for the SSE endpoint to pick up
    jobStore.set(jobId, {
      files: req.files.map((file) => ({
        filePath: file.path,
        originalName: file.originalname,
        categoryHint: category,
      })),
      category,
      sessionId: req.sessionID,
      status: 'pending',
    });

    // Clean up old jobs after 5 minutes
    setTimeout(() => jobStore.delete(jobId), 5 * 60 * 1000);

    return res.json({ jobId, fileCount: req.files.length });
  });
});

// ─── SSE Progress Endpoint — streams agent pipeline progress ─────────────────
router.get('/progress/:jobId', ensureAuthenticated, async (req, res) => {
  const { jobId } = req.params;
  const job = jobStore.get(jobId);

  if (!job) {
    return res.status(404).json({ error: 'Job not found' });
  }

  // Set SSE headers
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const sendEvent = (data) => {
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  job.status = 'running';

  try {
    // Run the multi-agent pipeline with progress callback
    const userName = req.session.user?.name || 'User';
    const report = await orchestrator.processMultipleReceipts(job.files, (event) => {
      sendEvent(event);
    }, userName);

    // Store results in the session
    req.session.agentReport = report;
    req.session.crmVerification = report.crmVerification || null;

    if (!req.session.pendingExpenses) {
      req.session.pendingExpenses = [];
    }
    const mappedItems = report.rows.map((row, idx) => ({
      id: row.expenseId,
      category: row.billType === 'Hotel' ? 'hotel' : row.billType === 'Airfare' ? 'flight' : row.billType === 'Car Rental' ? 'car_rental' : 'meal',
      amount: row.billAmount,
      currency: row.currency || report.currency,
      transactionDate: row.date,
      description: `${row.billType} expense from ${row.vendor || 'unknown vendor'}`,
      merchantName: row.vendor,
      vendorName: row.vendor,
      originalName: row.fileName,
      filePath: report.records?.[idx]?.filePath || '',
      billType: row.billType,
      needsManualEntry: false,
      uploadedAt: new Date().toISOString(),
    }));
    req.session.pendingExpenses.push(...mappedItems);

    // Save pipeline execution to history
    if (!req.session.pipelineHistory) {
      req.session.pipelineHistory = [];
    }
    req.session.pipelineHistory.unshift({
      id: report.reportExpenseId,
      timestamp: new Date().toISOString(),
      fileCount: job.files.length,
      fileNames: job.files.map(f => f.originalName),
      category: job.category,
      itemCount: report.itemCount,
      totalAmount: report.totalAmount,
      currency: report.currency || 'INR',
      agentLog: report.agentLog || [],
      rows: report.rows || [],
      status: 'completed',
    });

    // Save session before sending the final event
    req.session.save(() => {
      sendEvent({
        step: 'redirect',
        status: 'completed',
        redirectUrl: '/upload/review',
        message: `${report.itemCount} file(s) processed. Report ID: ${report.reportExpenseId}`,
      });
      res.end();
    });

    job.status = 'completed';
    jobStore.delete(jobId);
  } catch (error) {
    console.error('Pipeline error:', error);
    sendEvent({
      step: 'error',
      status: 'failed',
      detail: error.message || 'An error occurred while processing your files.',
    });
    res.end();
    job.status = 'failed';
    jobStore.delete(jobId);
  }
});

// ─── Review Extracted Data ────────────────────────────────────────────────────
router.get('/review', ensureAuthenticated, (req, res) => {
  const pendingItems = req.session.pendingExpenses || [];
  const agentReport = req.session.agentReport || null;

  if (pendingItems.length === 0 && !agentReport) {
    req.flash('info', 'No pending expenses to review. Please upload receipts first.');
    return res.redirect('/upload');
  }

  res.render('review', {
    title: 'Review Expenses',
    items: pendingItems,
    agentReport,
  });
});

// ─── Update a Pending Expense Item ────────────────────────────────────────────
router.post('/update/:itemId', ensureAuthenticated, (req, res) => {
  const { itemId } = req.params;
  const items = req.session.pendingExpenses || [];
  const itemIndex = items.findIndex((i) => i.id === itemId);

  if (itemIndex === -1) {
    req.flash('error', 'Expense item not found.');
    return res.redirect('/upload/review');
  }

  // Update with user-corrected values
  items[itemIndex] = {
    ...items[itemIndex],
    amount: parseFloat(req.body.amount) || items[itemIndex].amount,
    transactionDate: req.body.transactionDate || items[itemIndex].transactionDate,
    description: req.body.description || items[itemIndex].description,
    merchantName: req.body.merchantName || items[itemIndex].merchantName,
    vendorName: req.body.vendorName || items[itemIndex].vendorName,
    category: req.body.category || items[itemIndex].category,
    currency: req.body.currency || items[itemIndex].currency,
    needsManualEntry: false,
  };

  req.session.pendingExpenses = items;
  req.flash('success', 'Expense item updated.');
  res.redirect('/upload/review');
});

// ─── Remove a Pending Expense Item ────────────────────────────────────────────
router.post('/remove/:itemId', ensureAuthenticated, (req, res) => {
  const { itemId } = req.params;
  const items = req.session.pendingExpenses || [];
  const item = items.find((i) => i.id === itemId);

  // Clean up the uploaded file
  if (item?.filePath && fs.existsSync(item.filePath)) {
    fs.unlinkSync(item.filePath);
  }

  req.session.pendingExpenses = items.filter((i) => i.id !== itemId);
  req.flash('success', 'Expense item removed.');
  res.redirect('/upload/review');
});

// ─── Clear All Pending Items ──────────────────────────────────────────────────
router.post('/clear', ensureAuthenticated, (req, res) => {
  const items = req.session.pendingExpenses || [];

  // Clean up all uploaded files
  for (const item of items) {
    if (item.filePath && fs.existsSync(item.filePath)) {
      fs.unlinkSync(item.filePath);
    }
  }

  req.session.pendingExpenses = [];
  req.flash('success', 'All pending expenses cleared.');
  res.redirect('/upload');
});

// ─── Multer Error Handler ─────────────────────────────────────────────────────
router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    req.flash('error', `Upload error: ${err.message}`);
    return res.redirect('/upload');
  }
  next(err);
});

module.exports = router;
