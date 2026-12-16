# Project Technical & Product Brief: Thalassemia Patient Support & NGO Operations System

## 1. Project Context & Core Objectives
*   **Client Profile:** A small-scale welfare NGO operating in a remote area of Pakistan with unstable electricity (frequent load-shedding), intermittent internet, and older Windows desktop PCs.
*   **Operational Model (Non-Hospital):** The organization does **not** operate a hospital. It coordinates and funds care for Thalassemia patients based on medical need and household financial condition—providing free medicines, third-party lab tests, facilitated blood transfusions, arranged external doctor consultations, and direct financial assistance.
*   **Primary Goals:**
    1.  **Complete Digital Child File:** Enter any child's Registration Number to immediately view their entire medical, transfusion, lab, checkup, medicine, financial aid, and family history.
    2.  **Simplicity First (UI/UX):** Easy enough for non-technical clinic staff to operate daily with minimal training.
    3.  **Offline-First Today, Online & Mobile-Ready Tomorrow:** Runs 100% offline on a desktop PC in Phase 1, with an architecture that scales to office LAN/Wi-Fi, cloud hosting, and mobile access later without rewriting the application.
    4.  **Modular & Extensible:** Cleanly structured so future modules can be plugged in without breaking existing clinical or financial data.
    5.  **Vendor Control & Protection:** Cryptographic anti-resale licensing, tamper resistance, encrypted multi-layer backups, and authorized remote access when online.

---

## 2. Finalized Tech Stack & Architecture

### Core Stack
| Layer | Technology | Rationale |
| :--- | :--- | :--- |
| **Desktop Shell** | **Tauri v2** (Windows 10/11, bundled offline WebView2 installer) | Tiny footprint (~15–30 MB installer, ~60–120 MB RAM); runs smoothly on older 4–8 GB office PCs. |
| **Backend API** | **Rust + Axum** (embedded local HTTP REST server on `127.0.0.1`) | Exposes clean JSON endpoints (`/api/v1/...`). Switching to Office LAN (`0.0.0.0`) or Cloud VPS later requires zero frontend rewrite. |
| **Database** | **SQLite via SQLx** (WAL mode + `PRAGMA foreign_keys = ON` + SQLCipher encryption) | Resilient against sudden power outages; standard SQL queries via SQLx allow clean future migration to hosted PostgreSQL. |
| **Frontend UI** | **React + TypeScript + Tailwind CSS + shadcn/ui** | Fast AI-assisted build velocity, responsive layouts ready for mobile/PWA/Capacitor/Tauri Mobile, clean A4 HTML/CSS PDF printing, and native Urdu/RTL text support if needed later. |
| **Type Safety** | `ts-rs` / OpenAPI or `tauri-specta` | Keeps Rust structs and TypeScript interfaces strictly synchronized at compile time. |
| **Auth** | **JWT Token Auth** (Argon2 password hashing) | Works identically for local offline multi-user sessions today and cloud/mobile sessions later. |
| **File Storage** | Abstracted `StorageService` interface | Saves compressed photos, lab scans, prescriptions, and bills to a local folder (referenced by path in DB, never stored as DB blobs); swappable to Cloudflare R2/S3 later in one file. |

### Non-Negotiable Architecture Guardrails (For Antigravity & Codex)
1.  **Vertical Slice Modularity:** Isolate every feature inside its own folder (`src-tauri/src/modules/[feature]/` containing `routes.rs`, `service.rs`, `repo.rs`, `models.rs`, and `src/features/[feature]/`). Shared utilities live strictly in `core/` and `shared/`. Modules never import internal files from other modules.
2.  **Frontend Decoupling:** React communicates **exclusively** with the Rust Axum REST API over HTTP—never directly with SQLite or OS file paths.
3.  **Immutable Versioned Migrations:** Store numbered SQL files in `src-tauri/migrations/` (`001_initial_schema.sql`, etc.). Once shipped, never edit an existing migration—only append new ones. On startup, automatically create a pre-migration safety backup before applying new migrations.
4.  **Sync-Ready & Audit-Safe Schema:**
    *   Every table uses **UUID primary keys** (plus human-readable codes like `REG-2026-001`), `created_at`, `updated_at`, and `created_by`.
    *   **Soft deletes only** (`deleted_at` / `is_active`); no hard `DELETE` on clinical or financial records.
    *   **Data-driven lookup tables** for Locations (District/Tehsil/Village), Lab Test Types, Medicines, and Expense Categories.
    *   Optional `extra_data` JSON column on `patients` and `lab_reports` for future custom fields.
