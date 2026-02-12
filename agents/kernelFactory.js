/**
 * Shared Semantic Kernel factory.
 * Creates a pre-configured Kernel instance with Azure OpenAI chat completion
 * that all agents share for LLM interactions.
 *
 * Auth modes (auto-selected):
 *  1. API key — if AZURE_OPENAI_API_KEY is set in .env
 *  2. Azure Identity token — uses user's credential (az login / VS Code / browser)
 */
require('dotenv').config();

const { Kernel, functionInvocation, FunctionChoiceBehavior } = require('semantic-kernel');
const { AzureOpenAIChatClient } = require('@semantic-kernel/openai');
const { AzureOpenAI } = require('openai');

/**
 * Build a Semantic Kernel instance backed by Azure OpenAI.
 * Supports API key auth (preferred when configured) or Azure Identity token auth.
 */
async function createKernel() {
  const endpoint = process.env.AZURE_OPENAI_ENDPOINT;
  const apiKey = process.env.AZURE_OPENAI_API_KEY;
  const deploymentName = process.env.AZURE_OPENAI_DEPLOYMENT || 'gpt-4o';
  const apiVersion = process.env.AZURE_OPENAI_API_VERSION || '2024-06-01';

  if (!endpoint) {
    throw new Error(
      'Azure OpenAI is not configured. Set AZURE_OPENAI_ENDPOINT in .env'
    );
  }

  let azureOpenAIClient;

  if (apiKey) {
    // ── Mode 1: API Key auth ──────────────────────────────────────────────
    console.log('[KernelFactory] Using API key auth for Azure OpenAI');
    azureOpenAIClient = new AzureOpenAI({
      apiKey,
      endpoint,
      apiVersion,
      deployment: deploymentName,
    });
  } else {
    // ── Mode 2: Azure Identity token auth ─────────────────────────────────
    console.log('[KernelFactory] Using Azure Identity token auth for Azure OpenAI');
    const { getCredential } = require('../config/auth');
    const { getBearerTokenProvider } = require('@azure/identity');

    const credential = await getCredential();
    const azureADTokenProvider = getBearerTokenProvider(
      credential,
      'https://cognitiveservices.azure.com/.default'
    );

    azureOpenAIClient = new AzureOpenAI({
      azureADTokenProvider,
      endpoint,
      apiVersion,
      deployment: deploymentName,
    });
  }

  const chatClient = new AzureOpenAIChatClient({
    azureOpenAIClient,
    deploymentName,
  })
    .asBuilder()
    .use(functionInvocation)
    .build();

  const kernel = new Kernel().addService(chatClient);

  return kernel;
}

module.exports = { createKernel, FunctionChoiceBehavior };
