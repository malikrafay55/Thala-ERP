# REST contract v1

All paths below follow /api/v1. HTTPS required outside desktop loopback. JSON UTF-8 unless specified. Rust DTO names and fields below are the source for ts-rs exports. No client persistence types. Reject unknown inputs. Dates YYYY-MM-DD, months YYYY-MM, instants UTC RFC3339, IDs UUID v4 strings, flags boolean, counts safe integers, decimal readings finite numbers, money integer paisa except monthly_stipend_pkr in whole rupees. Optional fields accept null to clear. Omitted PATCH fields remain unchanged.

```text
Success<T> = {data:T, meta:{request_id:string, next_cursor?:string|null}}
Failure = {error:{code:string,message:string,fields?:Record<string,string[]>,request_id:string}}
RecordMeta = {id:UUID,created_at:Instant,updated_at:Instant,created_by:UUID}
Page<T> = Success<T[]>
Login = {username:string,password:string}
Session = {token:string,expires_at:Instant,user:User,permissions:Record<Module,Level>,mode:Mode}
Level = none | view | edit | full_void
Mode = active | renewal_notice | emergency
PatientHit = {id:UUID,reg_no:string,full_name:string,father_name:string,village_id:UUID}
Profile = {patient:Patient,family?:Family,siblings:PatientHit[],support:Support,age_months:number,
 warnings:string[],photo_id?:UUID,last_hb?:number,next_due?:Date,next_checkup?:Date}
Intake = {patient:PatientInput,family:FamilyInput|{id:UUID},support:SupportInput,
 media_ids:UUID[],confirm_duplicate?:boolean}
DemandRow = {blood_group:Group,active:number,unscheduled:number,overdue:number,
 today_to_7:number,day_8_to_14:number,day_15_to_30:number,gross_bags:number,
 remaining_bags:number,ready:number,unassigned:number,shortage:boolean}
Source = {kind:transfusion|consultation|lab_order,id:UUID}
Job = {id:UUID,status:queued|running|verified|failed,error_code?:string}
```

## Route notation and payload dictionary

Each row is method, path, required grant, input and result. Unspecified input is empty. V/E/F mean view/edit/full_void inclusive in ascending order. S means super_admin only. A means authenticated. Public routes expose no private records. Super Admin bypasses grants only. Manager defaults to edit on modules 1–15 and none on administration. Users inherit a template on creation, missing grants deny. Only Super Admin can change grants. Protect last administrator. All read projections require corresponding source V for optional sections, omit forbidden sections including print, search counts and aggregates. Demand grants include minimum operational child and donor summaries, donor contact requires blood_donors.V. Emergency allows authorized reads and session/license recovery only, denies exports, print generation and business mutations. Enforce on server and hide controls.

Resource R(path,grant,Type) expands to GET path V → Type[], GET path/{id} V → Type, POST path E TypeInput → Type, PATCH path/{id} E partial TypeInput → Type. A trailing minus omits PATCH. List paths only accept documented filters. All single-record writes return the refreshed named record unless specified. DELETE exists only for the safe-delete (archive) routes of children, blood donors and NGO donors listed below; it soft-deletes and never removes a row. No other DELETE. POST path/{id}/retire E {reason} → Type soft-retires only R masters marked *. Reject retirement with open dependencies. No generic retirement of events.

Type names are PascalCase singulars of SQL draft tables (Support = patient_support_history, Consultation = doctor_consultations, Aid = patient_financial_assistance, Batch = medicine_stock_batches, Issue = medicine_issuances, Voucher = accounting_vouchers, Attendance = staff_attendance). Wire fields match those columns exactly with RecordMeta, SQL nullable → nullable, enum checks → literal unions, integer flags → boolean. Omit deleted_at, password_hash, session secrets, storage keys, machine identifiers and internal job details. UserInput adds password on create. Inputs omit RecordMeta, server codes, generated columns, role grants, derived balances, donor dates, actor fields, approval fields and nested parent IDs bound by path. Status fields with dedicated actions are create-only. Never accept posting source IDs on manual vouchers. Attachment-bearing inputs accept media_ids as additional UUID array. LabReportInput accepts optional values:LabReportValueInput[]. Embedded children omit owner FK. Responses include authorized media IDs and nested values. SupportInput excludes server sequence. Event corrections require reason and preserve prior values in audit. Do not expose unlisted SQL tables as routes.

200 reads/updates/actions, 201 creates with Location, 202 asynchronous Job. Return ETag based on revision, require If-Match on changes to existing records including actions, except session control. Transactional create commands use client UUID as Idempotency-Key and root record ID. Same actor and identical retry returns original, conflict otherwise. Compare immutable creation audit snapshot. Lists default limit 25, maximum 100, opaque cursor bound to filters, stable ascending id tie-break after sort (default created_at descending, allow name or date where applicable); see List paging below for the per-list order, cursor rules and the special limits. Common filters q for directory name/code/phone, from/to inclusive for dated events, district_id/tehsil_id/village_id for area, patient_id for patient events and status for stateful records. Reject incompatible filters.

400 INVALID_INPUT / INVALID_CURSOR, 401 UNAUTHENTICATED, 403 FORBIDDEN or EMERGENCY_MODE, 404 NOT_FOUND, 409 DUPLICATE_WARNING / MISMATCH_WARNING / CONFLICT / INSUFFICIENT_STOCK, 412 STALE_VERSION, 410 STALE_CURSOR, 413 TOO_LARGE, 415 UNSUPPORTED_MEDIA, 422 RULE_VIOLATION / INSUFFICIENT_BALANCE / AMOUNT_RANGE, 428 REVISION_REQUIRED, 429 RATE_LIMITED, 503 BUSY, 500 INTERNAL. No SQL or paths in messages.

## List paging

Every list returns at most `limit` rows (default 25, 1 to 100, otherwise 400 INVALID_INPUT) and `meta.next_cursor` while more rows follow. A cursor is opaque: pass it back unchanged as `cursor` with the same path and filters. It carries no permissions. Each page is an ordinary request that checks the session and the caller's current grants again, so a revoked grant returns 403 and a grant change that ends the session returns 401 on the next page, and optional sections (such as donor IDs without blood_donors.V) are redacted by the grants in force when that page is read.

Seek lists resume strictly after the last returned row's full sort tuple, ID last. Rows added or removed on pages already read never shift later pages: a row inserted ahead of the position is not returned in that sequence, a row inserted after it is returned once, and no row repeats. The cursor is signed with a key that exists only for the current run of the application and is bound to the endpoint, every filter except `limit` and the signed-in user; it holds no names or free text. `limit` may change between pages.