5.  **Automated Test & Release Gate:** Maintain fast `cargo test` integration tests using in-memory SQLite databases covering critical flows (registration, transfusion due dates, lab comparisons, donor 90-day eligibility, stock deductions, Zakat accounting rules, and backup/restore integrity). Every change must pass `cargo test`, `cargo clippy`, and `tsc --noEmit`.

---

## 3. UI/UX Design Rules (Anti-Complexity Layout)
*   **4 Clean Sidebar Workspaces (Not 16 Cluttered Links):** Group all features into **Patient Care**, **Blood Bank & Alerts**, **NGO Finance & HR**, and **Administration**.
*   **Pinned Global Search Bar:** Always visible at the top of every screen. Typing a `Reg #`, child name, father's name, or phone number opens the child's complete digital file in one click.
*   **Role-Filtered Navigation:** Automatically hide workspaces and action buttons that a logged-in user does not have permission to access.
*   **Single Unified Patient Screen:** Clicking any child opens a fixed summary header (photo, Reg #, live age, blood group, lifecycle status, active support package badges, last Hb, next due date, quick-action buttons) with clean tabs underneath instead of forcing staff across multiple pages.
*   **Quick-Action Drawers:** Buttons like **+ Record Transfusion**, **+ Upload Lab Report**, **+ Issue Medicine**, and **+ Log Financial Aid** open fast slide-over forms with today's date pre-filled.
*   **Traffic-Light Status Cues:** Consistent color badges across the app (**Red** = Overdue / Shortage Risk, **Amber** = Due within 7 days / Low Stock, **Green** = Up to date / Eligible Donor).

---

## 4. Complete Module Specifications (16 Modules Across 4 Workspaces)

### Workspace 1: Patient Care & Support

#### 1. Child Registration & Unified Family Intake
*One streamlined form separated into 4 clean collapsible sections (so staff do not fill out separate parent forms):*
*   **Section A — Child Details:** Auto-generated Registration Number (`REG-2026-001`), child photo (file upload or webcam capture), full name, Date of Birth (auto-calculates live age), gender, blood group + Rh factor, child B-Form number, **Lifecycle Status** (*Active*, *Transferred/Moved*, *Treatment Completed/BMT*, *Deceased* — with status date and note), and scanned B-Form/ID attachment.
*   **Section B — Area & Contact:** Cascading **District → Tehsil → Village/Area** selector, full street address, primary and secondary phone/WhatsApp numbers.
*   **Section C — Parents & Family Financials (Linked by `family_id`):**
    *   Includes **"Link to Existing Family"** lookup at the top for siblings (auto-fills all parent and financial fields instantly).
    *   Father's name, CNIC, alive/deceased status, occupation & work details; Mother's name & occupation; monthly household income; total household members; earning members; total affected children in household; housing status (Owned/Rented); financial condition tier (*Zakat Eligible*, *Needs Partial Support*, *Self-Sustaining*); verification notes.
*   **Section D — Assigned Support Package & Baseline Medical Info:**
    *   **Multi-Select Support Entitlements:** Free Medicines, Free Lab Tests, Blood Transfusion Support, Financial Assistance (with optional monthly stipend amount & notes).
    *   Primary diagnosis (e.g., Thalassemia Major), date of diagnosis, diagnosed center/hospital, allergies, viral screening baseline (Hep B, Hep C, HIV), splenectomy status, and permanent clinical notes.
*   **Safeguards:** Duplicate detection warning on matching Father CNIC + Child Name; printable A4 Registration Slip.

#### 2. Complete Patient Profile (Central Digital File)
*   **Pinned Top Banner:** Child photo, Reg #, live age, blood group, Lifecycle Status badge, **Active Support Entitlement badges** (with **"Update Support Status"** button that saves effective date, reason, and history log), pinned clinical warning tags (e.g., Allergies / Hep C), last Hb, next transfusion/checkup date, and quick-action buttons.
*   **9 Organized Profile Tabs:**
    1.  **Overview:** Chronological recent timeline + linked siblings list (1-click jump to sibling profile + **"Add Another Child to This Family"** button).
    2.  **Medical History:** Diagnosis details, previous treatments, allergies, viral screening, splenectomy status, permanent doctor notes.
    3.  **Transfusions:** Facilitated blood transfusion history.
    4.  **Lab Reports:** Third-party lab uploads + comparison tool.
    5.  **Checkups & Consultations:** Arranged external doctor visits + growth chart.
    6.  **Medicines:** Monthly medicine issuance log.
    7.  **Financial Assistance:** Cash/stipend/reimbursement aid log.
    8.  **Family & Financials:** Edit parent/financial assessment (automatically syncs across linked siblings).
    9.  **Documents & Attachments:** Unified gallery of all uploaded B-Forms, lab scans, prescriptions, and referral letters.
*   **Printing:** **Export / Print Complete Digital File (A4 PDF)** with option to include full history or a custom date range.

#### 3. Blood Transfusion History (Facilitated)
*   **Fields:** Transfusion date, external hospital/blood center name, pre-transfusion Hb level, blood group transfused (with instant mismatch warning against child's blood group), quantity (units/ml), optional link to Blood Donor, post-transfusion reactions (None / Mild / Severe + notes), expected next transfusion date (auto-suggested from previous interval, manually editable), arrangement status (`Pending` / `Donor Committed` / `Blood Arranged`), and optional slip image attachment.
*   **Visuals:** Pre-transfusion Hb trend mini-graph and printable transfusion log.

#### 4. Third-Party Lab History & Reports (Hybrid Upload + Structured Entry)
*   **Primary Fast Path:** Test date, external lab name, test category (**CBC**, **Serum Ferritin**, **Hb Electrophoresis**, Viral Screening, LFT/RFT, Other), and **Upload Image(s) or PDF** of the external lab report.
*   **Optional Structured Entry:** Collapsible fields to type key metrics (e.g., Hb, WBC, Platelets, MCV, Serum Ferritin) at upload time or later.
*   **Tools:** Zoomable full-screen image/PDF viewer; **Side-by-Side Comparison View** (select 2–5 dates to compare typed CBC/Ferritin metrics in a table + trend chart with out-of-range pediatric highlights).

#### 5. Arranged Checkups & Doctor Consultations
*   **Fields:** Scheduled date, status (*Scheduled*, *Completed*, *Missed*, *Rescheduled*), external doctor name & clinic/hospital, visit purpose, **Child Weight (kg) & Height (cm)** for growth/dosing tracking, doctor's instructions, prescribed treatment notes, **Upload Prescription Image/PDF**, and next follow-up date.
*   **Integrations:** Weight/Height growth history chart inside tab; upcoming and missed consultations automatically populate the Alerts Center.

#### 6. Medicine Issuance & Light Stock Counter
*   **Patient Issuance:** Issue date, medicine selected from master catalog, dosage/strength, quantity issued, duration (days), funding source (Zakat / General / Donated In-Kind), issued-by user, and 1-click **"Repeat Last Month's Medicines"** button.
*   **Stock Counter Sub-Screen:**
    *   Log incoming stock (medicine/consumable name, quantity, batch number, expiry date, source: *Purchased* or *Donated In-Kind*).
    *   Issuing medicine to a child automatically deducts from current stock balance.
    *   Highlights low-stock items and items expiring within 60 days.

#### 7. Patient Financial Assistance Log
*   **Fields:** Date, assistance type (*Monthly Stipend*, *Travel/Transport Aid*, *External Test/Transfusion Reimbursement*, *Emergency Medical Aid*, *Ration/Other*), amount (PKR), fund source (**Zakat** or **General Fund**), payment method (Cash, Bank Transfer, JazzCash, EasyPaisa), recipient name, notes, and optional signed receipt photo.
*   **Accounting Link:** Default-on **"Auto-Post to Accounting"** toggle creates a linked Zakat or General expense voucher automatically to eliminate double entry.

---

### Workspace 2: Blood Bank, Demand Planning & Insights

#### 8. Blood Demand & Arrangement Board
*Displayed as a compact widget on the Dashboard and a full interactive workspace screen.*
*   **Live 8-Blood-Group Grid (`A+`, `A-`, `B+`, `B-`, `O+`, `O-`, `AB+`, `AB-`):**
    *   Automatically excludes inactive children (*Deceased*, *Transferred*, *Treatment Completed*).
    *   Toggle between **All Active Children** and **Transfusion-Supported Only**.
    *   Columns: Active Children Count, Overdue, Due Next 7 Days, Due Next 15–30 Days, Estimated Bags Needed (based on last transfusion quantity, defaulting to 1 unit), Eligible Donors Ready (last donation at least 90 days ago), and automatic **Shortage Risk** indicator.
*   **Drill-Down Arrangement Split View (Click any blood group):**
    *   **Left Panel:** Upcoming children due in the selected window (`Reg #`, Name, Area, Expected Date, Last Hb, Qty Needed) with status switcher (**Pending → Donor Committed → Blood Arranged**). Marking *Blood Arranged* subtracts from remaining unarranged demand.
    *   **Right Panel:** Eligible donors matching that blood group, sorted by the child's District/Tehsil first, with **"Assign to Child"** and **"Copy WhatsApp Request"** buttons.
*   **Planning Tools:** Switch time windows (7 / 14 / 30 days / Custom range), filter by District/Tehsil, and export a 1-click **Weekly Blood Requirement Sheet** (A4 PDF or WhatsApp-ready text summary).

#### 9. Blood Donor Management
*   **Fields:** Full name, blood group, phone/WhatsApp, cascading area (District/Tehsil/Village), age/gender, last donation date, auto-calculated **Next Eligible Date (+90 days)**, status (*Eligible*, *Temporarily Deferred*, *Permanently Deferred*), and complete donation history.
*   **Tools:** Fast **Emergency Donor Finder** (filter by Blood Group + Area + *Eligible Today Only*) and 1-click **"Log Donation"**.

#### 10. Patient Alerts & Reminders Center
*Automatically ignores children whose Lifecycle Status is not Active.*
*   **4 Dedicated Queues (Grouped into Overdue, Due Today, Due Next 7 Days):**
    1.  Transfusions Due
    2.  Arranged Doctor Checkups & Follow-ups Due
    3.  Lab Tests Due
    4.  Medicine Stock Low / Expiring Soon
*   **Actions:** Filter by area or support status, log **"Parent Contacted / Reminded"** with notes, reschedule directly, or copy formatted WhatsApp reminder text.

#### 11. Area & Location Master
*   Admin/Manager-editable cascading **District → Tehsil → Village/Area** directory.
*   Shows live counts of registered children (broken down by support package) and blood donors per location.

#### 12. Management Dashboard & Reports
*   **KPI Cards:** Total active children, breakdown by Support Package, overdue alerts today, monthly transfusions completed, Blood Group demand snapshot, and (for authorized users) monthly Donations vs. Expenses + Zakat/General balances.
*   **Charts & Exportable Reports (A4 PDF & CSV/Excel):** District/Area Patient Breakdown, Blood Group Distribution, Monthly Transfusions & Checkups, Monthly Medicine Dispensed & Stock Balance, Deserving Families List, and Financial Assistance / Zakat Utilization.

---

### Workspace 3: NGO Finance & HR

#### 13. Financial Donors & Donations *(Strictly Separate from Blood Donors)*
*   **Donor Profiles:** Individual or institutional donor name, phone/WhatsApp, email, city/country, donor type (One-Time / Monthly Regular / Institutional), monthly pledge amount, and donation history.
*   **Donation Entry:** Date, amount (PKR), **Fund Classification** (**Zakat**, **Sadaqah/Khairat**, **General Fund**), payment method (Cash, Bank Transfer, JazzCash/EasyPaisa, Cheque, In-Kind), receiving account, reference number, notes, and auto-numbered **A4 / WhatsApp PDF Donation Receipt**.
*   **Tracking:** Overdue monthly pledges list and yearly donor statements.

#### 14. Basic Accounting (Cash-Book & Fund Tracker)
*   **Accounts & Fund Balances:** Live running balances for **Cash in Hand** and **Bank Accounts**, plus segregated **Zakat Fund** vs. **General Fund** balances.
*   **Vouchers:** Donations auto-post to Income; Patient Financial Assistance auto-posts to Expenses. Manual expense vouchers track category (Medicines, External Lab/Transfusion Bills, Patient Support, Salaries, Rent, Utilities, Fuel/Generator, Office Supplies), account, fund used, payee, and **Attached Bill/Receipt Photo Scan**.
*   **Zakat Compliance Guardrail:** Blocks or explicitly warns against charging administrative expenses (salaries, rent, utilities) to the Zakat Fund.
*   **Audit Protection:** No hard deletes; authorized users **Void** vouchers with a mandatory reason, preserving full history.
*   **Reports:** Monthly Income vs. Expense, Category-wise Expense Breakdown, Cash/Bank Ledger, and Zakat Utilization Report.

#### 15. Basic HR & Payroll
*   **Staff Directory:** Full name, photo, CNIC, phone, address, designation, joining date, status (Active/Resigned), base monthly salary.
*   **Attendance & Leave Log:** Simple monthly grid (Present, Absent, Paid Leave, Half-Day).
*   **Monthly Payroll:** Generates monthly salary sheet (`Base Salary + Allowances - Deductions/Advances = Net Pay`), printable individual **Salary Slips**, and 1-click **"Approve & Post Payroll to Accounting"** (automatically debits General Fund).

---

### Workspace 4: Administration, Security & Backups

#### 16. Users, Granular Permissions & Audit Log
*   **2 Default Roles:** **Super Admin** (unrestricted) and **Manager** (full daily NGO & patient operations).
*   **Granular Permission Matrix:** Super Admin can create additional users anytime and configure per-module access levels (*No Access*, *View Only*, *Add & Edit*, *Full / Void*).
*   **Read-Only Audit Log:** Records user ID, timestamp, module, record ID, and action (`CREATE`, `UPDATE`, `STATUS_CHANGE`, `VOID`, `RESTORE`, `VENDOR_SUPPORT`).

---

## 5. 3-Layer Encrypted Backup & Restore System
*   **Safe Snapshot Engine:** Rust executes SQLite `VACUUM INTO` for atomic, corruption-free snapshots—never raw file copying while active.
*   **Split Sync Strategy:** Full database backed up daily (compact, ~5–30 MB); photos, lab scans, and receipt files synced **incrementally** so slow rural internet only uploads new files.
*   **Encryption & Rotation:** Every backup archive is compressed and encrypted locally in Rust using **AES-256-GCM** with a clinic recovery key (printed on paper at setup). Auto-rotation retains 14 daily, 8 weekly, and 12 monthly backups.
*   **3 Storage Layers:**
    1.  **Local Auto-Backup:** Daily on app open/close + automatically before any database migration, saved to a secondary drive/folder (`D:\ClinicBackups\`).
    2.  **One-Click USB Backup:** Staff-triggered export to an external USB drive.
    3.  **Background Online Cloud Backup:** Non-blocking Rust background queue with automatic retry on dropped connections. Uses **Cloudflare R2** (or Backblaze B2) via static S3 API keys (zero expiring OAuth logins); optional fallback supports pointing encrypted backups to a **Google Drive for Desktop** sync folder.
*   **Visibility & Verified Restore:** Top-bar live indicator (`Local: Today | Cloud: Synced`, turning amber after 3 days offline and red after 7 days). Super Admin-only **Restore** decrypts to temp storage, verifies `PRAGMA integrity_check`, takes a safety backup of the current live DB, swaps cleanly, and restarts.

---

## 6. Vendor Control, Anti-Resale & Remote Access Layer
*   **Hardware-Bound Ed25519 Licensing:** On first boot, Rust hashes hardware identifiers (`machine-uid`: Windows Machine GUID + motherboard/disk serials) into an Activation Request Code. Vendor signs a `license.lic` file containing the Machine ID hash, **locked Organization Name & Logo** (hard-rendered on login and every printed PDF/receipt to stop rebranding/resale), enabled modules, and optional renewal date.
*   **Online License Control API (Cloudflare Workers + D1):** Silent background heartbeat when online reporting `license_id`, `machine_id`, `app_version`, and health metrics. Vendor dashboard can set status to `Active`, `Renewal Notice`, or `Suspended`.
*   **Medical-Safe Offline Grace & Lockout:** Allows a **30–60 day offline grace period** protected by a monotonic clock check against Windows clock rollback. If explicitly `Suspended` or past grace expiry, the app enters **Read-Only Emergency Mode** (staff can still view a child's blood group and medical history, but cannot create/edit records, issue receipts, or export reports).
*   **Signed Auto-Updates:** Uses `tauri-plugin-updater` serving cryptographically signed updates from Cloudflare R2 whenever the PC connects to the internet.
*   **Direct Authorized Remote Access (CGNAT / 4G Friendly):**
    *   **Tailscale Mesh VPN** (installed with written client consent in the service agreement) provides direct private access to the Rust Axum diagnostics API, logs, and filesystem behind PTCL/4G routers with zero port forwarding.
    *   **RustDesk** provides low-bandwidth visual desktop support for staff help and printer troubleshooting.
    *   Protected with vendor 2FA and logged under `Vendor Support` in the app's audit trail.

---

## 7. Phased Rollout Roadmap
1.  **Phase 1 — Core Foundation & Clinical Go-Live:** Tauri v2 + Rust Axum + SQLx/SQLite architecture, Auth + Super Admin/Manager RBAC, Modules 1–12 (Registration + Family/Siblings, Patient Profile, Support Packages, Transfusions, Third-Party Labs, Arranged Checkups + Growth, Medicine Issuance + Light Stock, Financial Assistance Log, Blood Demand Board, Blood Donors, Alerts, Locations, Dashboard), 3-Layer Encrypted Backups, and Ed25519 Hardware Licensing.
2.  **Phase 2 — NGO Finance, HR & Vendor Cloud Portal:** Modules 13–15 (Financial Donors, Basic Accounting with Zakat guardrails, Basic HR & Payroll), full Granular Permission Matrix, Cloudflare Worker License Control API, and Tauri Signed Auto-Updater.
3.  **Phase 3 — Future Cloud & Mobile Expansion:** Deploy the exact same Rust Axum backend to a cloud VPS with PostgreSQL, swap `StorageService` to Cloudflare R2, and ship the existing responsive React frontend as a hosted Web App / PWA / Android app (Capacitor or Tauri v2 Mobile).

---

## 8. Immediate Planning & Engineering Tasks to Start Development
Using this brief, generate the engineering foundation in the following order before writing feature code:
1.  **`ARCHITECTURE.md` & Agent Rules File:** Permanent repository rules enforcing vertical slices, REST-only frontend communication, immutable SQL migrations, soft deletes, and test gates for Antigravity and Codex.
2.  **Monorepo Folder Structure:** Complete Tauri v2 + Rust Axum + SQLx + React/TypeScript workspace layout.
3.  **`001_initial_schema.sql`:** Full normalized SQLite migration covering all 16 modules, UUIDs, lookup tables, `families` sibling linking, `patient_support_history`, `blood_demand` scheduling fields, Zakat/General fund accounting tables, granular RBAC tables, and audit logs.
4.  **API Contract (`/api/v1/...`):** Complete REST endpoint map and shared TypeScript/Rust DTO definitions.
5.  **Milestone-by-Milestone Build Sequence:** Task-by-task implementation plan broken into small, testable prompts ready for Antigravity and Codex.