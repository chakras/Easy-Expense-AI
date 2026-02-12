/**
 * Azure SQL Database service for CRM table operations.
 *
 * Connects to Azure SQL using Azure AD token-based authentication
 * (same credential chain as other Azure services in this app).
 *
 * Table: dbo.CRM
 *   ExpenseID     int
 *   UserName      varchar(30)
 *   ExpenseType   varchar(30)
 *   ExpenseAmount float
 *   Status        varchar(20)
 *   UploadedDate  datetime2
 *   ModifiedDate  datetime2
 */
const sql = require('mssql');
const { getCredential } = require('../config/auth');
require('dotenv').config();

const SQL_SERVER = process.env.SQL_SERVER || 'demo-sql-db-server.database.windows.net';
const SQL_DATABASE = process.env.SQL_DATABASE || 'demo-sql-db';

let _pool = null;

/**
 * Get (or create) a connected SQL pool using Azure AD token auth.
 * Tokens expire, so we re-acquire on each call.
 */
async function _getPool() {
  // Always get a fresh token (they expire in ~1 hour)
  const credential = await getCredential();
  const tokenResponse = await credential.getToken('https://database.windows.net/.default');

  const config = {
    server: SQL_SERVER,
    database: SQL_DATABASE,
    options: {
      encrypt: true,
      trustServerCertificate: false,
    },
    authentication: {
      type: 'azure-active-directory-access-token',
      options: { token: tokenResponse.token },
    },
  };

  // Close existing pool if open (token may have expired)
  if (_pool) {
    try { await _pool.close(); } catch { /* ignore */ }
    _pool = null;
  }

  _pool = await sql.connect(config);
  return _pool;
}

/**
 * Fetch all CRM records where Status = 'New' for a given user.
 * @param {string} userName - The user name to match.
 * @returns {Array<Object>} Matching CRM rows.
 */
async function getNewRecordsByUser(userName) {
  const pool = await _getPool();
  const result = await pool.request()
    .input('userName', sql.VarChar(30), userName)
    .query("SELECT ExpenseID, UserName, ExpenseType, ExpenseAmount, Status, UploadedDate, ModifiedDate FROM dbo.CRM WHERE Status = 'New' AND UserName = @userName");
  return result.recordset;
}

/**
 * Fetch ALL CRM records where Status = 'New' (regardless of user).
 * @returns {Array<Object>} All "New" CRM rows.
 */
async function getAllNewRecords() {
  const pool = await _getPool();
  const result = await pool.request()
    .query("SELECT ExpenseID, UserName, ExpenseType, ExpenseAmount, Status, UploadedDate, ModifiedDate FROM dbo.CRM WHERE Status = 'New'");
  return result.recordset;
}

/**
 * Update matched CRM records: set Status = 'Uploaded' and ModifiedDate = now.
 * @param {Array<number>} expenseIds - The ExpenseID values to update.
 * @returns {number} Number of rows affected.
 */
async function markAsUploaded(expenseIds) {
  if (!expenseIds || expenseIds.length === 0) return 0;

  const pool = await _getPool();
  const idList = expenseIds.map((id) => parseInt(id, 10)).filter((id) => !isNaN(id));
  if (idList.length === 0) return 0;

  // Build parameterized IN clause
  const params = idList.map((_, i) => `@id${i}`).join(', ');
  const request = pool.request();
  idList.forEach((id, i) => request.input(`id${i}`, sql.Int, id));

  const result = await request.query(
    `UPDATE dbo.CRM SET Status = 'Uploaded', ModifiedDate = GETUTCDATE() WHERE ExpenseID IN (${params})`
  );

  return result.rowsAffected[0] || 0;
}

/**
 * Verify uploaded expenses against CRM "New" records.
 *
 * Matching logic:
 *   - UserName must match (case-insensitive)
 *   - ExpenseType matches billType (with aliases: "Airfare" ↔ "flight", etc.)
 *   - ExpenseAmount matches the extracted amount (within ±0.01 tolerance)
 *
 * @param {string} userName - Current user's display name.
 * @param {Array<Object>} uploadedItems - Items from the session (pendingExpenses or recent report).
 * @returns {Object} { matches, unmatched, crmRecords, summary }
 */
async function verifyAgainstCRM(userName, uploadedItems) {
  const crmRecords = await getAllNewRecords();

  console.log(`[CRM Verify] Found ${crmRecords.length} "New" CRM record(s), checking against ${uploadedItems.length} uploaded item(s)`);

  // Normalize expense type for comparison
  const normalizeType = (type) => {
    if (!type) return '';
    const t = type.toLowerCase().trim();
    if (t.includes('hotel') || t.includes('lodging')) return 'hotel';
    if (t.includes('airfare') || t.includes('flight') || t.includes('air')) return 'airfare';
    if (t.includes('car') || t.includes('rental')) return 'car rental';
    if (t.includes('meal') || t.includes('food') || t.includes('dining')) return 'meal';
    return t;
  };

  const matches = [];
  const unmatchedCRM = [...crmRecords];
  const unmatchedUploads = [];

  for (const item of uploadedItems) {
    const itemType = normalizeType(item.billType || item.category);
    const itemAmount = parseFloat(item.amount) || 0;

    // Find a matching CRM record
    let matchIdx = -1;
    for (let i = 0; i < unmatchedCRM.length; i++) {
      const crm = unmatchedCRM[i];
      const crmType = normalizeType(crm.ExpenseType);
      const crmAmount = parseFloat(crm.ExpenseAmount) || 0;
      const crmUser = (crm.UserName || '').toLowerCase().trim();
      const uploadUser = (userName || '').toLowerCase().trim();

      const typeMatch = crmType === itemType;
      const amountMatch = Math.abs(crmAmount - itemAmount) < 0.02; // tolerance
      const userMatch = crmUser === uploadUser;

      if (userMatch && typeMatch && amountMatch) {
        matchIdx = i;
        break;
      }
    }

    if (matchIdx >= 0) {
      const matchedCRM = unmatchedCRM.splice(matchIdx, 1)[0];
      matches.push({
        crmRecord: matchedCRM,
        uploadedItem: item,
        matchedOn: {
          userName: matchedCRM.UserName,
          expenseType: matchedCRM.ExpenseType,
          expenseAmount: matchedCRM.ExpenseAmount,
        },
      });
    } else {
      unmatchedUploads.push(item);
    }
  }

  return {
    matches,
    unmatchedCRM, // CRM records with no matching upload
    unmatchedUploads, // Uploaded items with no matching CRM record
    crmRecords, // All original "New" CRM records
    totalCRM: crmRecords.length,
    totalUploads: uploadedItems.length,
    matchCount: matches.length,
    allMatched: matches.length > 0 && unmatchedCRM.length === 0 && unmatchedUploads.length === 0,
  };
}

module.exports = {
  getNewRecordsByUser,
  getAllNewRecords,
  markAsUploaded,
  verifyAgainstCRM,
};
