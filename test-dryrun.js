/**
 * Dry-run diagnostic script.
 * Tests each component of the OCR pipeline independently.
 *
 * Usage: node test-dryrun.js [path-to-test-pdf]
 */
require('dotenv').config();

const fs = require('fs');
const path = require('path');

// ─── Color helpers ────────────────────────────────────────────────────────────
const OK = (msg) => console.log(`  ✅ ${msg}`);
const FAIL = (msg) => console.log(`  ❌ ${msg}`);
const INFO = (msg) => console.log(`  ℹ️  ${msg}`);
const HEADER = (msg) => console.log(`\n${'━'.repeat(60)}\n  ${msg}\n${'━'.repeat(60)}`);

async function runDiagnostics() {
  console.log('\n🔍 EasyExpenseAI Dry-Run Diagnostics\n');

  // ── 1. Check Environment Variables ──────────────────────────────────────
  HEADER('1. Environment Variables');

  const docEndpoint = process.env.DOCUMENT_INTELLIGENCE_ENDPOINT;
  const openaiEndpoint = process.env.AZURE_OPENAI_ENDPOINT;
  const openaiDeploy = process.env.AZURE_OPENAI_DEPLOYMENT;

  if (!docEndpoint || docEndpoint.includes('your-resource')) {
    FAIL(`DOCUMENT_INTELLIGENCE_ENDPOINT = "${docEndpoint}" — PLACEHOLDER! Set a real endpoint.`);
  } else {
    OK(`DOCUMENT_INTELLIGENCE_ENDPOINT = "${docEndpoint}"`);
  }

  if (!openaiEndpoint || openaiEndpoint.includes('your-resource')) {
    FAIL(`AZURE_OPENAI_ENDPOINT = "${openaiEndpoint}" — PLACEHOLDER! Set a real endpoint.`);
  } else {
    OK(`AZURE_OPENAI_ENDPOINT = "${openaiEndpoint}"`);
  }

  if (openaiDeploy) {
    OK(`AZURE_OPENAI_DEPLOYMENT = "${openaiDeploy}"`);
  } else {
    FAIL('AZURE_OPENAI_DEPLOYMENT is not set');
  }

  // ── 2. Azure Identity ──────────────────────────────────────────────────
  HEADER('2. Azure Identity (Credential)');

  let credential;
  try {
    const { AzureCliCredential } = require('@azure/identity');
    const cliCred = new AzureCliCredential();
    const token = await cliCred.getToken('https://management.azure.com/.default');
    if (token) {
      OK('AzureCliCredential is working (az login session active)');
      credential = cliCred;
    }
  } catch (err) {
    FAIL(`AzureCliCredential failed: ${err.message}`);
    INFO('Azure CLI (az) is not installed or you have not run "az login".');
    INFO('Install Azure CLI: https://aka.ms/install-azure-cli');
    INFO('Alternatively, the app falls back to InteractiveBrowserCredential (browser popup).');
  }

  if (!credential) {
    try {
      const { DefaultAzureCredential } = require('@azure/identity');
      const defCred = new DefaultAzureCredential();
      const token = await defCred.getToken('https://management.azure.com/.default');
      if (token) {
        OK('DefaultAzureCredential found a working credential chain');
        credential = defCred;
      }
    } catch (err) {
      FAIL(`DefaultAzureCredential also failed: ${err.message}`);
      INFO('You need to authenticate. Options:');
      INFO('  1. Install Azure CLI and run: az login');
      INFO('  2. Use VS Code Azure Account extension');
      INFO('  3. Set AZURE_CLIENT_ID + AZURE_CLIENT_SECRET + AZURE_TENANT_ID env vars');
    }
  }

  // ── 3. Document Intelligence Connectivity ──────────────────────────────
  HEADER('3. Document Intelligence Service');

  if (!docEndpoint || docEndpoint.includes('your-resource')) {
    FAIL('Skipping — endpoint is a placeholder. Set DOCUMENT_INTELLIGENCE_ENDPOINT in .env');
  } else if (!credential) {
    FAIL('Skipping — no Azure credential available');
  } else {
    try {
      const { DocumentAnalysisClient } = require('@azure/ai-form-recognizer');
      const client = new DocumentAnalysisClient(docEndpoint, credential);
      OK('DocumentAnalysisClient created successfully');

      // Try a minimal analysis with a sample text to test connectivity
      const testFile = process.argv[2];
      if (testFile && fs.existsSync(testFile)) {
        INFO(`Testing with file: ${testFile}`);
        const fileStream = fs.createReadStream(testFile);
        const poller = await client.beginAnalyzeDocument('prebuilt-receipt', fileStream);
        INFO('Analysis started, polling...');
        const result = await poller.pollUntilDone();
        const doc = result.documents?.[0];
        if (doc) {
          OK(`Extraction succeeded! Confidence: ${(doc.confidence * 100).toFixed(1)}%`);
          const fields = doc.fields || {};
          INFO(`  Merchant: ${fields.MerchantName?.value || 'N/A'}`);
          INFO(`  Date: ${fields.TransactionDate?.value || 'N/A'}`);
          INFO(`  Total: ${fields.Total?.value?.amount ?? fields.Total?.value ?? 'N/A'}`);
          INFO(`  Items: ${fields.Items?.value?.length || 0} line items`);
        } else {
          FAIL('Extraction returned no documents. The file may not be a recognizable receipt.');
          INFO(`Pages analyzed: ${result.pages?.length || 0}`);
        }
      } else if (testFile) {
        FAIL(`File not found: ${testFile}`);
      } else {
        INFO('Pass a file path as an argument to test OCR extraction:');
        INFO('  node test-dryrun.js path/to/receipt.pdf');
      }
    } catch (err) {
      FAIL(`Document Intelligence error: ${err.message}`);
      if (err.message.includes('401') || err.message.includes('403')) {
        INFO('Authentication issue — your identity may not have the "Cognitive Services User" role on this resource.');
        INFO('Fix: az role assignment create --assignee <your-email> --role "Cognitive Services User" --scope <resource-id>');
      }
    }
  }

  // ── 4. Azure OpenAI Connectivity ────────────────────────────────────────
  HEADER('4. Azure OpenAI Service');

  if (!openaiEndpoint || openaiEndpoint.includes('your-resource')) {
    FAIL('Skipping — endpoint is a placeholder. Set AZURE_OPENAI_ENDPOINT in .env');
  } else if (!credential) {
    FAIL('Skipping — no Azure credential available');
  } else {
    try {
      const { getBearerTokenProvider } = require('@azure/identity');
      const { AzureOpenAI } = require('openai');

      const tokenProvider = getBearerTokenProvider(credential, 'https://cognitiveservices.azure.com/.default');
      const client = new AzureOpenAI({
        azureADTokenProvider: tokenProvider,
        endpoint: openaiEndpoint,
        apiVersion: process.env.AZURE_OPENAI_API_VERSION || '2024-06-01',
        deployment: openaiDeploy,
      });

      OK(`AzureOpenAI client created for deployment "${openaiDeploy}"`);

      // Quick test: send a trivial completion
      INFO('Sending test prompt...');
      const response = await client.chat.completions.create({
        model: openaiDeploy,
        messages: [{ role: 'user', content: 'Reply with exactly: HELLO' }],
        max_tokens: 10,
      });
      const reply = response.choices?.[0]?.message?.content?.trim();
      if (reply) {
        OK(`LLM responded: "${reply}"`);
      } else {
        FAIL('LLM returned an empty response');
      }
    } catch (err) {
      FAIL(`Azure OpenAI error: ${err.message}`);
      if (err.message.includes('401') || err.message.includes('403')) {
        INFO('Your identity may not have the "Cognitive Services OpenAI User" role.');
        INFO('Fix: az role assignment create --assignee <your-email> --role "Cognitive Services OpenAI User" --scope <resource-id>');
      }
      if (err.message.includes('DeploymentNotFound') || err.message.includes('404')) {
        INFO(`Deployment "${openaiDeploy}" may not exist. Check your Azure OpenAI resource.`);
      }
    }
  }

  // ── 5. Semantic Kernel Agent Pipeline ──────────────────────────────────
  HEADER('5. Semantic Kernel Agent Modules');

  try {
    const { Kernel } = require('semantic-kernel');
    const { AzureOpenAIChatClient } = require('@semantic-kernel/openai');
    OK('semantic-kernel and @semantic-kernel/openai loaded');
  } catch (err) {
    FAIL(`Module load error: ${err.message}`);
  }

  try {
    require('./agents/ocrAgent');
    OK('ocrAgent module loaded');
  } catch (err) {
    FAIL(`ocrAgent load error: ${err.message}`);
  }

  try {
    require('./agents/classificationAgent');
    OK('classificationAgent module loaded');
  } catch (err) {
    FAIL(`classificationAgent load error: ${err.message}`);
  }

  try {
    require('./agents/crmAgent');
    OK('crmAgent module loaded');
  } catch (err) {
    FAIL(`crmAgent load error: ${err.message}`);
  }

  // ── Summary ────────────────────────────────────────────────────────────
  HEADER('Summary');
  if (!credential) {
    FAIL('No Azure credential available. Run "az login" or configure environment variables.');
  } else if (!docEndpoint || docEndpoint.includes('your-resource') || !openaiEndpoint || openaiEndpoint.includes('your-resource')) {
    FAIL('One or more endpoints are placeholders. Update .env with real Azure resource endpoints.');
  } else {
    OK('Core configuration looks good!');
  }
}

runDiagnostics().catch((err) => {
  console.error('\n💥 Unexpected error:', err);
  process.exit(1);
});
