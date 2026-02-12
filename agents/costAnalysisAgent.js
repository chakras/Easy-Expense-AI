/**
 * Cost Analysis Agent — Uses LLM to determine the actual total cost from OCR data.
 *
 * Problem:
 *   Flight tickets and complex invoices contain many sub-charges:
 *   base fare, CGST, SGST, fuel surcharge, convenience fee, etc.
 *   The OCR may extract all of these as line items, and the Document Intelligence
 *   "total" field may not always accurately reflect the final payable amount.
 *
 * Solution:
 *   This agent sends all extracted amounts and line items to an LLM and asks it
 *   to determine the actual final cost the customer paid. The LLM understands
 *   that CGST/SGST/taxes are components that sum UP to a total, not separate charges.
 *
 * Scope:
 *   Runs for ALL expense types, but is most valuable for Airfare with many sub-charges.
 */
const { createKernel, FunctionChoiceBehavior } = require('./kernelFactory');

class CostAnalysisAgent {
  constructor() {
    this.name = 'CostAnalysisAgent';
  }

  /**
   * Analyze the OCR-extracted data and determine the true total cost.
   * Uses LLM intelligence to understand invoice structure.
   *
   * @param {Object} classifiedData - Data from Classification Agent (includes OCR data + billType).
   * @returns {Object} classifiedData with `total` updated to the correct final cost.
   */
  async analyzeTotal(classifiedData) {
    const billType = classifiedData.billType || 'Unknown';
    const hasLineItems = classifiedData.lineItems && classifiedData.lineItems.length > 0;
    const hasRawText = classifiedData.rawText && classifiedData.rawText.length > 0;
    const currentTotal = classifiedData.total || 0;

    console.log(
      `[${this.name}] Analyzing cost for ${billType} expense — ` +
      `current total: ${classifiedData.currency || 'INR'} ${currentTotal}, ` +
      `line items: ${hasLineItems ? classifiedData.lineItems.length : 0}, ` +
      `raw text: ${hasRawText ? classifiedData.rawText.length + ' chars' : 'none'}`
    );

    // Always run LLM analysis when we have raw text or line items
    // The structured "total" from Document Intelligence is often wrong for complex invoices
    if (!hasLineItems && !hasRawText && currentTotal > 0) {
      console.log(`[${this.name}] No line items or raw text to analyze, keeping current total: ${currentTotal}`);
      return classifiedData;
    }

    try {
      const kernel = await createKernel();

      // Build a comprehensive summary of all financial data extracted
      const financialSummary = this._buildFinancialSummary(classifiedData);

      const prompt = `You are a Cost Analysis Agent specializing in extracting the correct TOTAL COST from expense documents.

You are given OCR-extracted data from a ${billType} expense document. The document may contain multiple charges, taxes, and sub-items.

Your job is to determine the FINAL TOTAL AMOUNT that the customer actually paid — the grand total / amount due / total payable.

CRITICAL RULES:
1. **Read the RAW DOCUMENT TEXT carefully** — it contains the actual numbers printed on the document. The structured fields may be wrong.
2. For flight tickets / airfare: Look for "Total", "Grand Total", "Total Amount", "Amount Payable", "Net Payable", "Total Fare", or the largest amount that represents the full ticket cost. This includes base fare + fuel surcharge + CUTE fee + passenger service fee + aviation security fee + all taxes (CGST, SGST, IGST, etc.) + convenience fee, etc.
3. DO NOT return a small tax component (like CGST or SGST which might be a few hundred rupees) as the total. The total for a flight ticket is typically thousands or lakhs of rupees.
4. For hotel bills: The total should be the final bill amount including room charges, taxes, and service charges.
5. For car rentals: The total should be the final rental cost including all fees and taxes.
6. If the structured "Total (from OCR)" field seems suspiciously low compared to the line items or raw text, IGNORE it and determine the correct total from the raw document text.
7. Return ONLY a single number representing the final total cost. No currency symbol, no text, just the number (e.g., 164621.40).

Here is all the financial data extracted from the document:

${financialSummary}

What is the FINAL TOTAL COST that the customer paid? Return ONLY the number.`;

      const result = await kernel.invokePrompt(prompt);
      const rawResponse = String(result).trim();

      // Parse the LLM's response to get a number
      const analyzedTotal = this._parseAmount(rawResponse);

      if (analyzedTotal > 0) {
        const originalTotal = classifiedData.total;
        classifiedData.total = analyzedTotal;
        classifiedData.costAnalysis = {
          originalTotal,
          analyzedTotal,
          adjusted: originalTotal !== analyzedTotal,
          method: 'llm',
          analyzedAt: new Date().toISOString(),
        };

        if (originalTotal !== analyzedTotal) {
          console.log(
            `[${this.name}] ✔ Adjusted total: ${classifiedData.currency || 'INR'} ${originalTotal} → ${analyzedTotal}`
          );
        } else {
          console.log(
            `[${this.name}] ✔ Confirmed total: ${classifiedData.currency || 'INR'} ${analyzedTotal} (no change needed)`
          );
        }
      } else {
        console.log(`[${this.name}] LLM returned no valid amount, keeping original total: ${currentTotal}`);
        classifiedData.costAnalysis = {
          originalTotal: currentTotal,
          analyzedTotal: currentTotal,
          adjusted: false,
          method: 'fallback',
          note: 'LLM did not return a valid amount',
        };
      }

      return classifiedData;
    } catch (error) {
      console.error(`[${this.name}] Error during cost analysis:`, error.message);

      // Fallback: try to compute total from line items if possible
      const fallbackTotal = this._fallbackTotalFromLineItems(classifiedData);
      if (fallbackTotal > 0 && fallbackTotal !== currentTotal) {
        console.log(`[${this.name}] Fallback total from line items: ${fallbackTotal}`);
        classifiedData.total = fallbackTotal;
        classifiedData.costAnalysis = {
          originalTotal: currentTotal,
          analyzedTotal: fallbackTotal,
          adjusted: true,
          method: 'fallback-sum',
        };
      } else {
        classifiedData.costAnalysis = {
          originalTotal: currentTotal,
          analyzedTotal: currentTotal,
          adjusted: false,
          method: 'error',
          error: error.message,
        };
      }

      return classifiedData;
    }
  }

