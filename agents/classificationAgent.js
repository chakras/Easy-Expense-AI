/**
 * Receipt Classification Agent — Semantic Kernel agent that classifies receipts.
 *
 * Workflow:
 *  1. Receives structured OCR data from the OCR Agent
 *  2. Uses an SK kernel + Azure OpenAI to classify the receipt
 *  3. Assigns one of: "Hotel", "Airfare", "Car Rental"
 *  4. Passes the classified result onward to the CRM Agent
 */
const { kernelFunction } = require('semantic-kernel');
const { createKernel, FunctionChoiceBehavior } = require('./kernelFactory');

// Valid classification categories
const VALID_CATEGORIES = ['Hotel', 'Airfare', 'Car Rental'];

class ClassificationAgent {
  constructor() {
    this.name = 'ClassificationAgent';
  }

  /**
   * Register classification plugin on a kernel.
   * Exposes a function that the LLM can call to finalise the classification.
   */
  _createPlugin() {
    const classifyFn = kernelFunction(
      ({ vendorName, description, lineItems, total }) => {
        // Rule-based fallback — used as a tool the LLM can call for hints
        const text = `${vendorName} ${description} ${JSON.stringify(lineItems)}`.toLowerCase();

        if (
          text.includes('hotel') ||
          text.includes('lodge') ||
          text.includes('inn') ||
          text.includes('resort') ||
          text.includes('marriott') ||
          text.includes('hilton') ||
          text.includes('hyatt') ||
          text.includes('room') ||
          text.includes('stay') ||
          text.includes('accommodation')
        ) {
          return 'Hotel';
        }

        if (
          text.includes('airline') ||
          text.includes('airfare') ||
          text.includes('flight') ||
          text.includes('boarding') ||
          text.includes('united') ||
          text.includes('delta') ||
          text.includes('american airlines') ||
          text.includes('southwest') ||
          text.includes('jetblue') ||
          text.includes('air ')
        ) {
          return 'Airfare';
        }

        if (
          text.includes('car rental') ||
          text.includes('rental car') ||
          text.includes('hertz') ||
          text.includes('avis') ||
          text.includes('enterprise') ||
          text.includes('budget rent') ||
          text.includes('national car') ||
          text.includes('vehicle')
        ) {
          return 'Car Rental';
        }

        return 'Unknown';
      },
      {
        name: 'ruleBasedClassify',
        description:
          'Applies rule-based keyword matching to classify a receipt. Returns Hotel, Airfare, Car Rental, or Unknown.',
        schema: {
          type: 'object',
          properties: {
            vendorName: { type: 'string', description: 'Name of the vendor/merchant' },
            description: { type: 'string', description: 'Description of the expense' },
            lineItems: { type: 'string', description: 'JSON string of line items' },
            total: { type: 'number', description: 'Total amount' },
          },
        },
      }
    );

    return {
      name: 'classification',
      description: 'Receipt classification plugin with rule-based hints',
      functions: [classifyFn],
    };
  }

  /**
   * Classify a single OCR-extracted receipt.
   * @param {Object} ocrData - Structured data from the OCR Agent.
   * @returns {Object} ocrData augmented with `billType` classification.
   */
  async classify(ocrData) {
    const vendor = ocrData.merchantName || ocrData.vendorName || '';
    console.log(`[${this.name}] Classifying receipt from vendor: ${vendor || 'unknown'}`);

    try {
      const kernel = await createKernel();
      kernel.addPlugin(this._createPlugin());

      const prompt = `You are a Receipt Classification Agent. Your job is to classify expense receipts into exactly one of these categories:

1. **Hotel** — hotel stays, lodging, accommodation bills
2. **Airfare** — airline tickets, flight bookings, boarding passes
3. **Car Rental** — rental car invoices, vehicle rental agreements

Analyse the following receipt data and determine the correct category.

Receipt Data:
- Vendor/Merchant: "${vendor}"
- Description: "${ocrData.description || ''}"
- Total Amount: ${ocrData.total || 0} ${ocrData.currency || 'INR'}
- Transaction Date: ${ocrData.transactionDate || 'unknown'}
- Line Items: ${JSON.stringify(ocrData.lineItems || [])}
- File Name: "${ocrData.fileName || ''}"

You may also call the ruleBasedClassify function for keyword-based hints.

Respond with ONLY one of these exact words: Hotel, Airfare, Car Rental
Do not include any other text.`;

      const result = await kernel.invokePrompt(prompt, {
        executionSettings: {
          functionChoiceBehavior: FunctionChoiceBehavior.Auto(),
        },
      });

      let billType = String(result).trim();

      // Normalise the response to a valid category
      if (!VALID_CATEGORIES.includes(billType)) {
        // Try partial match
        const lower = billType.toLowerCase();
        if (lower.includes('hotel')) billType = 'Hotel';
        else if (lower.includes('airfare') || lower.includes('flight')) billType = 'Airfare';
        else if (lower.includes('car') || lower.includes('rental')) billType = 'Car Rental';
        else billType = 'Hotel'; // Default
      }

      console.log(`[${this.name}] Classification result: ${billType}`);

      return {
        ...ocrData,
        billType,
        classifiedAt: new Date().toISOString(),
      };
    } catch (error) {
      console.error(`[${this.name}] Error:`, error.message);

      // Fallback: use rule-based classification directly
      const fallbackType = this._fallbackClassify(ocrData);
      console.log(`[${this.name}] Fallback classification: ${fallbackType}`);

      return {
        ...ocrData,
        billType: fallbackType,
        classifiedAt: new Date().toISOString(),
        classificationNote: 'Classified using rule-based fallback',
      };
    }
  }

  /**
   * Rule-based fallback when the LLM is unavailable.
   */
  _fallbackClassify(ocrData) {
    const text = `${ocrData.merchantName || ''} ${ocrData.vendorName || ''} ${ocrData.description || ''} ${ocrData.fileName || ''}`.toLowerCase();

    if (text.includes('hotel') || text.includes('lodge') || text.includes('inn') || text.includes('resort'))
      return 'Hotel';
    if (text.includes('air') || text.includes('flight') || text.includes('airline'))
      return 'Airfare';
    if (text.includes('car') || text.includes('rental') || text.includes('hertz') || text.includes('avis'))
      return 'Car Rental';

    return 'Hotel'; // Default
  }
}

module.exports = new ClassificationAgent();
