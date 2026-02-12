# EasyExpenseAI

**An intelligent expense report application powered by a multi-agent AI pipeline built with Microsoft Semantic Kernel, Azure AI Document Intelligence, and Azure OpenAI.**

EasyExpenseAI automates the tedious process of expense reporting. Users upload receipt images or PDFs — flight tickets, hotel invoices, car rental bills — and a pipeline of five specialized AI agents extracts data, classifies the expense, determines the correct cost (even from complex multi-charge invoices), generates structured records, and verifies them against a CRM database in Azure SQL. All of this happens in real-time with a live progress overlay in the browser.

---

## Table of Contents

- [Key Features](#key-features)
- [Solution Architecture](#solution-architecture)
- [Multi-Agent Pipeline](#multi-agent-pipeline)
- [Component Reference](#component-reference)
- [Solution Flow](#solution-flow)
- [Prerequisites](#prerequisites)
- [Local Deployment](#local-deployment)
- [Environment Variables](#environment-variables)
- [Project Structure](#project-structure)
- [Usage](#usage)
- [Troubleshooting](#troubleshooting)
- [License](#license)

---

## Key Features

| Feature | Description |
|---|---|
| **Microsoft Entra ID Login** | Popup-based Azure AD authentication via `@azure/identity` — no client secrets required |
| **Drag & Drop Upload** | Upload JPEG, PNG, TIFF, or PDF receipts with visual previews |
| **5-Agent AI Pipeline** | OCR → Classification → Cost Analysis → CRM → CRM Verification — all powered by Semantic Kernel |
| **Intelligent Cost Analysis** | LLM reads full raw OCR text to determine the actual total from complex invoices (not just a tax component) |
| **Real-Time Progress** | Server-Sent Events (SSE) stream pipeline status to a live overlay in the browser |
| **CRM SQL Verification** | Matches extracted expenses against an Azure SQL `dbo.CRM` table and auto-updates status |
| **Glass Morphism UI** | Modern, responsive design with Bootstrap 5.3 and custom glass morphism effects |
| **Token-Based Auth** | All Azure services (OpenAI, Document Intelligence, SQL) use Azure Identity tokens — zero API keys |

---

## Solution Architecture

```
┌──────────────────────────────────────────────────────────────────────────┐
│                              BROWSER                                     │
│  ┌────────────┐  ┌─────────────────────────────┐  ┌──────────────────┐  │
│  │ Login Page  │  │  Upload + Pipeline Overlay  │  │  Review / CRM    │  │
│  │ (Entra ID)  │  │  (SSE real-time progress)   │  │  Verify Pages    │  │
│  └──────┬──────┘  └──────────┬──────────────────┘  └────────┬─────────┘  │
└─────────┼────────────────────┼───────────────────────────────┼───────────┘
          │                    │                               │
          ▼                    ▼                               ▼
┌──────────────────────────────────────────────────────────────────────────┐
│                      EXPRESS.JS SERVER (Node.js)                         │
│                                                                          │
│  ┌──────────────┐  ┌──────────────────────────────────────────────────┐  │
│  │  Auth Routes  │  │           Agent Orchestrator                    │  │
│  │  /auth/*      │  │                                                │  │
│  ├──────────────┤  │  ┌─────┐  ┌──────┐  ┌──────┐  ┌───┐  ┌──────┐ │  │
│  │ Upload Routes │  │  │ OCR │→│Class.│→│ Cost │→│CRM│→│Verify│ │  │
│  │ /upload/*     │  │  │Agent│  │Agent │  │Agent │  │   │  │Agent │ │  │
│  ├──────────────┤  │  └─────┘  └──────┘  └──────┘  └───┘  └──────┘ │  │
│  │ CRM Verify   │  └────┬─────────┬──────────┬────────────────┬──────┘  │
│  │ /crm-verify   │       │         │          │                │         │
│  └──────────────┘       │         │          │                │         │
└──────────────────────────┼─────────┼──────────┼────────────────┼─────────┘
                           │         │          │                │
              ┌────────────▼──┐  ┌───▼──────┐  ┌▼────────────┐  ┌▼──────────┐
              │ Azure AI      │  │ Azure    │  │ Azure       │  │ Azure     │
              │ Document      │  │ OpenAI   │  │ OpenAI      │  │ SQL DB    │
              │ Intelligence  │  │ (GPT-5)  │  │ (GPT-5)    │  │ dbo.CRM   │
              │ prebuilt-     │  │ Classify │  │ Cost        │  │           │
              │ receipt/      │  │ + CRM    │  │ Analysis    │  │           │
              │ invoice       │  │ agents   │  │ agent       │  │           │
              └───────────────┘  └──────────┘  └─────────────┘  └───────────┘
```

---

## Multi-Agent Pipeline

The core of EasyExpenseAI is a **5-step multi-agent pipeline** orchestrated by [Microsoft Semantic Kernel for JavaScript](https://learn.microsoft.com/en-us/semantic-kernel/). Each agent is a specialized module that processes data and passes results to the next.

```
  Upload        OCR          Classification    Cost Analysis     CRM           CRM Verify
  ──────►    ──────────►    ──────────────►   ─────────────►   ──────────►   ────────────►
  Files       Extract        Categorize       LLM-verified     Generate       Match against
  saved       text &         as Hotel /       total cost       Expense IDs    Azure SQL DB
  to disk     fields         Airfare /        from raw text    & tabular      & update
              via Doc        Car Rental                        report         status
              Intelligence
```

### Agent Details

| # | Agent | Technology | Purpose | Key Details |
|---|-------|-----------|---------|-------------|
| 1 | **OCR Agent** | Azure AI Document Intelligence | Extracts structured fields and raw text from receipts/invoices | Uses `prebuilt-receipt` for meals, `prebuilt-invoice` for hotels/flights/car rentals. Captures vendor, date, amounts, line items, and the full raw OCR text. |
| 2 | **Classification Agent** | Semantic Kernel + Azure OpenAI | Classifies the expense into **Hotel**, **Airfare**, or **Car Rental** | Uses an LLM prompt with a rule-based fallback plugin. The LLM can call a `ruleBasedClassify` function as a tool for keyword hints. |
| 3 | **Cost Analysis Agent** | Semantic Kernel + Azure OpenAI | Determines the **correct total cost** from complex invoices | Sends all extracted amounts, line items, AND the full raw OCR text to the LLM. Critical for flight tickets where Document Intelligence may pick up a tax component (e.g., CGST ₹418) instead of the grand total (e.g., ₹164,621.40). |
| 4 | **CRM Agent** | Semantic Kernel + Azure OpenAI | Generates a unique Expense ID (GUID) and builds a tabular expense record | Uses LLM function-calling with `generateExpenseId` and `createExpenseRecord` tools to produce structured JSON records. |
| 5 | **CRM Verification Agent** | Azure SQL (`mssql` package) | Matches uploaded expenses against the `dbo.CRM` table and updates status | Queries for records matching `UserName` + `ExpenseType` + `ExpenseAmount` (±0.02 tolerance). Updates matched records from status `New` to `Uploaded`. |

### CRM Agent Tabular Output

The CRM Agent produces a unified table displayed on the Review page:

| Column | Description |
|--------|-------------|
| Expense ID | Auto-generated GUID |
| Bill File Name | Original uploaded file name |
| Bill Type | Hotel / Airfare / Car Rental |
| Bill Amount | LLM-verified total cost (INR) |
| Date | Transaction date from receipt |
| Vendor | Merchant / vendor name |

---

## Component Reference

### Server & Middleware

| File | Purpose |
|------|---------|
| `server.js` | Express entry point. Configures Helmet CSP, Morgan logging, sessions, flash messages, static file serving, and route mounting. |
| `config/auth.js` | Azure credential singleton. Creates a credential chain: `AzureDeveloperCliCredential` → `AzureCliCredential` → `DefaultAzureCredential` → `InteractiveBrowserCredential`. All scoped to the configured tenant. |
| `config/dynamics.js` | Expense category definitions and file upload constraints (MIME types, size limits). |
| `middleware/auth.js` | `ensureAuthenticated` guard that redirects unauthenticated users to login. Attaches `user` object to response locals for EJS templates. |

### Agents

| File | Purpose |
|------|---------|
| `agents/orchestrator.js` | Central pipeline coordinator. Processes files through OCR → Classification → Cost Analysis → CRM → CRM Verify. Emits SSE progress events via an `onProgress` callback. |
| `agents/ocrAgent.js` | Calls Document Intelligence directly (no LLM). Structures raw results into vendor, amount, date, line items, and raw OCR text. |
| `agents/classificationAgent.js` | Creates an SK kernel with a `ruleBasedClassify` plugin. Uses LLM prompt + function-calling to classify expenses. |
| `agents/costAnalysisAgent.js` | Sends all financial data **including full raw OCR text** to the LLM to determine the correct grand total. Handles complex invoices with CGST/SGST/surcharges. |
| `agents/crmAgent.js` | Creates an SK kernel with `generateExpenseId` and `createExpenseRecord` tools. LLM orchestrates record creation via function-calling. |
| `agents/kernelFactory.js` | Factory for creating Semantic Kernel instances. Supports both API key and token-based Azure OpenAI authentication. |

### Services

| File | Purpose |
|------|---------|
| `services/documentIntelligence.js` | Azure AI Document Intelligence client. Token-based auth via `@azure/identity`. Uses `prebuilt-receipt` and `prebuilt-invoice` models. Returns structured fields plus `rawText` (full OCR content). |
| `services/sqlDatabase.js` | Azure SQL connection pool with Azure AD token auth. Functions: `getAllNewRecords()`, `getNewRecordsByUser()`, `verifyAgainstCRM()`, `markAsUploaded()`. |

### Routes

| File | Routes | Purpose |
|------|--------|---------|
| `routes/auth.js` | `/auth/login`, `/auth/callback`, `/auth/logout` | Microsoft Entra ID popup-based authentication flow |
| `routes/upload.js` | `GET /upload`, `POST /upload`, `GET /upload/progress/:jobId`, `GET /upload/review` | File upload (returns JSON jobId), SSE progress streaming, and review page |
| `routes/expenses.js` | `/expenses/dashboard`, `/expenses/submit`, `/expenses/history` | Dashboard, report submission, and history pages |
| `routes/crmVerify.js` | `GET /crm-verify`, `POST /crm-verify/match` | Side-by-side CRM comparison and verification trigger |

### Views (EJS Templates)

| File | Purpose |
|------|---------|
| `views/layout.ejs` | Main HTML layout with Bootstrap 5.3, Google Fonts, and flash message rendering |
| `views/login.ejs` | Landing page with Microsoft Entra sign-in button |
| `views/dashboard.ejs` | User dashboard with Upload card, CRM Verification card, AI Pipeline Showcase, and Supported Expense Types |
| `views/upload.ejs` | Drag & drop file upload with live previews and category selector |
| `views/review.ejs` | Post-pipeline page showing agent pipeline visualization, CRM verification banner, expense table, agent log, and editable items |
| `views/crm-verify.ejs` | Standalone CRM verification page with side-by-side comparison and match/verify functionality |
| `views/history.ejs` | Finalized report history with line-item breakdowns |

### Client-Side

| File | Purpose |
|------|---------|
| `public/js/app.js` | Drag & drop handling, AJAX file upload, EventSource SSE connection, pipeline progress overlay with 6 steps (Upload → OCR → Classification → Cost Analysis → CRM → CRM Verify), auto-dismiss alerts |
| `public/css/styles.css` | Glass morphism design system including gradient cards, pipeline overlay animations, and responsive layout |

---

## Solution Flow

### End-to-End User Journey

```
 1. User visits http://localhost:3000
                    │
                    ▼
 2. Login page → "Sign in with Microsoft" (popup)
                    │
                    ▼
 3. Microsoft Entra ID authenticates user → session created
                    │
                    ▼
 4. Dashboard → Click "Upload Receipts"
                    │
                    ▼
 5. Upload page → Drag & drop or browse for receipt files
    Select category (Hotel / Flight / Car Rental / Meal)
    Click "Upload & Process"
                    │
                    ▼
 6. AJAX POST /upload → files saved, jobId returned
    Browser opens SSE connection to /upload/progress/{jobId}
    Pipeline overlay appears with 6 steps
                    │
                    ▼
 7. Orchestrator runs pipeline:
    a. OCR Agent → Document Intelligence extracts fields + raw text
    b. Classification Agent → LLM classifies as Hotel/Airfare/Car Rental
    c. Cost Analysis Agent → LLM reads raw text, determines correct total
    d. CRM Agent → LLM generates GUID + expense record
    e. CRM Verify → SQL query matches against dbo.CRM, updates status
    (Each step streams SSE events to the browser overlay)
                    │
                    ▼
 8. Redirect to Review page
    - Pipeline visualization (all 5 agents shown as completed)
    - CRM verification banner (matched/unmatched)
    - Expense table with editable fields
    - Agent execution log
                    │
                    ▼
 9. User reviews, edits if needed, and finalizes report
                    │
                    ▼
10. Report saved to session → visible in History page
```

### SSE (Server-Sent Events) Flow

```
Browser                              Server
  │                                     │
  │  POST /upload (FormData)            │
  │────────────────────────────────────►│
  │  { jobId: "abc-123", fileCount: 2 } │
  │◄────────────────────────────────────│
  │                                     │
  │  GET /upload/progress/abc-123 (SSE) │
  │────────────────────────────────────►│
  │                                     │  ┌─ Orchestrator starts ─┐
  │  data: { step: "ocr", status: "running" }                      │
  │◄────────────────────────────────────│  │  OCR Agent running    │
  │  data: { step: "ocr", status: "completed", duration: 3200 }    │
  │◄────────────────────────────────────│  │  OCR Agent done       │
  │  data: { step: "classification", status: "running" }            │
  │◄────────────────────────────────────│  │  Classification...    │
  │  data: { step: "costAnalysis", status: "running" }              │
  │◄────────────────────────────────────│  │  Cost Analysis...     │
  │  data: { step: "crm", status: "running" }                      │
  │◄────────────────────────────────────│  │  CRM Agent...         │
  │  data: { step: "crmVerify", status: "completed" }               │
  │◄────────────────────────────────────│  │  CRM Verify done      │
  │  data: { step: "redirect", redirectUrl: "/upload/review" }      │
  │◄────────────────────────────────────│  └───────────────────────┘
  │                                     │
  │  window.location = "/upload/review" │
  │                                     │
```

---

## Prerequisites

### Required Software

| Software | Version | Purpose |
|----------|---------|---------|
| **Node.js** | 18.x or later | JavaScript runtime |
| **npm** | Included with Node.js | Package manager |
| **Azure Developer CLI (`azd`)** or **Azure CLI (`az`)** | Latest | Azure authentication (`azd auth login` or `az login`) |

### Required Azure Resources

| Resource | Service | Purpose |
|----------|---------|---------|
| **Azure AI Document Intelligence** | Cognitive Services | OCR extraction from receipts and invoices |
| **Azure OpenAI** | OpenAI Service | LLM for Classification, Cost Analysis, and CRM agents (requires a GPT-4o or later deployment) |
| **Azure SQL Database** | SQL Database | CRM verification table (`dbo.CRM`) |
| **Microsoft Entra ID** | Azure Active Directory | User authentication (organizational accounts) |

### Azure SQL Table Schema

The `dbo.CRM` table must exist in your Azure SQL database:

```sql
CREATE TABLE dbo.CRM (
    ExpenseID       INT IDENTITY(1,1) PRIMARY KEY,
    UserName        VARCHAR(30)   NOT NULL,
    ExpenseType     VARCHAR(30)   NOT NULL,
    ExpenseAmount   FLOAT         NOT NULL,
    Status          VARCHAR(20)   DEFAULT 'New',
    UploadedDate    DATETIME2     DEFAULT GETDATE(),
    ModifiedDate    DATETIME2     DEFAULT GETDATE()
);
```

---

## Local Deployment

### Step 1: Clone the Repository

```bash
git clone <repository-url>
cd expense-report-app
```

### Step 2: Install Dependencies

```bash
npm install
```

This installs all required packages:
- `express`, `ejs`, `express-session`, `helmet`, `morgan`, `connect-flash` — Web framework
- `@azure/identity` — Token-based Azure authentication
- `@azure/ai-form-recognizer` — Document Intelligence client
- `semantic-kernel`, `@semantic-kernel/openai` — Multi-agent framework
- `openai` — Azure OpenAI SDK
- `mssql` — Azure SQL client
- `multer` — File upload handling
- `uuid` — GUID generation

### Step 3: Authenticate with Azure

The application uses **Azure Identity** (no API keys or client secrets). Authenticate using one of:

**Option A — Azure Developer CLI (recommended):**
```bash
azd auth login --tenant-id <your-tenant-id>
```

**Option B — Azure CLI:**
```bash
az login --tenant <your-tenant-id>
```

Your identity must have the following permissions:
- **Cognitive Services User** role on the Document Intelligence resource
- **Cognitive Services OpenAI User** role on the Azure OpenAI resource
- Network access to the Azure SQL database (your IP must be in the SQL firewall allowlist)

### Step 4: Configure Environment Variables

```bash
cp .env.example .env
```

Edit `.env` with your actual values:

```env
# Azure Tenant & Subscription
AZURE_TENANT_ID=<your-tenant-id>
AZURE_SUBSCRIPTION_ID=<your-subscription-id>

# Azure AI Document Intelligence
DOCUMENT_INTELLIGENCE_ENDPOINT=https://<your-resource>.cognitiveservices.azure.com/

# Azure OpenAI
AZURE_OPENAI_ENDPOINT=https://<your-resource>.openai.azure.com
AZURE_OPENAI_DEPLOYMENT=<your-gpt-deployment-name>
AZURE_OPENAI_API_VERSION=2024-06-01

# Azure SQL Database (for CRM Verification)
SQL_SERVER=<your-server>.database.windows.net
SQL_DATABASE=<your-database-name>

# Application
PORT=3000
SESSION_SECRET=<generate-a-strong-random-string>
NODE_ENV=development
```

> **Generate a session secret:**
> ```bash
> node -e "console.log(require('crypto').randomBytes(64).toString('hex'))"
> ```

### Step 5: Verify Configuration (Optional)

Run the dry-run diagnostic script to validate all Azure connections:

```bash
node test-dryrun.js
```

This checks Document Intelligence connectivity, Azure OpenAI access, and credential chain health.

### Step 6: Start the Application

```bash
node server.js
```

Open **http://localhost:3000** in your browser.

> **Note (Windows):** If `node` is not on your PATH, use the full path:
> ```powershell
> & "C:\Program Files\nodejs\node.exe" server.js
> ```

---

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `AZURE_TENANT_ID` | Yes | Azure AD tenant ID for identity authentication |
| `AZURE_SUBSCRIPTION_ID` | No | Azure subscription ID (informational) |
| `DOCUMENT_INTELLIGENCE_ENDPOINT` | Yes | Full URL of your Azure AI Document Intelligence resource |
| `AZURE_OPENAI_ENDPOINT` | Yes | Full URL of your Azure OpenAI resource |
| `AZURE_OPENAI_DEPLOYMENT` | Yes | Name of your GPT model deployment (e.g., `gpt-4o`, `gpt-5-chat`) |
| `AZURE_OPENAI_API_VERSION` | Yes | API version (e.g., `2024-06-01`) |
| `SQL_SERVER` | Yes | Azure SQL server hostname (e.g., `myserver.database.windows.net`) |
| `SQL_DATABASE` | Yes | Azure SQL database name |
| `PORT` | No | Server port (default: `3000`) |
| `SESSION_SECRET` | Yes | Random string for signing session cookies |
| `NODE_ENV` | No | `development` or `production` |

---

## Project Structure

```
expense-report-app/
├── agents/
│   ├── orchestrator.js          # Multi-agent pipeline coordinator (SSE events)
│   ├── ocrAgent.js              # OCR Agent — Document Intelligence extraction
│   ├── classificationAgent.js   # Classification Agent — LLM expense categorization
│   ├── costAnalysisAgent.js     # Cost Analysis Agent — LLM total cost verification
│   ├── crmAgent.js              # CRM Agent — GUID generation & tabular records
│   └── kernelFactory.js         # Semantic Kernel + Azure OpenAI factory
├── config/
│   ├── auth.js                  # Azure Identity credential chain (singleton)
│   └── dynamics.js              # Expense categories & file upload config
├── middleware/
│   └── auth.js                  # ensureAuthenticated guard + user locals
├── routes/
│   ├── auth.js                  # Microsoft Entra auth routes
│   ├── upload.js                # File upload + SSE progress endpoint
│   ├── expenses.js              # Dashboard, submission, history
│   └── crmVerify.js             # CRM SQL verification routes
├── services/
│   ├── documentIntelligence.js  # Azure AI Doc Intelligence client (token auth)
│   └── sqlDatabase.js           # Azure SQL client (AD token auth)
├── views/
│   ├── partials/
│   │   ├── navbar.ejs           # Navigation bar with brand + nav links
│   │   └── footer.ejs           # Footer with copyright
│   ├── layout.ejs               # HTML layout (Bootstrap 5.3, fonts, flash)
│   ├── login.ejs                # Microsoft Entra sign-in page
│   ├── auth-complete.ejs        # Post-authentication redirect page
│   ├── dashboard.ejs            # Dashboard (Upload card, CRM card, pipeline)
│   ├── upload.ejs               # Drag & drop upload with previews
│   ├── review.ejs               # Pipeline viz + CRM banner + expense table
│   ├── crm-verify.ejs           # CRM verification page (standalone HTML)
│   ├── history.ejs              # Report history with breakdowns
│   ├── report-success.ejs       # Submission success page
│   └── error.ejs                # Error page
├── public/
│   ├── css/styles.css           # Glass morphism + pipeline overlay CSS
│   ├── js/app.js                # Upload, SSE, pipeline overlay JS
│   └── images/                  # SVG illustrations
├── uploads/                     # Temporary receipt storage (gitignored)
├── .env.example                 # Environment variable template
├── .gitignore
├── package.json
├── server.js                    # Express entry point
├── test-dryrun.js               # Azure connectivity diagnostic
├── test-sql.js                  # SQL table schema probe
└── README.md
```

---

## Usage

1. **Sign In** — Click "Sign in with Microsoft" to authenticate with your organizational account via popup.
2. **Upload Receipts** — Navigate to Upload, select a category, drag & drop or browse for receipt files.
3. **Watch the Pipeline** — A real-time overlay shows each agent's progress: OCR → Classification → Cost Analysis → CRM → CRM Verify.
4. **Review Results** — The Review page shows the pipeline visualization, CRM verification banner, and an editable expense table.
5. **CRM Verification** — Navigate to CRM Verify to see side-by-side comparison of uploaded data vs. SQL database records.
6. **View History** — Access all finalized reports from the History page.

---

## Troubleshooting

| Issue | Solution |
|-------|----------|
| `node` not recognized | Add Node.js to your PATH or use the full path: `& "C:\Program Files\nodejs\node.exe" server.js` |
| Azure credential errors | Run `azd auth login --tenant-id <tenant>` or `az login --tenant <tenant>` to refresh tokens |
| Document Intelligence timeout | Intermittent network issue — retry the upload. Ensure your IP has access to the Cognitive Services endpoint. |
| Cost Analysis returns wrong total | Check server logs for `[CostAnalysisAgent]` output. The raw OCR text length is logged. If `rawText: none`, the Document Intelligence response may not have captured the document text. |
| CRM Verify shows no matches | Ensure the `dbo.CRM` table has records with `Status = 'New'` and `UserName` matching your display name. The matching uses ±0.02 tolerance on `ExpenseAmount`. |
| SSE connection lost | The browser auto-redirects to `/upload/review` after 2 seconds. If the pipeline completed, the review page will show results from the session. |
| `semantic-kernel@1.0.0` install fails | Use `semantic-kernel@0.3.0` (pinned in `package.json`). Version 1.0.0 has known issues. |
| Port 3000 already in use | Kill the existing process: `Get-NetTCPConnection -LocalPort 3000 \| ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }` |
| SQL TLS handshake timeout | Azure AD token fetch can timeout on slow networks. Retry or check `SQL_SERVER` / `SQL_DATABASE` values in `.env`. |

---

## Security

- **Zero secrets in code** — All Azure services authenticated via Azure Identity tokens (no API keys or client secrets)
- **Helmet.js** — Sets security headers including Content-Security-Policy
- **Session security** — HTTP-only cookies, `SameSite=Lax`, secure flag in production
- **File validation** — MIME type allowlist and file size limits enforced by Multer
- **Input sanitization** — EJS auto-escaping on all rendered variables
- **Environment isolation** — `.env` file is gitignored; `.env.example` provided as template

---

## License

MIT