  /**
   * Build a comprehensive text summary of all financial data for the LLM.
   */
  _buildFinancialSummary(data) {
    const lines = [];

    lines.push(`Expense Type: ${data.billType || 'Unknown'}`);
    lines.push(`Vendor/Merchant: ${data.merchantName || data.vendorName || 'Unknown'}`);
    lines.push(`Date: ${data.transactionDate || 'Unknown'}`);
    lines.push(`Currency: ${data.currency || 'INR'}`);
    lines.push('');

    // All extracted amount fields
    lines.push('--- Extracted Amount Fields ---');
    if (data.total != null && data.total !== 0) lines.push(`Total (from OCR): ${data.total}`);
    if (data.subtotal != null && data.subtotal !== 0) lines.push(`Subtotal: ${data.subtotal}`);
    if (data.tax != null && data.tax !== 0) lines.push(`Tax: ${data.tax}`);
    lines.push('');

    // Line items — the key data for flight tickets
    if (data.lineItems && data.lineItems.length > 0) {
      lines.push('--- Line Items / Charges ---');
      data.lineItems.forEach((item, idx) => {
        const desc = item.description || `Item ${idx + 1}`;
        const amt = item.amount || item.totalPrice || 0;
        const qty = item.quantity || 1;
        lines.push(`  ${idx + 1}. ${desc} — Amount: ${amt}${qty > 1 ? ` (qty: ${qty})` : ''}`);
      });
      lines.push('');
    }

    // Description field (may contain additional info)
    if (data.description) {
      lines.push(`Description: ${data.description}`);
    }

    // Invoice-specific fields
    if (data.invoiceId) lines.push(`Invoice ID: ${data.invoiceId}`);
    lines.push('');

    // Raw OCR text — the most important data source for complex invoices
    if (data.rawText && data.rawText.length > 0) {
      lines.push('--- RAW DOCUMENT TEXT (full OCR output) ---');
      // Truncate to ~4000 chars to stay within token limits
      const maxLen = 4000;
      if (data.rawText.length > maxLen) {
        lines.push(data.rawText.substring(0, maxLen));
        lines.push(`... [truncated, ${data.rawText.length - maxLen} more chars]`);
      } else {
        lines.push(data.rawText);
      }
      lines.push('');
    }

    return lines.join('\n');
  }

  /**
   * Parse a numeric amount from LLM response.
   * Handles formats like "8547.50", "₹8,547.50", "INR 8547.50", etc.
   */
  _parseAmount(text) {
    if (!text) return 0;
    // Remove currency symbols, codes, commas, spaces
    const cleaned = text
      .replace(/[₹$€£¥]/g, '')
      .replace(/INR|USD|EUR|GBP/gi, '')
      .replace(/,/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    // Find the first valid number in the string
    const match = cleaned.match(/(\d+\.?\d*)/);
    if (match) {
      return parseFloat(match[1]);
    }
    return 0;
  }

  /**
   * Fallback: sum all line item amounts. This is a simple heuristic
   * when the LLM is unavailable.
   */
  _fallbackTotalFromLineItems(data) {
    if (!data.lineItems || data.lineItems.length === 0) return 0;

    const sum = data.lineItems.reduce((acc, item) => {
      const amt = parseFloat(item.amount || item.totalPrice || 0);
      return acc + (isNaN(amt) ? 0 : amt);
    }, 0);

    return Math.round(sum * 100) / 100;
  }
}

module.exports = new CostAnalysisAgent();