| List | Order (descending unless noted, ID ascending last) | Cursor kind |
| --- | --- | --- |
| GET /transfusions | coalesce(performed_on, due_on), created_at | seek |
| GET /consultations | coalesce(completed_on, scheduled_on), created_at | seek |
| GET /lab-reports | test_date, created_at | seek |
| GET /lab-orders | due_on, created_at | seek |
| GET /aid | created_at, or paid_on with sort=date | seek |
| GET /vouchers | created_at, or posted_on with sort=date | seek |
| GET /donations | created_at, or received_on with sort=date | seek (v0.1.7; read one page at a time in SQL) |
| GET /patients | reg_no | seek |
| GET /lab-test-types, GET /lab-metrics | name ascending; display_order then name ascending | resumes after the cursor row |
| medicines, stock-batches, issues, accounts, expense-categories, blood-donors, blood-donations, financial-donors, staff, payroll-runs | created_at, or the documented name or date sort | resumes after the cursor row |
| users, audit-logs, families, districts, tehsils, villages | as documented above | numeric offset (unchanged) |

Cursor errors: 400 INVALID_CURSOR for a malformed or altered cursor, one issued for another endpoint, other filters or another user, and a numeric offset sent to a seek list; 410 STALE_CURSOR for a cursor issued before the application restarted, in an older format, more than 12 hours old, or naming a catalog row that has since been removed. On STALE_CURSOR clients start the list again from the first page.

Special limits: GET /patients is the directory lookup. It requires profile.V like before, matches `q` trimmed and case-insensitive against registration number, child, father, phone, village and sub-area, and accepts at most 100 characters of `q` (400 INVALID_INPUT beyond that). Clients cancel a lookup that a newer query or navigation replaces. Lists read in full by the client (CSV export and reference lookups) follow at most 1,000 pages of 100 rows and stop on a repeating cursor; per-patient export details use GET /patients/{id} once per patient, one request at a time, with the same checks as opening the profile.

Migration for existing clients: a client that passes `meta.next_cursor` back unchanged needs no change. A client that built numeric offsets (for example `cursor=25`) for /transfusions, /consultations, /lab-reports, /lab-orders, /lab-test-types, /lab-metrics or /patients must switch to `next_cursor`; numeric values now return 400 INVALID_CURSOR instead of a page that could repeat or skip rows. The bundled client was updated in the same change.

## Session, administration and shared utilities

```text
GET /branding public → {organization,logo_url,mode,revision}
PUT /branding S + administration edit, If-Match revision → BrandingInput {organization,logo_png?,remove_logo,reason} → Branding. Public display fields only. Trimmed organisation name 1–160 characters, reason 1–200. Logo is base64 PNG up to 256 KiB, at most 1024 by 1024. Omit or send null to preserve the logo. Explicit removal clears it. Licence entitlements stay unchanged. Migration 019 stores one audited clinic identity in the encrypted database. Before the first edit the signed branding is used.
GET /branding/logo public → verified logo bytes
POST /auth/login public Login → Session
GET /auth/me A → Session without token
POST /auth/logout A → {revoked:true}
POST /auth/password A {current_password,new_password} → {revoked:true}
POST /auth/recover public Recover {username,recovery_key,new_password} → {reset:true,revoked:true}
R(/users, S, User)   all methods S, password changes via reset only
POST /users/{id}/reset-password S {new_password} → User
PUT /users/{id}/permissions S Record<Module,Level> → effective matrix
GET /audit-logs administration.V ?module,record_id,created_by,action,area,q → AuditLog[]
GET /admin/deleted-records administration.V → DeletedRecord[]
POST /media owner.E multipart(file,purpose,owner_kind) → {id,mime,bytes}
GET /media/{id} owner.V → inline image or PDF bytes
GET /setup bootstrap → boolean
POST /setup bootstrap + X-Setup + Idempotency-Key NewUser → User
POST /auth/refresh A → Session (12-hour sliding window, 24-hour absolute limit)
POST /backup/select administration.E for USB, S otherwise Pick → NativeSelection
POST /backup/configure S Destination → BackupStatus
POST /backup/recovery S Reauth → recovery material (never log or persist in browser storage)
GET /backup/status A → {local_at,cloud_at,pending,local_color,cloud_color}
POST /backups administration.E {target,selection_token?} → Job
GET /backups S → BackupLog[]
GET /backups/{id} administration.V → Job
POST /restores/verify S {selection_token,recovery_key} → Job
POST /restores/{id}/apply S {confirmation} → Job
GET /license A → {mode,renewal_on,grace_remaining_days,modules}
GET /license/activation S → {request_code}
POST /license/import S multipart(license) → license summary
POST /license/refresh S → license summary
POST /support/sessions S {consent_ref,operator,scope,expires_at} → {id,expires_at}
POST /support/sessions/{id}/end S {reason} → {ended_at}
GET /support/diagnostics S + active consent → {version,health,backup_status}
```

Selection tokens are native picker capabilities consumed once by Rust. No raw paths. Stage media per actor, enforce purpose and module on linking, serve only linked content. Owner keys are registration for identity, labs for reports, consultations for prescriptions, transfusions for slips, aid for receipts, accounting for bills and hr for staff. Profile gallery requires profile.V plus owner.V. Worker heartbeat and updater are outbound infrastructure outside v1.

## Patient care

```text
R(/families, registration, Family)
GET /patients profile.V ?q,lifecycle_status,support,blood_group → PatientHit[]
POST /patients registration.E Intake → Patient
PATCH /patients/{id} registration.E partial PatientInput → Patient
GET /patients/{id} profile.V → Profile
GET /patients/{id}/timeline profile.V → {date,kind,id,summary}[]
GET /patients/{id}/documents profile.V → {id,purpose,mime,created_at}[]
POST /patients/{id}/documents registration.E {media_ids} → linked IDs
DELETE /patients/{id} registration.F + If-Match {reason} → Archived
POST /patients/{id}/restore S + If-Match {reason} → Patient
PATCH /families/{id} registration.E + If-Match FamilyChange {family:FamilyInput,reason:nonblank} → Family
POST /patients/{id}/lifecycle registration.E + If-Match {lifecycle_status,status_date,status_note:nonblank} → Patient
GET /patients/{id}/support profile.V → Support[]
POST /patients/{id}/support registration.E SupportInput → Support
R(/transfusions, transfusions, Transfusion)
POST /transfusions/{id}/complete transfusions.E actual fields + next_due_on → Transfusion
GET /patients/{id}/transfusion-suggestion transfusions.V ?performed_on → {next_due_on,interval_days}
R(/lab-test-types, labs, LabTestType)*
R(/lab-metrics, labs, LabMetric)*
R(/lab-orders, labs, LabOrder)
R(/lab-reports, labs, LabReport)
PUT /lab-reports/{id}/values labs.E {values,reason} → LabReport
GET /patients/{id}/lab-comparison labs.V ?report_ids → {date,metric_id,value,unit,flag}[]
R(/consultations, consultations, Consultation)
POST /consultations/{id}/status consultations.E {status,scheduled_on?,completed_on?,follow_up_on?,reason} → Consultation
GET /patients/{id}/growth consultations.V → {date,weight_kg,height_cm}[]
R(/medicines, medicines, Medicine)*
R(/stock-batches, medicines, Batch)-
GET /stock medicines.V ?medicine_id,low,expiring_days → {medicine_id,remaining,low,batches}[]
R(/issues, medicines, Issue)-
GET /patients/{id}/repeat-preview medicines.V ?month → IssueInput[]
POST /patients/{id}/repeat medicines.E {month,items:IssueInput[]} → Issue[]
GET /patients/{id}/usual-medicines medicines.V → UsualMedicine[]
POST /patients/{id}/usual-medicines medicines.E {items:IssueInput[]} → Issue[]
R(/aid, aid, Aid)-
```

