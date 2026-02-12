/**
 * Quick test to probe the dbo.CRM table in Azure SQL
 */
require('dotenv').config();
const sql = require('mssql');
const { AzureDeveloperCliCredential } = require('@azure/identity');

const TENANT_ID = process.env.AZURE_TENANT_ID || '16b3c013-d300-468d-ac64-7eda0820b6d3';
const SQL_SERVER = process.env.SQL_SERVER || 'demo-sql-db-server.database.windows.net';
const SQL_DATABASE = process.env.SQL_DATABASE || 'demo-sql-db';

(async () => {
  try {
    console.log(`Connecting to ${SQL_SERVER} / ${SQL_DATABASE} ...`);

    const cred = new AzureDeveloperCliCredential({ tenantId: TENANT_ID });
    const tokenResponse = await cred.getToken('https://database.windows.net/.default');
    console.log('Token obtained ✅');

    const config = {
      server: SQL_SERVER,
      database: SQL_DATABASE,
      options: { encrypt: true, trustServerCertificate: false },
      authentication: {
        type: 'azure-active-directory-access-token',
        options: { token: tokenResponse.token },
      },
    };

    const pool = await sql.connect(config);
    console.log('Connected to Azure SQL ✅\n');

    // Get table schema
    const schema = await pool.request().query(
      "SELECT COLUMN_NAME, DATA_TYPE, CHARACTER_MAXIMUM_LENGTH, IS_NULLABLE " +
      "FROM INFORMATION_SCHEMA.COLUMNS " +
      "WHERE TABLE_SCHEMA = 'dbo' AND TABLE_NAME = 'CRM' " +
      "ORDER BY ORDINAL_POSITION"
    );

    console.log('=== dbo.CRM Table Schema ===');
    schema.recordset.forEach((c) => {
      const len = c.CHARACTER_MAXIMUM_LENGTH ? `(${c.CHARACTER_MAXIMUM_LENGTH})` : '';
      console.log(`  ${c.COLUMN_NAME} | ${c.DATA_TYPE}${len} | nullable=${c.IS_NULLABLE}`);
    });

    // Get sample data
    const sample = await pool.request().query('SELECT TOP 5 * FROM dbo.CRM');
    console.log('\n=== Sample Data (top 5) ===');
    console.log(JSON.stringify(sample.recordset, null, 2));

    // Count by status
    const statusCounts = await pool.request().query(
      "SELECT Status, COUNT(*) as cnt FROM dbo.CRM GROUP BY Status"
    );
    console.log('\n=== Status Counts ===');
    statusCounts.recordset.forEach((r) => console.log(`  ${r.Status}: ${r.cnt}`));

    await pool.close();
    console.log('\nDone.');
  } catch (e) {
    console.error('ERROR:', e.message);
    if (e.message.includes('firewall')) {
      console.error('HINT: Your IP may not be allowed. Add it to the SQL Server firewall rules.');
    }
  }
})();
