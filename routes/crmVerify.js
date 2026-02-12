/**
 * CRM verification routes.
 *
 * GET  /crm-verify         — Show verification page with CRM "New" records vs uploaded data.
 * POST /crm-verify/match   — Run match logic, display results, and update matched records.
 */
const express = require('express');
const { ensureAuthenticated } = require('../middleware/auth');
const { verifyAgainstCRM, markAsUploaded, getAllNewRecords } = require('../services/sqlDatabase');

const router = express.Router();

// ─── Verification Page ────────────────────────────────────────────────────────
router.get('/', ensureAuthenticated, async (req, res) => {
  try {
    const crmRecords = await getAllNewRecords();
    const uploadedItems = req.session.pendingExpenses || [];
    const recentReports = req.session.recentReports || [];

    // Also include items from the most recent finalized report
    let allUploadedItems = [...uploadedItems];
    if (recentReports.length > 0) {
      const latest = recentReports[0];
      if (latest.items) {
        allUploadedItems.push(...latest.items.map((it) => ({
          billType: it.billType,
          amount: it.amount,
          category: it.billType,
          merchantName: it.vendor,
          originalName: it.fileName,
          transactionDate: it.date,
        })));
      }
    }

    res.render('crm-verify', {
      title: 'CRM Verification',
      crmRecords,
      uploadedItems: allUploadedItems,
      verificationResult: null,
      userName: req.session.user?.name || 'User',
    });
  } catch (error) {
    console.error('[CRM Verify] Error loading page:', error.message);
    req.flash('error', `Failed to connect to CRM database: ${error.message}`);
    res.redirect('/expenses/dashboard');
  }
});

// ─── Run Verification & Update ────────────────────────────────────────────────
router.post('/match', ensureAuthenticated, async (req, res) => {
  try {
    const userName = req.session.user?.name || 'User';
    const uploadedItems = req.session.pendingExpenses || [];
    const recentReports = req.session.recentReports || [];

    // Combine pending + most recent finalized items
    let allUploadedItems = [...uploadedItems];
    if (recentReports.length > 0) {
      const latest = recentReports[0];
      if (latest.items) {
        allUploadedItems.push(...latest.items.map((it) => ({
          billType: it.billType,
          amount: it.amount,
          category: it.billType,
          merchantName: it.vendor,
          originalName: it.fileName,
          transactionDate: it.date,
        })));
      }
    }

    if (allUploadedItems.length === 0) {
      req.flash('error', 'No uploaded expense data to verify. Please upload receipts first.');
      return res.redirect('/crm-verify');
    }

    // Run verification
    const result = await verifyAgainstCRM(userName, allUploadedItems);

    // If there are matches, update those CRM records to "Uploaded"
    let updatedCount = 0;
    if (result.matches.length > 0) {
      const matchedIds = result.matches.map((m) => m.crmRecord.ExpenseID);
      updatedCount = await markAsUploaded(matchedIds);
      console.log(`[CRM Verify] Updated ${updatedCount} CRM record(s) to "Uploaded"`);
    }

    // Fetch updated CRM records to show final state
    const updatedCrmRecords = await getAllNewRecords();

    res.render('crm-verify', {
      title: 'CRM Verification — Results',
      crmRecords: updatedCrmRecords,
      uploadedItems: allUploadedItems,
      verificationResult: {
        ...result,
        updatedCount,
      },
      userName,
    });
  } catch (error) {
    console.error('[CRM Verify] Match error:', error.message);
    req.flash('error', `CRM verification failed: ${error.message}`);
    res.redirect('/crm-verify');
  }
});

module.exports = router;