Add sibling reuses Intake with existing family ID. Family edits use explicit PATCH only. Exclude family_id from patient edits. Transfusion create accepts due or completed event, completion fields include mismatch_reason on acknowledged retry. Assignment fields only via demand. Lab reports require media, allow zero values, optional order_id resolves matching order. Comparison requires comma-separated IDs from same patient on 2–5 distinct dates. Stock starts at received. Repeat revalidates all rows atomically. Usual medicines lists the newest issue of each medicine given within 90 days of the child's latest issue (newest first), with the usable batch (remaining above 0, not expired today) that expires soonest, `batch_remaining` for that batch and `remaining` across the medicine's usable batches; `batch_id` is null when none is usable, and `funding` is moved to "in_kind" for a donated batch or from "in_kind" to "general" when the batch is purchased. Its POST issues every line in one transaction under the idempotency key (a retry answers the first save; one refused line, such as INSUFFICIENT_STOCK, issues none); 400 INVALID_INPUT for no lines or a line for another child. Aid defaults auto_post true. Linked posts are constrained internal operations, never confer manual accounting rights.

## Planning and reporting

```text
R(/districts, locations, District)*
R(/tehsils, locations, Tehsil)*
R(/villages, locations, Village)*
GET /locations/counts locations.V → {id,children,by_support,donors,financial_donors}[]
GET /locations/map-summary locations.V → MapSummary
POST /locations/villages/merge S {source_village_id,target_village_id,reason} → MergeResult
R(/blood-donors, blood_donors, BloodDonor)
POST /blood-donors/{id}/status blood_donors.E {status,reason} → BloodDonor
DELETE /blood-donors/{id} blood_donors.F + If-Match {reason} → Archived
POST /blood-donors/{id}/restore S + If-Match {reason} → BloodDonor
R(/blood-donations, blood_donors, BloodDonation)-
GET /demand demand.V → DemandRow[]
GET /demand/{group}/children demand.V → {patient,due_on,last_hb,bags,estimated,arrangement_status,transfusion_id,assigned_donor_id}[]
GET /demand/{group}/donors demand.V + blood_donors.V ?patient_id → BloodDonor[]
POST /demand/{id}/arrangement demand.E {arrangement_status,assigned_donor_id?,reason?} → Transfusion
GET /alerts alerts.V ?queue,bucket,support → {source,due_on,bucket,summary,patient_id?}[]
AlertRow (v0.1.7) also carries readable fields so Today and the alerts list never parse `summary`: name (child, or medicine with strength), reg_no, label ("Transfusion", "Checkup with Dr X", "Lab test: CBC"), blood_group, place (village, tehsil), photo_id and phone (both only with registration.V, else null), batch_no and remaining for batch rows, remaining and threshold for low-stock rows. `summary` uses ", " between village and tehsil, and a low-stock summary reads "Iron syrup: 4 left, low at 5". AlertSummary.preview titles read "Name (REG), transfusion", "Item, batch B1 expires 3 Jan 2027" or "Item: 4 left"; each preview also has `detail`, what is due and when in words: "Transfusion overdue 3 days", "Checkup with Dr X due today", "Expires in 20 days, 2 units left", "Low stock, low at 5" or "Out of stock".
POST /alerts/contact alerts.E {source,notes} → Reminder
POST /alerts/reschedule alerts.E + source.E {source,due_on,reason} → updated source
GET /dashboard dashboard.V ?month → {active,by_support,overdue,transfusions,demand,finance_paisa?}
GET /dashboard/money dashboard.V ?month → the same Overview with only finance_paisa (null without accounting and donations view); every other part null and not computed. Reports reads this one, so a failure elsewhere cannot hide the month's money
GET /reports/{key} dashboard.V + key.V ?month,format → Report or CSV
```

Districts, tehsils and villages are wire type Location {id,name,district_id,tehsil_id,sub_area,RecordMeta}; districts and tehsils list by sort_order then name (Kotli first, Outside AJK last) and are pre-seeded by migration 004. Village sub_area is an optional Union Council / Post Office / Mohalla qualifier; PlaceInput accepts sub_area (null clears). Active villages are unique on (tehsil_id, trimmed case-insensitive name, trimmed case-insensitive sub_area); a clash returns 409 DUPLICATE_PLACE so the client can offer the existing village or a qualified new one. Clients label villages "Name (Sub-area)" and show the hierarchy "Village · Tehsil, District". Merge requires both villages active in the same tehsil (422 RULE_VIOLATION otherwise), moves every patient, blood donor and NGO donor reference to the target in one transaction, writes an UPDATE audit row per moved record and a MERGE row on the source, retires the source (deleted_at, merged_into) and returns MergeResult {target,patients,blood_donors,financial_donors}.

MapSummary = {as_of,districts,tehsils,villages:AreaSummary[],outside_ajk_summary:OutsideSummary}. AreaSummary = {id,name,parent_id,sub_area,sort_order,outside_ajk,active_children,children_by_support,blood_donors_total,blood_donors_eligible_today,upcoming_blood_demand_30d,financial_donors_count,total_donations_pkr}. OutsideSummary = {active_children,blood_donors_total,financial_donors_count,total_donations_pkr,by_country:{country,financial_donors,total_donations_pkr}[]}. Every metric counts active (not soft-deleted) records only and is null when the caller lacks the source grant: children need registration.V, blood donors blood_donors.V, demand demand.V, NGO donors and totals donations.V. upcoming_blood_demand_30d counts open (not completed) transfusions due on or before today+30, overdue ones included, for active children. total_donations_pkr is whole rupees of non-voided cash and bank donations (in-kind excluded). The outside summary covers the Outside AJK district plus NGO donors with no AJK placement, grouped by country.

