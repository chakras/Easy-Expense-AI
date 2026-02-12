/**
 * Expense routes — dashboard and report history.
 * Output is displayed in the front-end (no external CRM submission).
 */
const express = require('express');
const { ensureAuthenticated } = require('../middleware/auth');

const router = express.Router();

// ─── Dashboard ────────────────────────────────────────────────────────────────
router.get('/dashboard', ensureAuthenticated, (req, res) => {
  const pendingCount = (req.session.pendingExpenses || []).length;

  res.render('dashboard', {
    title: 'Dashboard',
    pendingCount,
    recentReports: req.session.recentReports || [],
  });
});

// ─── Finalize Report (save to session history) ───────────────────────────────
router.post('/submit', ensureAuthenticated, (req, res) => {
  const pendingItems = req.session.pendingExpenses || [];
  const agentReport = req.session.agentReport || null;

  if (pendingItems.length === 0) {
    req.flash('error', 'No expense items to finalize. Please upload receipts first.');
    return res.redirect('/upload');
  }

  const reportName = req.body.reportName || `Expense Report - ${new Date().toLocaleDateString()}`;

  // Build a summary record and save to session history
  const totalAmount = pendingItems.reduce((sum, item) => sum + (parseFloat(item.amount) || 0), 0);
  const reportRecord = {
    reportId: agentReport?.reportExpenseId || require('uuid').v4(),
    reportName,
    itemCount: pendingItems.length,
    totalAmount: totalAmount.toFixed(2),
    currency: pendingItems[0]?.currency || 'INR',
    items: pendingItems.map((item) => ({
      billType: item.billType || item.category,
      amount: item.amount,
      vendor: item.merchantName || item.vendorName || '—',
      date: item.transactionDate,
      fileName: item.originalName,
    })),
    submittedAt: new Date().toISOString(),
  };

  if (!req.session.recentReports) {
    req.session.recentReports = [];
  }
  req.session.recentReports.unshift(reportRecord);

  // Clear pending items
  req.session.pendingExpenses = [];
  req.session.agentReport = null;

  req.flash('success', `Expense report "${reportName}" finalized successfully!`);

  res.render('report-success', {
    title: 'Report Finalized',
    report: reportRecord,
    reportName,
  });
});

// ─── View Past Reports (from session) ─────────────────────────────────────────
router.get('/history', ensureAuthenticated, (req, res) => {
  res.render('history', {
    title: 'Report History',
    reports: req.session.recentReports || [],
    pipelineHistory: req.session.pipelineHistory || [],
  });
});

module.exports = router;
