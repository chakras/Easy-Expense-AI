/**
 * CRM Agent — Semantic Kernel agent that creates expense records.
 *
 * Workflow:
 *  1. Receives classified receipt data from the Classification Agent
 *  2. Generates a unique Expense ID (GUID)
 *  3. Builds a tabular representation of the expense data
 *  4. Returns the structured table for display on the portal
 */
const { v4: uuidv4 } = require('uuid');
const { kernelFunction } = require('semantic-kernel');
const { createKernel, FunctionChoiceBehavior } = require('./kernelFactory');

class CRMAgent {
  constructor() {
    this.name = 'CRMAgent';
  }

  /**
   * Register the CRM plugin on a kernel.
   * Exposes functions for expense ID generation and record creation.
   */
  _createPlugin() {
    const generateExpenseIdFn = kernelFunction(
      () => {
        const expenseId = uuidv4();
        return expenseId;
      },
      {
        name: 'generateExpenseId',
        description: 'Generates a unique Expense ID using a GUID value.',
        schema: {
          type: 'object',
          properties: {},
        },
      }
    );

    const createExpenseRecordFn = kernelFunction(
      ({ expenseId, fileName, billType, amount, date, currency, vendor }) => {
        const record = {
          expenseId,
          fileName: fileName || 'unknown',
          billType: billType || 'Unknown',
          billAmount: parseFloat(amount) || 0,
          currency: currency || 'INR',
          date: date || new Date().toISOString().split('T')[0],
          vendor: vendor || '',
          createdAt: new Date().toISOString(),
        };
        return JSON.stringify(record);
      },
      {
        name: 'createExpenseRecord',
        description:
          'Creates a structured CRM expense record with the given fields. Returns a JSON record.',
        schema: {
          type: 'object',
          properties: {
            expenseId: { type: 'string', description: 'The generated expense GUID' },
            fileName: { type: 'string', description: 'Original file name of the receipt' },
            billType: { type: 'string', description: 'Classification: Hotel, Airfare, or Car Rental' },
            amount: { type: 'number', description: 'Total bill amount' },
            date: { type: 'string', description: 'Transaction date in YYYY-MM-DD format' },
            currency: { type: 'string', description: '3-letter currency code' },
            vendor: { type: 'string', description: 'Vendor or merchant name' },
          },
          required: ['expenseId', 'fileName', 'billType', 'amount'],
        },
      }
    );

    return {
      name: 'crm',
      description: 'CRM plugin for generating expense IDs and creating expense records',
      functions: [generateExpenseIdFn, createExpenseRecordFn],
    };
  }

  /**
   * Process a single classified receipt and produce a CRM expense record.
   * @param {Object} classifiedData - Data from the Classification Agent (includes billType).
   * @returns {Object} CRM expense record with expense ID and tabular data.
   */
  async process(classifiedData) {
    const vendor = classifiedData.merchantName || classifiedData.vendorName || '';
    console.log(`[${this.name}] Creating CRM record for ${classifiedData.billType} receipt from ${vendor || 'unknown vendor'}`);

    try {
      const kernel = await createKernel();
      kernel.addPlugin(this._createPlugin());

      const prompt = `You are a CRM Agent responsible for creating expense records.

You have received a classified expense receipt with the following details:
- File Name: "${classifiedData.fileName || 'unknown'}"
- Bill Type: "${classifiedData.billType}"
- Total Amount: ${classifiedData.total || 0}
- Currency: "${classifiedData.currency || 'INR'}"
- Transaction Date: "${classifiedData.transactionDate || 'unknown'}"
- Vendor: "${vendor}"

Do the following steps in order:
1. Call generateExpenseId to get a new unique ID
2. Call createExpenseRecord with the expense ID and all the receipt details

Return ONLY the JSON object from createExpenseRecord, no extra text.`;

      const result = await kernel.invokePrompt(prompt, {
        executionSettings: {
          functionChoiceBehavior: FunctionChoiceBehavior.Auto(),
        },
      });

      const resultText = String(result).trim();

      let crmRecord;
      try {
        const cleaned = resultText.replace(/^```json?\n?/i, '').replace(/\n?```$/i, '');
        crmRecord = JSON.parse(cleaned);
      } catch {
        // Fallback: create record directly
        crmRecord = this._createRecordDirectly(classifiedData);
      }

      console.log(`[${this.name}] CRM record created — Expense ID: ${crmRecord.expenseId}`);
      return crmRecord;
    } catch (error) {
      console.error(`[${this.name}] Error:`, error.message);
      // Fallback: create record without LLM
      const record = this._createRecordDirectly(classifiedData);
      record.agentError = error.message;
      return record;
    }
  }

  /**
   * Process multiple classified receipts and produce a unified expense report table.
   * @param {Array<Object>} classifiedItems - Array of classified receipt data.
   * @returns {Object} Expense report with ID, table rows, and summary.
   */
  async processAll(classifiedItems) {
    const reportExpenseId = uuidv4();
    console.log(`[${this.name}] Creating expense report ${reportExpenseId} with ${classifiedItems.length} item(s)`);

    const rows = [];

    for (const item of classifiedItems) {
      const record = await this.process(item);
      rows.push(record);
    }

    // Build the tabular report
    const report = {
      reportExpenseId,
      createdAt: new Date().toISOString(),
      itemCount: rows.length,
      totalAmount: rows.reduce((sum, r) => sum + (r.billAmount || 0), 0),
      currency: rows[0]?.currency || 'INR',
      columns: ['Expense ID', 'Bill File Name', 'Bill Type', 'Bill Amount', 'Date', 'Vendor'],
      rows: rows.map((r) => ({
        expenseId: r.expenseId,
        fileName: r.fileName,
        billType: r.billType,
        billAmount: r.billAmount,
        formattedAmount: `${r.currency || 'INR'} ${(r.billAmount || 0).toFixed(2)}`,
        date: r.date,
        vendor: r.vendor || '',
      })),
      // Raw records for downstream use (report finalization etc.)
      records: rows,
    };

    console.log(`[${this.name}] Report complete — ${report.itemCount} items, total: ${report.currency} ${report.totalAmount.toFixed(2)}`);
    return report;
  }

  /**
   * Fallback: create a CRM record without the LLM.
   */
  _createRecordDirectly(classifiedData) {
    return {
      expenseId: uuidv4(),
      fileName: classifiedData.fileName || 'unknown',
      billType: classifiedData.billType || 'Unknown',
      billAmount: parseFloat(classifiedData.total) || 0,
      currency: classifiedData.currency || 'INR',
      date: classifiedData.transactionDate || new Date().toISOString().split('T')[0],
      vendor: classifiedData.merchantName || classifiedData.vendorName || '',
      createdAt: new Date().toISOString(),
    };
  }
}

module.exports = new CRMAgent();