Safe delete: DELETE requires a non-empty reason (400 otherwise) and full_void on the owning module (registration, blood_donors, donations) or Super Admin; restore is Super Admin only. Both are business mutations, so emergency mode denies them, and both write the record's audit row (SOFT_DELETE or RESTORE with the record snapshot) in the same transaction. Archived = {id,kind:patient|blood_donor|financial_donor,deleted_at}. DeletedRecord = {id,kind,name,detail,area,deleted_at,deleted_by,reason,updated_at}; each kind appears only with its source V grant. Archiving a child releases its open demand assignments. Soft-deleted children leave patient lists, search, alerts, demand, dashboard KPIs, reports and the map; soft-deleted blood donors leave donor lists, demand counts and the map; soft-deleted NGO donors leave the donor directory and the map while posted donations and vouchers stay intact and show the donor as "Archived Donor". FinancialDonor gains optional district_id, tehsil_id and village_id alongside city and country.

Donor filters blood_group and eligible_today. Board accepts area, supported_only, window=7|14|30|custom, from/to, bucket and arrangement_status. Encode plus as %2B. Assignment ID is open transfusion ID. Require blood_donors.V to assign. Forward transitions only, release to pending with reason if unavailable. Alert queues transfusion, consultation, lab, stock. Buckets overdue/today/next_7 and inventory low/expiring/expired. Stock source uses batch or medicine ID and has no parent actions. Require source V for all queues. Finance KPIs require accounting.V and donations.V.

Report = {title,columns:string[],rows:(string|number|null)[][],totals_paisa:Record<string,number>}. Money totals (finance_paisa, totals_paisa) are whole paisa summed as integers; a sum that would overflow or exceed 9,007,199,254,740,991 paisa (the exact JSON number range) returns 422 AMOUNT_RANGE instead of a rounded figure. Negative balances are returned as negative paisa and are never refused. Keys and extra grants are area, blood-groups, deserving-families (registration), monthly-transfusions (transfusions), monthly-checkups (consultations), dispensed and stock (medicines), assistance (aid), utilization, income-expense, categories and ledger (accounting). Financial filters account_id, fund, category_id. CSV UTF-8 with spreadsheet formula escaping. Use same filtered rows for A4.

## NGO Finance & HR

```text
R(/financial-donors, donations, FinancialDonor)
DELETE /financial-donors/{id} donations.F + If-Match {reason} → Archived
POST /financial-donors/{id}/restore S + If-Match {reason} → FinancialDonor
R(/donations, donations, Donation)-
GET /pledges/overdue donations.V ?month → {donor_id,due_paisa,paid_paisa}[]
GET /financial-donors/{id}/statement donations.V ?year → {donations,totals_by_fund}
R(/accounts, accounting, Account)*
GET /payment-accounts aid.E or donations.E or hr.E → {id,name,kind}[]
R(/expense-categories, accounting, ExpenseCategory)*
R(/vouchers, accounting, Voucher)-
POST /vouchers/{id}/void accounting.F {reason} → VoucherVoid
GET /balances accounting.V ?as_of → {account_id,fund,balance_paisa}[]
R(/staff, hr, Staff)
GET /attendance hr.V ?month,staff_id → Attendance[]
PUT /attendance hr.E {month,entries:AttendanceInput[]} → Attendance[]
R(/payroll-runs, hr, PayrollRun)-
GET /payroll-runs/{id}/items hr.V → PayrollItem[]
PATCH /payroll-items/{id} hr.E {allowance_paisa,deduction_paisa,advance_paisa} → PayrollItem
POST /payroll-runs/{id}/approve hr.E {confirmation} → PayrollRun
```

Manual vouchers are expenses only. Source totals include void status without mutating source entries. Monthly pledge shortfall uses completed months from pledge start, excludes noncash and voids. Payroll create accepts month and account_id, snapshots active staff base pay. Attendance writes are atomic upserts. Freeze approved items.

## Output actions

POST /outputs/{template} {id?,from?,to?,filters?,format:a4|text} → {branding,as_of,sections:Report[],text?,notes,title,facts:{label,value}[],signatures,file_parts}. title is the document heading, facts the labelled values printed above the tables (empty values left out), signatures the signature lines, file_parts the parts of the saved PDF name (core::export_name::print_parts, mirrored by printParts in TypeScript and checked against tests/fixtures/print-titles.json). The patient templates return the print read model; registration-slip adds family_code. Bind filters to same validated read contracts. ID required except weekly and report. Every template requires V on its named module and included sources. registration-slip (registration), patient-file (profile, optional date range), transfusion-log (transfusions), weekly (demand), receipt (donations), statement (donations), voucher (accounting; one cash book entry, A4 only), salary-slip and payroll-sheet (hr), report (dashboard plus report grants). Text only for weekly, donor-request (demand plus blood_donors), reminder (alerts plus source), receipt. Use minimized copy-only WhatsApp text, no automatic transmission. Render A4 via shared print CSS and locked branding. Emergency disables output routes and CSV. OS screenshots and printing outside the app cannot be guaranteed blocked.

## Desktop CSV and QA additions

- POST /reports/{key}/save?format=csv uses the same filters and permissions as GET /reports/{key}. It saves the authorized report through the Windows picker and returns the filename as envelope data.
- POST /csv/{module} accepts a Report for the selected entry template or export. The title is a short alphanumeric or hyphenated filename stem. Columns and rows must have matching widths. The picker supplies the destination. Both save routes require an Idempotency-Key for audit correlation. Cancellation returns CANCELLED. Write failures return CSV_WRITE. Emergency mode blocks both routes.
- CSV entry uses the original module creation routes, including the existing monthly attendance PUT. See [CSV workflows](CSV_AND_QA.md) for format, references and retry semantics.
- GET /audit-logs accepts q alongside module and action. Actor and record labels supplement the original identifiers. Detailed entity resolution is limited to Super Admin.
- Document.original_name is nullable for legacy media. LabMetric.deleted_at distinguishes historical definitions in patient profiles. Editing a used definition versions it. A registration slip includes father_name and father_cnic with registration access.

### v0.1.6 synthetic release rules

- Complete a selected booking through its revision-checked completion route. A standalone performed event supersedes only an exact supplied due date for that child. Omitting it preserves open bookings. A conflicting new appointment returns 409 and rolls the transaction back.
- Transfusion.donation_mismatch signals a linked donation on a different donor. It is false without blood_donors.V. Donor corrections retain the original donation history and audit discrepancies separately.
- Deserving families require an active child. Transfer or death does not remove historical monthly activity or payments.
- PayrollItem.absence_days counts absent and half-day entries as flagged dates. possible_partial_month flags joining after month start or possible departure based on current resigned status. There is no resignation date. These advisory fields never change amounts. Approval posts on the approval date and locks the whole month's attendance, including CSV writes (409 ATTENDANCE_LOCKED). Reprints label current staff details and retain recorded pay.

### v0.1.7 additions

New routes

