/**
 * Azure AI Document Intelligence service.
 * Extracts structured data from receipt images and PDFs.
 * Uses Azure Identity (token-based auth) — no API key required.
 */
const { DocumentAnalysisClient } = require('@azure/ai-form-recognizer');
const { getCredential } = require('../config/auth');
const fs = require('fs');
const path = require('path');

class DocumentIntelligenceService {
  constructor() {
    this.endpoint = process.env.DOCUMENT_INTELLIGENCE_ENDPOINT;
    this._client = null;

    if (!this.endpoint) {
      console.warn(
        '⚠️  Azure Document Intelligence endpoint not configured. Receipt data extraction will be unavailable.'
      );
    }
  }

  /**
   * Get or create the Document Analysis client using the shared Azure credential.
   */
  async _getClient() {
    if (this._client) return this._client;
    if (!this.endpoint) return null;

    try {
      const credential = await getCredential();
      this._client = new DocumentAnalysisClient(this.endpoint, credential);
      return this._client;
    } catch (error) {
      console.error('Failed to create Document Intelligence client:', error.message);
      return null;
    }
  }

  /**
   * Determine the best model to use based on the expense category.
   * - prebuilt-receipt: for meals and general receipts
   * - prebuilt-invoice: for hotel, car rental, and flight bills
   */
  _getModel(category) {
    switch (category) {
      case 'meal':
        return 'prebuilt-receipt';
      case 'hotel':
      case 'car_rental':
      case 'flight':
        return 'prebuilt-invoice';
      default:
        return 'prebuilt-receipt';
    }
  }

  /**
   * Analyze a document file and extract structured data.
   * @param {string} filePath - Absolute path to the uploaded file.
   * @param {string} category - Expense category (meal, hotel, car_rental, flight).
   * @returns {Object} Extracted receipt/invoice data.
   */
  async analyzeDocument(filePath, category) {
    const client = await this._getClient();
    if (!client) {
      return this._fallbackResponse(category, filePath);
    }

    try {
      const modelId = this._getModel(category);
      const fileStream = fs.createReadStream(filePath);

      const poller = await client.beginAnalyzeDocument(modelId, fileStream);
      const result = await poller.pollUntilDone();

      // Capture the raw OCR text from the document
      const rawText = result.content || '';

      if (modelId === 'prebuilt-receipt') {
        return this._parseReceiptResult(result, category, rawText);
      } else {
        return this._parseInvoiceResult(result, category, rawText);
      }
    } catch (error) {
      console.error('Document Intelligence analysis error:', error.message);
      return this._fallbackResponse(category, filePath);
    }
  }

  /**
   * Parse prebuilt-receipt model results (meals, general receipts).
   */
  _parseReceiptResult(result, category, rawText) {
    const receipt = result.documents?.[0];
    if (!receipt) {
      return { category, extracted: false, confidence: 0, data: {}, rawText: rawText || '' };
    }

    const fields = receipt.fields || {};

    return {
      category,
      extracted: true,
      confidence: receipt.confidence || 0,
      rawText: rawText || '',
      data: {
        merchantName: this._getFieldValue(fields.MerchantName),
        merchantAddress: this._getFieldValue(fields.MerchantAddress),
        merchantPhone: this._getFieldValue(fields.MerchantPhoneNumber),
        transactionDate: this._getFieldValue(fields.TransactionDate),
        transactionTime: this._getFieldValue(fields.TransactionTime),
        subtotal: this._getFieldValue(fields.Subtotal),
        tax: this._getFieldValue(fields.TotalTax),
        tip: this._getFieldValue(fields.Tip),
        total: this._getFieldValue(fields.Total),
        currency: this._getCurrencyValue(fields.Total),
        items: this._getReceiptItems(fields.Items),
      },
    };
  }

  /**
   * Parse prebuilt-invoice model results (hotels, car rental, flights).
   */
  _parseInvoiceResult(result, category, rawText) {
    const invoice = result.documents?.[0];
    if (!invoice) {
      return { category, extracted: false, confidence: 0, data: {}, rawText: rawText || '' };
    }

    const fields = invoice.fields || {};

    return {
      category,
      extracted: true,
      confidence: invoice.confidence || 0,
      rawText: rawText || '',
      data: {
        vendorName: this._getFieldValue(fields.VendorName),
        vendorAddress: this._getFieldValue(fields.VendorAddress),
        customerName: this._getFieldValue(fields.CustomerName),
        invoiceId: this._getFieldValue(fields.InvoiceId),
        invoiceDate: this._getFieldValue(fields.InvoiceDate),
        dueDate: this._getFieldValue(fields.DueDate),
        subtotal: this._getFieldValue(fields.SubTotal),
        tax: this._getFieldValue(fields.TotalTax),
        total: this._getFieldValue(fields.InvoiceTotal),
        amountDue: this._getFieldValue(fields.AmountDue),
        currency: this._getCurrencyValue(fields.InvoiceTotal),
        purchaseOrder: this._getFieldValue(fields.PurchaseOrder),
        description: this._getFieldValue(fields.Description),
        items: this._getInvoiceItems(fields.Items),
      },
    };
  }

  /**
   * Extract a simple field value.
   */
  _getFieldValue(field) {
    if (!field) return null;
    if (field.kind === 'currency') return field.value?.amount ?? null;
    if (field.kind === 'date') {
      const d = field.value;
      return d ? d.toISOString().split('T')[0] : null;
    }
    return field.value ?? field.content ?? null;
  }

  /**
   * Extract currency code from a currency field.
   */
  _getCurrencyValue(field) {
    if (!field || field.kind !== 'currency') return 'INR';
    return field.value?.currencyCode || 'INR';
  }

  /**
   * Parse receipt line items.
   */
  _getReceiptItems(itemsField) {
    if (!itemsField || !itemsField.value) return [];
    return itemsField.value.map((item) => {
      const props = item.value || {};
      return {
        description: this._getFieldValue(props.Description),
        quantity: this._getFieldValue(props.Quantity),
        price: this._getFieldValue(props.Price),
        totalPrice: this._getFieldValue(props.TotalPrice),
      };
    });
  }

  /**
   * Parse invoice line items.
   */
  _getInvoiceItems(itemsField) {
    if (!itemsField || !itemsField.value) return [];
    return itemsField.value.map((item) => {
      const props = item.value || {};
      return {
        description: this._getFieldValue(props.Description),
        quantity: this._getFieldValue(props.Quantity),
        unitPrice: this._getFieldValue(props.UnitPrice),
        amount: this._getFieldValue(props.Amount),
        date: this._getFieldValue(props.Date),
      };
    });
  }

  /**
   * Fallback response when Document Intelligence is not configured or fails.
   */
  _fallbackResponse(category, filePath) {
    return {
      category,
      extracted: false,
      confidence: 0,
      data: {},
      message:
        'Document Intelligence is not configured or analysis failed. Please enter expense details manually.',
      fileName: path.basename(filePath),
    };
  }
}

module.exports = new DocumentIntelligenceService();
