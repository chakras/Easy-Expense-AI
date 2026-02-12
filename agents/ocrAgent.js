/**
 * OCR Agent — Extracts receipt data using Azure AI Document Intelligence.
 *
 * Workflow:
 *  1. Receives an uploaded file path
 *  2. Calls Azure AI Document Intelligence directly (no LLM) to extract text & fields
 *  3. Structures the extracted data into a clean JSON object
 *  4. Passes the structured result to the Classification Agent
 *
 * NOTE: This agent does NOT use the LLM / Semantic Kernel for extraction.
 *       It relies solely on Document Intelligence (prebuilt-receipt / prebuilt-invoice).
 */
const documentIntelligence = require('../services/documentIntelligence');
const fs = require('fs');

class OCRAgent {
  constructor() {
    this.name = 'OCRAgent';
  }

  /**
   * Run the OCR Agent on a single file.
   * Calls Document Intelligence directly and structures the result.
   *
   * @param {string} filePath  - Absolute path to the uploaded file.
   * @param {string} originalName - Original file name for display.
   * @param {string} categoryHint - User-selected category hint.
   * @returns {Object} Structured OCR extraction result.
   */
  async process(filePath, originalName, categoryHint) {
    console.log(`[${this.name}] Processing file: ${originalName} (category: ${categoryHint || 'auto'})`);

    try {
      // Call Document Intelligence directly — no LLM involved
      const rawResult = await documentIntelligence.analyzeDocument(
        filePath,
        categoryHint || 'meal'
      );

      if (!rawResult || !rawResult.extracted) {
        console.warn(`[${this.name}] Document Intelligence returned no data for ${originalName}`);
        return this._emptyResult(originalName, filePath, categoryHint);
      }

      // Structure the extracted data into a clean format
      const data = rawResult.data || {};
      const parsedResult = {
        merchantName: data.merchantName || data.vendorName || '',
        vendorName: data.vendorName || data.merchantName || '',
        transactionDate: data.transactionDate || data.invoiceDate || null,
        total: this._toNumber(data.total || data.amountDue || data.subtotal),
        subtotal: this._toNumber(data.subtotal),
        tax: this._toNumber(data.tax),
        currency: data.currency || 'INR',
        description: data.description || this._buildDescription(data),
        lineItems: (data.items || []).map((item) => ({
          description: item.description || '',
          amount: this._toNumber(item.totalPrice || item.amount || item.price),
          quantity: item.quantity || 1,
        })),
        confidence: rawResult.confidence || 0,
        // Raw OCR text — critical for Cost Analysis Agent on complex invoices
        rawText: rawResult.rawText || '',
        // Metadata
        fileName: originalName,
        filePath,
        fileSize: fs.existsSync(filePath) ? fs.statSync(filePath).size : 0,
        categoryHint: categoryHint || 'auto',
        extractedAt: new Date().toISOString(),
        // Extra fields for invoices
        invoiceId: data.invoiceId || null,
        customerName: data.customerName || null,
        merchantAddress: data.merchantAddress || data.vendorAddress || null,
        merchantPhone: data.merchantPhone || null,
      };

      console.log(
        `[${this.name}] Extraction complete — vendor: ${parsedResult.merchantName || parsedResult.vendorName || 'unknown'}, ` +
        `total: ${parsedResult.currency} ${parsedResult.total}, confidence: ${(parsedResult.confidence * 100).toFixed(1)}%`
      );

      return parsedResult;
    } catch (error) {
      console.error(`[${this.name}] Error processing ${originalName}:`, error.message);
      return this._emptyResult(originalName, filePath, categoryHint, error.message);
    }
  }

  /**
   * Safely convert a value to a number.
   */
  _toNumber(val) {
    if (val === null || val === undefined) return 0;
    const num = parseFloat(val);
    return isNaN(num) ? 0 : num;
  }

  /**
   * Build a short description from extracted data.
   */
  _buildDescription(data) {
    const parts = [];
    if (data.merchantName || data.vendorName) {
      parts.push(`Expense from ${data.merchantName || data.vendorName}`);
    }
    if (data.invoiceId) {
      parts.push(`Invoice #${data.invoiceId}`);
    }
    return parts.join(' — ') || '';
  }

  /**
   * Return an empty/fallback result when extraction fails.
   */
  _emptyResult(originalName, filePath, categoryHint, errorMessage) {
    return {
      merchantName: '',
      vendorName: '',
      transactionDate: null,
      total: 0,
      subtotal: 0,
      tax: 0,
      currency: 'INR',
      description: '',
      lineItems: [],
      confidence: 0,
      fileName: originalName,
      filePath,
      fileSize: fs.existsSync(filePath) ? fs.statSync(filePath).size : 0,
      categoryHint: categoryHint || 'auto',
      extractedAt: new Date().toISOString(),
      needsManualEntry: true,
      agentError: errorMessage || 'No data extracted from document',
    };
  }
}

module.exports = new OCRAgent();