| Method and path | Grant | Input | Result |
| --- | --- | --- | --- |
| POST /transfusions/{id}/cancel | transfusions.E, If-Match revision | CancelBooking {reason: code from the reason list, note?: string (required when the reason says so)} | Transfusion with cancelled_at, cancelled_by, cancel_reason; a committed donor is released |
| GET /transfusion-cancel-reasons | transfusions.V | none | CancelReason[] {code, label, note_required} |
| GET /patients/{id}/open-booking | transfusions.V | none | Transfusion or null: the one open booking Record visit may link to. Linking stays explicit through POST /transfusions/{id}/complete |
| POST /blood-donations/{id}/replace | blood_donors.F | DonationReplace {donor_id, reason} | BloodDonation: the new row. The old row is soft-deleted with replaced_by; both donors' last_donation_date are recomputed; demand is released where needed |
| POST /payroll-runs/{id}/undo | Super Admin | PayrollUndo {reason} | PayrollRun (soft-deleted). The payroll voucher is voided by an appended void voucher; the original stays. A second undo is refused |
| GET /attendance/summary?month=YYYY-MM | hr.V | none | AttendanceSummary {month, locked, lock_message?, weekly_off_day, rows: StaffAttendanceSummary[] {staff_id, name, staff_code, from, to, present, absent, paid_leave, half_days, public_holidays, weekly_off, unmarked_working_days}} |
| GET /patients/{id}/print?copy=donor_safe\|full&from&to | patients.V | none | Print read model {copy, hidden: string[], ...}. donor_safe removes the hidden fields on the server. The copy identifies the child. 0.1.8 narrows the donor copy to the clinical minimum (see v0.1.8 additions). |
| POST /media/{id}/save | source module V | none | Saved file name (backend save dialog) |
| GET /clinic-settings | A | none | ClinicSettings {weekly_off?, slip_reminder?, hb_reference_g_dl?, hb_check_low_g_dl?, hb_check_high_g_dl?} |
| PUT /clinic-settings | Super Admin | ClinicSettingsInput {settings, reason} | ClinicSettings (audited) |
| GET /lab-test-types/usage | labs.V | none | LabTypeUsage[] {test_type_id, reports, orders} for every live category; a category with reports or orders cannot be retired |

Changed fields and filters

