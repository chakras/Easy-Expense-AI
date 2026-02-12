/**
 * Multi-Agent Orchestrator.
 *
 * Coordinates the three Semantic Kernel agents in a pipeline:
 *
 *   ┌──────────┐      ┌─────────────────────┐      ┌───────────┐
 *   │ OCR Agent│─────►│ Classification Agent │─────►│ CRM Agent │
 *   └──────────┘      └─────────────────────┘      └───────────┘
 *    Extracts data      Classifies as Hotel /        Generates Expense ID,
 *    from receipt        Airfare / Car Rental         builds tabular output
 *
 * Each agent has its own Semantic Kernel instance with dedicated plugins.
 * Data flows sequentially: OCR → Classification → CRM.
 *
 * Supports an optional `onProgress(event)` callback for real-time UI updates.
 */
const ocrAgent = require('./ocrAgent');
const classificationAgent = require('./classificationAgent');
const costAnalysisAgent = require('./costAnalysisAgent');
const crmAgent = require('./crmAgent');
const { verifyAgainstCRM, markAsUploaded } = require('../services/sqlDatabase');

class AgentOrchestrator {
  constructor() {
    this.name = 'AgentOrchestrator';
  }

  /**
   * Emit a progress event (no-op if no callback provided).
   */
  _emit(onProgress, event) {
    if (typeof onProgress === 'function') {
      try { onProgress(event); } catch { /* ignore */ }
    }
  }

