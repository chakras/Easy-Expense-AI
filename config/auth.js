/**
 * Azure Identity configuration.
 * Uses @azure/identity to authenticate the user via interactive browser login
 * (like `az login`). The same credential is used for all Azure service calls —
 * no API keys or app-registration secrets needed.
 */
const {
  InteractiveBrowserCredential,
  DefaultAzureCredential,
  AzureCliCredential,
  AzureDeveloperCliCredential,
} = require('@azure/identity');
require('dotenv').config();

// Target tenant
const TENANT_ID = process.env.AZURE_TENANT_ID || '16b3c013-d300-468d-ac64-7eda0820b6d3';

// ─── Singleton credential ─────────────────────────────────────────────────────
let _credential = null;
let _userInfo = null;

/**
 * Get or create the Azure credential.
 * Tries credentials in order:
 *  1. AzureDeveloperCliCredential (from `azd auth login`)
 *  2. AzureCliCredential (from `az login`)
 *  3. DefaultAzureCredential (VS Code, env vars, managed identity, etc.)
 *  4. InteractiveBrowserCredential (opens browser popup)
 * All credentials are scoped to the configured tenant.
 */
async function getCredential() {
  if (_credential) return _credential;

  // Try Azure Developer CLI credential first (user did `azd auth login`)
  try {
    const azdCred = new AzureDeveloperCliCredential({ tenantId: TENANT_ID });
    const token = await azdCred.getToken('https://management.azure.com/.default');
    if (token) {
      console.log(`✅ Authenticated via Azure Developer CLI (azd) — tenant ${TENANT_ID}`);
      _credential = azdCred;
      return _credential;
    }
  } catch {
    // azd not available or not logged in — fall back
  }

  // Try Azure CLI credential (user did `az login`)
  try {
    const cliCred = new AzureCliCredential({ tenantId: TENANT_ID });
    const token = await cliCred.getToken('https://management.azure.com/.default');
    if (token) {
      console.log(`✅ Authenticated via Azure CLI (az login) — tenant ${TENANT_ID}`);
      _credential = cliCred;
      return _credential;
    }
  } catch {
    // Azure CLI not available or not logged in — fall back
  }

  // Try DefaultAzureCredential with tenant hint (picks up VS Code, env vars, etc.)
  try {
    const defaultCred = new DefaultAzureCredential({
      tenantId: TENANT_ID,
      additionallyAllowedTenants: [TENANT_ID],
    });
    const token = await defaultCred.getToken('https://management.azure.com/.default');
    if (token) {
      console.log(`✅ Authenticated via DefaultAzureCredential — tenant ${TENANT_ID}`);
      _credential = defaultCred;
      return _credential;
    }
  } catch {
    // DefaultAzureCredential didn't work for this tenant — fall back
  }

  // Fall back to interactive browser login
  console.log('🔐 Opening browser for Azure sign-in...');
  const browserCred = new InteractiveBrowserCredential({
    tenantId: TENANT_ID,
    redirectUri: 'http://localhost:3000/auth/callback',
  });
  // Force a token request to trigger the browser popup
  await browserCred.getToken('https://management.azure.com/.default');
  console.log(`✅ Authenticated via interactive browser login — tenant ${TENANT_ID}`);
  _credential = browserCred;
  return _credential;
}

/**
 * Get user information from the authenticated credential.
 * Calls Microsoft Graph /me endpoint using the credential's token.
 */
async function getUserInfo() {
  if (_userInfo) return _userInfo;

  try {
    const credential = await getCredential();
    const tokenResponse = await credential.getToken('https://graph.microsoft.com/.default');

    const response = await fetch('https://graph.microsoft.com/v1.0/me', {
      headers: { Authorization: `Bearer ${tokenResponse.token}` },
    });

    if (response.ok) {
      const profile = await response.json();
      _userInfo = {
        name: profile.displayName || 'Azure User',
        email: profile.mail || profile.userPrincipalName || '',
        id: profile.id,
      };
    } else {
      _userInfo = { name: 'Azure User', email: '', id: 'unknown' };
    }
  } catch (error) {
    console.warn('Could not fetch user profile from Graph:', error.message);
    _userInfo = { name: 'Azure User', email: '', id: 'unknown' };
  }

  return _userInfo;
}

/**
 * Clear cached credential and user info (for logout).
 */
function clearCredential() {
  _credential = null;
  _userInfo = null;
}

/**
 * Check if a credential has been established.
 */
function isAuthenticated() {
  return _credential !== null;
}

module.exports = {
  getCredential,
  getUserInfo,
  clearCredential,
  isAuthenticated,
};