- BloodDonor gains eligibility_note: "Permanently deferred", "Temporarily deferred" or null.
- Transfusion gains cancelled_at, cancelled_by, cancel_reason and actual_donor_deferred (true when the recorded actual donor is deferred; saving is allowed and audited).
- PayrollItem: absence_days is replaced by absent_days and half_days.
- Attendance status vocabulary adds public_holiday and weekly_off (CSV codes PH and OFF); neither counts as an absence.
- Directory rows: next_due is null and stopped is true for children who are not active. last_hb and last_hb_on are the Hb before the latest recorded transfusion and its day, null without transfusions.V or when none is recorded. photo_id is the child's current photo (GET /media/{id}); null when none is linked or the caller lacks registration.V. Directory accepts lifecycle and village_id; overdue pledges accept donor_id; blood donors and financial donors accept village_id.
- Stock gains days_left: about how many days the usable stock lasts at the issue rate of the last 90 days (today included), rounded down; null when nothing was issued in that time.
- AuditLog gains description (plain sentence), readable record_label, area, backup_target and backup_operation. GET /audit-logs accepts area.
- DemandChild gains assigned_donor_name (the assigned donor's name, null without blood_donors.V), so the board no longer reads every donor.
- GET /donations pages in SQL with a seek cursor (see List paging); a cursor from another filter or sort is 400 INVALID_CURSOR. The donor list reads only its newest page for Recent donations.
- CSV file names are built from the report title and date, for example Children_by_Area_2026-12-22.csv, or the month for monthly reports (Monthly_transfusions_2026-12.csv). Reserved Windows names, illegal characters and trailing dots are removed; Urdu is kept. Data columns keep ISO dates.

New error codes

| Code | Status | When |
| --- | --- | --- |
| DONOR_DEFERRED | 409 | Logging a donation, or an edit that would log one, for a permanently or temporarily deferred donor |
| LAST_SUPER_ADMIN | 409 | Changing the role of, or deactivating, the last active Super Admin, including the last one changing their own account (checked before the self-change refusal, which stays 403 while another Super Admin exists) |
| FILE_WRITE | 500 | A file could not be written to the chosen folder |

503 BUSY is also returned when another save holds the database past the busy timeout (SQLite busy or locked). Nothing was written and the request can be sent again; the client says "The clinic database is busy. Nothing was saved. Wait a moment and try again."

GET /audit-logs reads one page (numeric offset, newest first) before it builds the readable labels, so a page costs the same however long the log is.

Schema: migrations 010 to 016 ship in 0.1.7 and are locked with 001 to 009 in `released_sql_is_immutable` (SHA-384 of the exact CRLF bytes). Any further schema change goes in 017 and up. A clinic upgrading from 0.1.6 gets one checked pre-migration copy of its database before 010 runs.

ATTENDANCE_LOCKED now carries a worded message naming the month, for example "Salary for December 2026 is approved. Undo it to change attendance." When error.message differs from error.code, the client shows the message as given.

### v0.1.8 additions

New routes

| Method and path | Grant | Input | Result |
| --- | --- | --- | --- |
| POST /auth/recover | public (no session) | Recover {username, recovery_key, new_password} | {reset: true, revoked: true}. A Super Admin who forgot their password sets a new one with the clinic recovery key from the printed recovery sheet (64 hexadecimal characters; spaces and dashes are ignored). Every session of that account is signed out. Audited (UPDATE on success, STATUS_CHANGE on a wrong key). Allowed in emergency mode |
| POST /auth/lock | any session, locked or not | none | {locked: true}. Locks the caller's session on the server: every other request with it answers 401 LOCKED until unlock or sign out. Locking twice is fine. Audited ("Screen locked"). Allowed in emergency mode |
| POST /auth/unlock | the locked session | Reauth {password} | {locked: false}. The account's password unlocks the session (401 UNAUTHENTICATED when wrong; 429 RATE_LIMITED after 12 tries for one account in a minute). Audited ("Screen unlocked"). Allowed in emergency mode |
| GET /backup/leftovers | Super Admin | none | Leftover[] {name, kind: pre_migration \| before_restore \| rejected, bytes, modified_at, keep}, newest first. keep is true for the newest pre-migration copy. Links are never listed |
| POST /backup/leftovers/cleanup | Super Admin | LeftoverCleanup {names: string[], 1 to 200} | CleanupResult {removed: Leftover[], remaining: Leftover[]}. Every name must be a listed leftover (404 NOT_FOUND otherwise) and not the kept copy (409 KEEP_NEWEST_COPY); otherwise nothing is removed. Each removal is audited with its name and size |
| GET /backup/inventory | Super Admin | none | Inventory: counts, sizes and ages of restore evidence, interrupted restores, staging leftovers, pre-migration copies, orphan and unlinked media, live media verification (referenced, verified, missing, damaged, legacy_plaintext), browser profiles and links not followed. Reads only; can take a while on a large media folder |
| POST /backup/inventory/acknowledge | Super Admin | none | Acknowledged {audit_id}: an audit row records the inventory counts. Removes nothing |

While a session is locked, GET /auth/me, POST /auth/refresh and every module route answer 401 LOCKED; POST /auth/logout still signs it out. Locks live in memory: a restart signs every session out anyway.

Errors for POST /auth/recover: 401 UNAUTHENTICATED for a wrong key, an unknown username, or an account that is not an active Super Admin (the answer does not say which); 429 RATE_LIMITED after 5 tries for one username in a minute (60 tries in a minute in all, shared with sign-in); 400 INVALID_INPUT when the new password is not 12 to 128 characters; 503 NOT_CONFIGURED when backups were never set up, so no recovery key exists yet.

Changed behaviour and fields

- Blood donors are 18 to 60 years old, in whole years, on the day they are registered (or their date of birth is changed) and on every new donation day. Outside that range: 422 DONOR_AGE. Corrections of donations already recorded are not refused for age (owner default until confirmed): a date of birth change (its reason is required) that puts a recorded donation outside 18 to 60, and POST /blood-donations/{id}/replace (or a transfusion's actual donor correction that moves its linked donation) to a donor who was outside 18 to 60 that day, are kept, and the audit row adds "donor was N on <date>, outside 18 to 60".
- A donation within 90 days of another live donation of the same donor, or of a transfusion that donor gave for with no donation linked, is refused with 409 DONOR_COOLDOWN. BloodDonationInput gains optional historical (boolean) and reason (string, up to 500 characters): an old donation dated before today, sent with historical=true and a reason, is accepted and the reason is written to the audit log. historical=true without a reason is 400 INVALID_INPUT. The same check applies to the last donation date given when a donor is registered or edited, and so does the 18 to 60 age rule (422 DONOR_AGE on that date). A second live donation of one donor on one day is 409 DONATION_SAME_DAY, also when a donation is moved to that donor with POST /blood-donations/{id}/replace (a move within 90 days of another donation is kept and the audit note says so).
- Migration 017 turns the one-donation-per-donor-per-day rule into a partial unique index over live rows (one_live_donation), so a donation moved away (soft deleted with replaced_by) no longer blocks its first donor on that date; moving it back works.
- Deferring or archiving a donor releases every open booking that holds the donor, blood arranged included, to pending with no donor, audited with "Donor deferred" or "Donor archived". Logging a donation keeps a blood arranged booking.
- GET /demand/{group}/donors accepts compatible=true: ready donors of other blood groups the child may receive (ABO and Rh red cell compatibility) are listed after donors of the child's own group. POST /demand/{id}/arrangement accepts a compatible donor of another group only with a non-empty reason (422 GROUP_NOTE_REQUIRED without it); the audit row names both groups and the reason.
- Demand bags: a last transfusion recorded in ml counts ceil(ml / 300) bags (estimated stays true).
- Donor copy (copy=donor_safe): the clinical minimum only. Kept: photo, name, registration number, village, diagnosis, transfusions, checkups, medicines and lab results other than viral screening. hidden lists, and the server removes: CNIC, B-Form, Phone, Street address, Father CNIC, Secondary phone, Household income, Verification notes, Hepatitis B, hepatitis C and HIV results, Viral screening lab results, Warnings, Clinical notes, Transfusion reaction notes, Booking cancel reasons (a cancelled booking still shows when it was cancelled), Lab report notes, Mother's name and work, Father's work, Brothers and sisters, Support changes, Financial aid, Documents and activity. The saved PDF name uses the registration number, not the child's name (REG-2026-0001_Complete_File_Donor_Copy_2026-12-22). Viral screening lab results: a lab category whose name, or every one of whose readings, names viral screening, hepatitis, HBsAg, HBV, HCV or HIV (also with an "Anti-" prefix) is left out of categories, metrics, reports and orders; screening readings recorded in another category are removed from their report, and a report left with no readings is left out.
- Emergency mode also refuses GET /patients/{id}/print (403 EMERGENCY_MODE). GET /media/{id} stays viewable.
- Zakat to a family that is not marked Zakat eligible: POST /aid with fund=zakat and POST /issues with funding=zakat are refused with 409 ZAKAT_NOT_ELIGIBLE unless AidInput.zakat_reason or IssueInput.zakat_reason (up to 500 characters) says why; the reason is written to the audit log. CSV entry goes through the same routes, so the rule holds there too.
- A child marked deceased or transferred: open transfusion bookings are cancelled (reason "Child moved, stopped or died: ...") and scheduled checkups are closed, each audited. The profile shows no next due date or next checkup for a child who is not active.
- Overdue pledges count every money donation from the first day of the pledge's first month through the end of the checked month (today for the current month), summed in SQL, so a catch-up payment clears earlier months.
- Payroll draft (POST /payroll-runs) includes a resigned staff member who has attendance marks in that month.
- New staff codes are one more than the highest STF number ever given, archived staff included, so a code is never reused.
- Marking attendance on a day whose mark was removed brings that mark back live with the new status. Month reads of attendance use a date range on work_date (index ix_staff_attendance_work_date).
- GET /blood-donors filters (district_id, tehsil_id, village_id, blood_group, status, eligible_today) and searches (q: name, any case, or phone digits; up to 100 characters) in SQL, newest first (created_at descending, id), with limit 1 to 100 (default 25) and a signed seek cursor bound to the filters (400 INVALID_CURSOR for a cursor from other filters). This is the endpoint for the donor picker: `?q=...&limit=25`.
- GET /blood-donations?donor_id= (optional from, to) reads one donor's live donations in SQL a page at a time, newest first (donated_on, then created_at descending, then id), with limit and a signed seek cursor.
- GET /families takes only q (father's name, family code or CNIC; up to 100 characters), limit (1 to 100, default 25) and cursor (signed, family_code descending then id). Other parameters are 400 INVALID_INPUT. This is the endpoint for the family picker.
- GET /audit-logs?q= finds the records whose readable label holds the text first, then reads the matching entries newest first a page at a time and labels only that page. A search of several words (or one a fallback label could hold: "Record", "Sign-in session", "Support session", "Number sequence") first keeps the entries in which every word is in the actor, the reason or the record label (or, for a fallback word, the entries that get that label), then matches the whole text on those, newest first, until the page is full. The results are the same as matching the whole text against every entry; words the label "Record" holds narrow nothing.
- GET /patients/{id} keeps the 100 most recent entries of transfusions, consultations, reports, orders, issues, assistance, documents and activity, and adds counts {recent: 100, transfusions, consultations, reports, orders, issues, assistance, documents, activity} with the full numbers. A profile tab shows the rest from the paged lists (GET /transfusions, /consultations, /lab-reports, /lab-orders, /issues, /aid with patient_id), GET /patients/{id}/timeline and GET /patients/{id}/documents. counts is null everywhere else; prints and GET /patients/{id}/print keep the whole history.
- GET /staff reads the documents of the returned page in one query.
- BackupStatus gains media_problems (attachments found missing or damaged by the check before the last upgrade) and media_checked_at. A missing or damaged attachment no longer stops an upgrade: the copy taken first must still pass the database integrity and foreign key checks, and the attachment count is written to the audit log (record attachment-check, by the system actor). Every backup (daily, manual, safety) does the same: an attachment whose file is missing or damaged is left out of the archive and listed in its manifest (`missing`, media ids), the archive is still written and verified with everything else, and an attachment-check audit row records the count and up to 100 media ids, so media_problems shows the newest backup's count. A clean backup after such a warning records the all-clear. A restore brings those records back without a file, as they were. Those audit rows do not count as a change for the close-time backup check.
- Closing Thalas writes a close-time backup only when clinic records changed after the newest verified daily started (sign-ins and the backups' own bookkeeping do not count).
- Ordinary restore rejects other-edition backups with OTHER_EDITION and warns with EDITION_UNKNOWN when no edition was recorded (through 0.1.7).
- Both POST /restores/verify and POST /restores/{id}/apply accept import_review (boolean, default false). Set true on both requests only for a complete Review-stamped archive going into activated Standard with an active licence. Requires Super Admin and the same actor, verified job, revision and explicit confirmation. A mode mismatch invalidates the stage. Ordinary restore never selects this path automatically. Replacement preserves destination licensing and recovery credentials and writes a safety copy and audit trail.
- Daily retention also removes expired dailies from the cloud copy and the sync folder (when that fails, the local file stays for the next pass) and removes attachment copies (objects/) that no remaining archive in that folder names, here and in the sync folder. Attachment copies in the cloud (thalas/objects/) are pruned the same way: the bucket is listed, every archive there is read from its local copy, and an object no archive names and older than one hour is removed. When an archive in the bucket has no readable local copy, nothing is removed; a cloud that cannot be reached is tried again at the next retention check. Removals are audited ("from the cloud copy").
- A queued cloud or sync copy whose archive name is not valid fails with job error_code INVALID_NAME (audited); the rest of the queue continues.
- Uploads that no record used within 24 hours are soft deleted at startup, their files removed and each one audited ("Unused upload removed").
- Only one native file dialog opens at a time (POST /backup/select, POST /reports/{key}/save, POST /media/{id}/save); a second answers 409 DIALOG_OPEN.
- Licence request code (GET /license/activation): new codes hash the Windows machine GUID with the board serial number and leave out the disk numbered 0. Licences issued for 0.1.7 request codes keep working, and after one start with a complete hardware read a failed read or a different disk 0 on the same computer keeps the licence active. The hardware read before the window opens is limited to 10 seconds; a failed or slow read is retried in the background (three attempts) and the licence is checked again then. On the first 0.1.8 start, when the read fails and no complete read has been remembered yet, a saved licence whose signature verifies and whose last status was active or renewal notice stays in use (GET /license reason says the hardware could not be read yet) until the next complete read confirms or ends it.
- Adding an account, expense category, medicine or lab category under the name of a retired one brings the retired record back (same id, history kept), audited as RESTORE. Adding an account or expense category under a retired name with different settings (another account kind, classification or Zakat setting) is refused with 409 RETIRED_DIFFERENT and the retired record is left as it was.

New error codes

| Code | Status | When |
| --- | --- | --- |
| DONOR_AGE | 422 | The donor is younger than 18 or older than 60 at registration or on the donation day |
| DONOR_COOLDOWN | 409 | A donation within 90 days of another donation of the same donor, without historical=true and a reason on an old donation |
| DONATION_SAME_DAY | 409 | The donor already has a live donation on that day |
| GROUP_NOTE_REQUIRED | 422 | Committing a compatible donor of another blood group without a reason |
| ZAKAT_NOT_ELIGIBLE | 409 | Zakat aid or Zakat medicine for a family that is not Zakat eligible, without a reason |
| LOCKED | 401 | The session was locked with POST /auth/lock; unlock with the password or sign out |
| DIALOG_OPEN | 409 | Another native file dialog is already open |
| KEEP_NEWEST_COPY | 409 | A leftover cleanup named the newest pre-migration copy |
| RETIRED_DIFFERENT | 409 | An account or expense category was added under a retired name with different settings |

Backup job error codes added: OTHER_EDITION (restore check refused), EDITION_UNKNOWN (warning on a verified restore check), INVALID_NAME (queued copy refused).

Schema: migration 017 (017_blood_donation_live_unique.sql) ships in 0.1.8 and is locked with 001 to 016 in `released_sql_is_immutable`. It rebuilds blood_donations with every row copied and checked, and adds indexes for the attendance month and the transfusion list order. Later schema changes are listed below.

### v0.1.10 additions (Home)

New routes

| Method and path | Grant | Input | Result |
| --- | --- | --- | --- |
| GET /home/today | transfusions view | none | HomeToday {date, counts {booked, waiting, in_chair, not_here, overdue, done}, rows: QueueRow[], next_booking: {date, count} \| null}. Rows are the open bookings of active children due from 14 days ago to today, and every visit performed today. counts.booked counts the bookings due today. QueueRow carries transfusion_id, patient_id, name, reg_no, place, blood_group, due_on, arrived_at, started_at, performed_on, arrangement_status, assigned_donor_name, donor_arrived_at, updated_at, photo_id, phone, state (waiting, in_chair, not_here, overdue or done; arrived_at and started_at count only on the Karachi clinic day they were written, and an open booking from an earlier day not here today is overdue) and hb_recent (up to the last 6 pre-transfusion Hb values, oldest first). Sorted waiting by arrival, in the chair by start, not here by registration number, overdue latest booking first, then done. photo_id and phone are null without registration view; assigned_donor_name and donor_arrived_at are null without blood donor view. next_booking is the first later day with open bookings |
| GET /home/follow-up | alerts view | none | FollowUp {rows: AlertRow[], left_out}: left_out counts the records left out because a date on them cannot be read (a chelator issue, or a child whose last ferritin or registration date is unreadable); Home shows it to a Super Admin or an administration editor. the rows of GET /alerts (each queue only with its own module view), with last_hb on transfusion rows and days_cover on low stock rows (the same figure as Stock's days_left: usable units, soonest expiry first, at the issue rate read over the last 90 days or from the first issue when later, at least 7 days; 0 when nothing is left; null when nothing was issued). Adds kind medicine_due (medicines view): the newest issue to the child of each iron chelator drug (name holds deferasirox, exjade, jadenu, asunra, desirox, dasirox, defrijet, desifer or osveral for deferasirox; deferoxamine, desferrioxamine or desferal for deferoxamine; deferiprone, kelfer or ferriprox for deferiprone; a brand and its generic are one drug), left out when another chelator was first issued to the child on or after this drug's newest issue (a switch of drug; one the child already had before is combination therapy and does not hide it), listed from 7 days before issued_on + duration_days until 60 days after; source.id is the issue. Adds kind lab_interval (labs view, only while clinic setting ferritin_every_months is set): a child with no ferritin test ordered whose last ferritin result (a report of a test type whose name holds ferritin, or a report holding a reading whose metric name holds ferritin; registration when none) is older than the interval, due within 7 days; source.id is the child; last_result carries the last ferritin value. Buckets as in /alerts (overdue, today, next_7) |
| GET /home/month | any session | none | MonthSoFar {month, transfusions, transfusions_prev_to_date, weekly: [{week_start, count}] (8 weeks, Monday first, this week last), hb_mix {guide_low, under_7, from_7_to_8, from_8_to_guide, guide_and_over} (latest pre-transfusion Hb per active child; guide_low is where the top band starts: hb_target_low_g_dl, 9 when unset, never below 8, so from_8_to_guide is 0 when the guide is 8 or lower)} with transfusions view; active, registered with registration view; checkups with consultations view; lab_tests with labs view; donations_paisa, spent_paisa, spend_by_category [{category, amount_paisa}] with accounting view. Each part is null without its grant. Voided vouchers are left out |
| GET /home/setup | any session | none | SetupStep[] {step, done} in order: admin (an active Super Admin), branding (organization name and logo in the licence), backup (a verified backup ran), clinic (Hb guide and weekly off set), staff (more than one active account), medicines (a medicine with a low mark above 0), child (any child registered) |
| POST /transfusions/{id}/arrive | transfusions edit, If-Match | Stage {undo?: boolean, reason?: string} | Transfusion with arrived_at set (UTC timestamp). With undo=true and a reason the time is cleared. Times written on an earlier Karachi day do not count: the child can be marked arrived again, which clears them (audit note ends "(times from an earlier day cleared)"). Audited STATUS_CHANGE "Arrived" or "Arrived undone: reason" with the record before. 409 CONFLICT on a completed or cancelled booking, a booking due on a later day, a second arrival, an undo with nothing to undo, or an undo after the start. 400 INVALID_INPUT for undo without a reason or a reason over 500 characters |
| POST /transfusions/{id}/start | transfusions edit, If-Match | Stage | Transfusion with started_at set; needs arrived_at (409 CONFLICT otherwise). Undo as above, audited "Started in the chair" |
| POST /transfusions/{id}/donor-arrived | demand edit, transfusions view and blood donors view, If-Match | Stage | Transfusion with donor_arrived_at set; needs a committed or arranged donor and a booking due today or earlier (409 CONFLICT otherwise). Undo as above, audited "Donor arrived". A change of committed donor, or a return to pending, clears donor_arrived_at (audited "Donor arrival cleared: the donor changed") |
| GET /home/early | transfusions view | none | QueueRow[] in state early: open bookings of active children due tomorrow to 7 days ahead, by due date then registration number, with no arrival times; photo_id and phone null without registration view, assigned_donor_name null without blood donor view. The Who has arrived picker lists them under Booked for later this week; choosing one moves it to today and marks the child arrived (PATCH /transfusions/{id} {due_on: today, reason "Came early, booked for 30 Dec 2026"}, then POST /transfusions/{id}/arrive) |
| GET /pledges/due?days=14 | donations view | days 0 to 62 (default 14) | PledgeDue[] {donor_id, name, due_on, amount_paisa, owed_paisa, months}: monthly pledges whose first month not covered by payments ends on or before today plus days (a pledge month falls due on its last day), earliest first. amount_paisa is what is still owed for that month; owed_paisa is what is still owed for all of the months (months) falling due by the window's end (at least that first one). A donor whose pledge dates cannot be read (legacy data) is left out. 400 INVALID_INPUT outside the range |
| GET /patients/matches?full_name&father_name&father_cnic&phone | registration edit | each optional, up to 100 characters; other parameters 400 INVALID_INPUT | PatientMatch[] {id, reg_no, full_name, father_name, reason}: children (archived ones left out) with the same child and father's name (trimmed, single-spaced, case-insensitive; both needed), the same father's CNIC (digits) or the same phone or second phone (last ten digits, at least ten given). reason is name_and_father, cnic or phone, the strongest that holds; sorted by it, then registration number; at most 20. Phones and CNICs are not returned. Register child calls it before saving |

Changed fields

- Transfusion gains arrived_at, started_at and donor_arrived_at (nullable). donor_arrived_at is null without blood donor view. A booking whose due_on moves to a day after today, by PATCH /transfusions/{id} or POST /alerts/reschedule (Follow up, the Call sheet, Close the day), has all three cleared (audited "Arrival times cleared: the booking moved to a later day"); a move to today or an earlier day keeps them, so a child here today stays here. GET /home/today sends null for a time written on an earlier Karachi day.
- ClinicSettings gains hb_target_low_g_dl and hb_target_high_g_dl (the pre-transfusion target band, 1 to 25, low below high, drawn on the Hb chart and the Home sparkline) and ferritin_every_months (1 to 24). Each is optional on PUT.
- DemandRow gains by_day: [{date, bags, arranged}] for today and the next 6 days, filled only with window=7 (overdue bookings count on today); empty otherwise.
- PayrollRun gains total_paisa (sum of the run's net salaries) and staff_count.
- AlertRow gains last_hb, days_cover, last_result and arrangement_status, filled only by GET /home/follow-up.
- The Call sheet uses existing routes: rows from GET /alerts (overdue child rows and ferritin lab orders), each outcome a POST /alerts/contact whose notes read "Reached and rebooked for 28 Dec 2026", "No answer", "Wrong number" or "Will come on 28 Dec 2026". Reached and rebooked first sends POST /alerts/reschedule (reason "Rebooked on a call with the parent") and then the contact at the revision it returned (for a checkup, on the new visit found by GET /consultations?patient_id&status=scheduled&from&to with previous_id the old visit); on the booking's own due day it sends the contact alone. A due-date change of a booking with a committed donor keeps the donor and is audited "Donor stayed committed: the commitment was for 28 Dec 2026". Ctrl+K also reads GET /home/early to offer Move to today and mark arrived. Close the day on Home uses GET /home/today rows in state not_here, PATCH /transfusions/{id} {due_on, reason "Did not come on 27 Dec 2026"} to rebook and POST /transfusions/{id}/cancel for Not coming.

Schema: migration 018 (018_home.sql) ships in 0.1.10 and is locked with 001 to 017 in `released_sql_is_immutable`. It adds arrived_at, started_at and donor_arrived_at to transfusions with trigger transfusion_arrival (a start needs an arrival; a completed or cancelled booking keeps its times) and index ix_transfusions_open_due, and rebuilds clinic_settings with every row copied and checked to allow the three new keys. Further schema changes go in 019 and up.