  /**
   * Process multiple receipts through the pipeline and produce a unified report.
   * @param {Array<Object>} files      - Array of { filePath, originalName, categoryHint }.
   * @param {Function}      [onProgress] - Optional callback: (event) => void.
   * @param {string}        [userName]   - Current user's display name (for CRM verification).
   *   event shape: { step, agent, status, fileIndex, fileCount, fileName, detail, timestamp }
   * @returns {Object} Full expense report with table rows and agent log.
   */
  async processMultipleReceipts(files, onProgress, userName) {
    const totalFiles = files.length;

    console.log(`\n${'═'.repeat(60)}`);
    console.log(`[${this.name}] Processing ${totalFiles} receipt(s) through multi-agent pipeline`);
    console.log(`${'═'.repeat(60)}\n`);

    this._emit(onProgress, {
      step: 'start',
      agent: 'Orchestrator',
      status: 'running',
      fileCount: totalFiles,
      timestamp: Date.now(),
    });

    const allResults = [];
    const fullAgentLog = [];

    // ── Process each file through OCR → Classification ───────────────────
    for (let i = 0; i < totalFiles; i++) {
      const { filePath, originalName, categoryHint } = files[i];
      console.log(`\n── Receipt ${i + 1}/${totalFiles}: ${originalName} ──\n`);

      // ── OCR Agent ─────────────────────────────────────────────────────
      this._emit(onProgress, {
        step: 'ocr',
        agent: 'OCR Agent',
        status: 'running',
        fileIndex: i,
        fileCount: totalFiles,
        fileName: originalName,
        detail: `Extracting data from ${originalName}...`,
        timestamp: Date.now(),
      });

      console.log(`  [OCR Agent] Extracting...`);
      const startOCR = Date.now();
      const ocrResult = await ocrAgent.process(filePath, originalName, categoryHint);
      const ocrDuration = Date.now() - startOCR;

      fullAgentLog.push({ file: originalName, agent: 'OCR Agent', status: 'done', duration: `${ocrDuration}ms` });

      this._emit(onProgress, {
        step: 'ocr',
        agent: 'OCR Agent',
        status: 'completed',
        fileIndex: i,
        fileCount: totalFiles,
        fileName: originalName,
        detail: `Extracted: vendor="${ocrResult.merchantName || ocrResult.vendorName || 'N/A'}", total=${ocrResult.total || 0}`,
        duration: ocrDuration,
        timestamp: Date.now(),
      });

      // ── Classification Agent ──────────────────────────────────────────
      this._emit(onProgress, {
        step: 'classification',
        agent: 'Classification Agent',
        status: 'running',
        fileIndex: i,
        fileCount: totalFiles,
        fileName: originalName,
        detail: `Classifying receipt from ${ocrResult.merchantName || ocrResult.vendorName || 'unknown'}...`,
        timestamp: Date.now(),
      });

      console.log(`  [Classification Agent] Classifying...`);
      const startClassify = Date.now();
      const classifiedResult = await classificationAgent.classify(ocrResult);
      const classifyDuration = Date.now() - startClassify;

      fullAgentLog.push({
        file: originalName,
        agent: 'Classification Agent',
        status: 'done',
        result: classifiedResult.billType,
        duration: `${classifyDuration}ms`,
      });

      this._emit(onProgress, {
        step: 'classification',
        agent: 'Classification Agent',
        status: 'completed',
        fileIndex: i,
        fileCount: totalFiles,
        fileName: originalName,
        detail: `Classified as: ${classifiedResult.billType}`,
        duration: classifyDuration,
        timestamp: Date.now(),
      });

      // ── Cost Analysis Agent ─────────────────────────────────────────
      this._emit(onProgress, {
        step: 'costAnalysis',
        agent: 'Cost Analysis Agent',
        status: 'running',
        fileIndex: i,
        fileCount: totalFiles,
        fileName: originalName,
        detail: `Analyzing total cost for ${classifiedResult.billType} expense...`,
        timestamp: Date.now(),
      });

      console.log(`  [Cost Analysis Agent] Determining final total cost...`);
      const startCost = Date.now();
      const analyzedResult = await costAnalysisAgent.analyzeTotal(classifiedResult);
      const costDuration = Date.now() - startCost;

      const costDetail = analyzedResult.costAnalysis?.adjusted
        ? `Adjusted total: ${analyzedResult.currency || 'INR'} ${analyzedResult.costAnalysis.originalTotal} → ${analyzedResult.costAnalysis.analyzedTotal}`
        : `Confirmed total: ${analyzedResult.currency || 'INR'} ${analyzedResult.total}`;

      fullAgentLog.push({
        file: originalName,
        agent: 'Cost Analysis Agent',
        status: 'done',
        result: costDetail,
        duration: `${costDuration}ms`,
      });

      this._emit(onProgress, {
        step: 'costAnalysis',
        agent: 'Cost Analysis Agent',
        status: 'completed',
        fileIndex: i,
        fileCount: totalFiles,
        fileName: originalName,
        detail: costDetail,
        duration: costDuration,
        timestamp: Date.now(),
      });

      allResults.push(analyzedResult);
    }

    // ── CRM Agent — process all items and produce unified table ──────────
    this._emit(onProgress, {
      step: 'crm',
      agent: 'CRM Agent',
      status: 'running',
      detail: `Building expense report for ${allResults.length} item(s)...`,
      timestamp: Date.now(),
    });

    console.log(`\n[CRM Agent] Building unified expense report table...\n`);
    const startCRM = Date.now();
    const report = await crmAgent.processAll(allResults);
    const crmDuration = Date.now() - startCRM;

    fullAgentLog.push({ agent: 'CRM Agent', status: 'done', items: report.itemCount, duration: `${crmDuration}ms` });

    this._emit(onProgress, {
      step: 'crm',
      agent: 'CRM Agent',
      status: 'completed',
      detail: `Report created with ${report.itemCount} item(s), total: ${report.currency} ${report.totalAmount.toFixed(2)}`,
      duration: crmDuration,
      timestamp: Date.now(),
    });

    report.agentLog = fullAgentLog;

    // ── CRM Verification — match against SQL DB ──────────────────────────
    this._emit(onProgress, {
      step: 'crmVerify',
      agent: 'CRM Verify',
      status: 'running',
      detail: `Verifying ${report.itemCount} item(s) against CRM database...`,
      timestamp: Date.now(),
    });

    console.log(`\n[CRM Verify] Checking against Azure SQL dbo.CRM table...\n`);
    const startVerify = Date.now();
    let crmVerification = null;

    try {
      // Build items in the format verifyAgainstCRM expects
      const uploadedItems = report.rows.map((row) => ({
        billType: row.billType,
        amount: row.billAmount,
        category: row.billType,
        merchantName: row.vendor,
        originalName: row.fileName,
      }));

      crmVerification = await verifyAgainstCRM(userName || 'User', uploadedItems);

      // Update matched records to "Uploaded"
      let updatedCount = 0;
      if (crmVerification.matches.length > 0) {
        const matchedIds = crmVerification.matches.map((m) => m.crmRecord.ExpenseID);
        updatedCount = await markAsUploaded(matchedIds);
        crmVerification.updatedCount = updatedCount;
        console.log(`[CRM Verify] ✔ ${crmVerification.matchCount} match(es), ${updatedCount} DB record(s) updated to "Uploaded"`);
      } else {
        crmVerification.updatedCount = 0;
        console.log(`[CRM Verify] ✖ No matching CRM records found`);
      }

      const verifyDuration = Date.now() - startVerify;
      fullAgentLog.push({
        agent: 'CRM Verify',
        status: 'done',
        result: `${crmVerification.matchCount} match(es), ${updatedCount} updated`,
        duration: `${verifyDuration}ms`,
      });

      this._emit(onProgress, {
        step: 'crmVerify',
        agent: 'CRM Verify',
        status: 'completed',
        detail: crmVerification.allMatched
          ? `CRM data matches the files uploaded! ${crmVerification.matchCount} record(s) verified & updated.`
          : crmVerification.matchCount > 0
            ? `Partial match: ${crmVerification.matchCount} of ${crmVerification.totalCRM} CRM record(s) matched & updated.`
            : `No matching CRM records found for this user.`,
        matchCount: crmVerification.matchCount,
        allMatched: crmVerification.allMatched,
        duration: verifyDuration,
        timestamp: Date.now(),
      });
    } catch (verifyError) {
      const verifyDuration = Date.now() - startVerify;
      console.error(`[CRM Verify] Error:`, verifyError.message);
      fullAgentLog.push({ agent: 'CRM Verify', status: 'error', result: verifyError.message, duration: `${verifyDuration}ms` });

      this._emit(onProgress, {
        step: 'crmVerify',
        agent: 'CRM Verify',
        status: 'completed',
        detail: `CRM verification skipped: ${verifyError.message}`,
        duration: verifyDuration,
        timestamp: Date.now(),
      });
    }

    report.crmVerification = crmVerification;
    report.agentLog = fullAgentLog;

    // ── Pipeline complete ────────────────────────────────────────────────
    this._emit(onProgress, {
      step: 'done',
      agent: 'Orchestrator',
      status: 'completed',
      detail: `All ${totalFiles} receipt(s) processed successfully`,
      reportId: report.reportExpenseId,
      timestamp: Date.now(),
    });

    console.log(`\n${'═'.repeat(60)}`);
    console.log(`[${this.name}] ✔ All ${totalFiles} receipt(s) processed successfully`);
    console.log(`  Report Expense ID: ${report.reportExpenseId}`);
    console.log(`  Total Amount: ${report.currency} ${report.totalAmount.toFixed(2)}`);
    if (crmVerification) {
      console.log(`  CRM Verification: ${crmVerification.matchCount} match(es), ${crmVerification.updatedCount || 0} updated`);
    }
    console.log(`${'═'.repeat(60)}\n`);

    return report;
  }
}

module.exports = new AgentOrchestrator();
