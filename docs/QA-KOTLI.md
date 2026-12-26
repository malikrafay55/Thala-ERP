# Manual QA: AJK upgrade with the Kotli dataset

Use Thalas Review on a test computer, signed in as a Super Admin, plus one Manager account for the permission checks. Enter real-looking Kotli villages and staff names only on the test machine; never commit data, screenshots with patient details or backups to Git. Tick each box and note the screen, the step and what happened for anything that fails.

Before starting, back up the existing Review database (Administration > Backups & License > Back up to local). Migrations 003 and 004 run on first start and keep every existing row.

## 1. Upgrade and seed data

- [ ] The app starts on an existing 0.1.2 Review database with no error, and all earlier children, donors, vouchers and staff are still there.
- [ ] AJK Area Map lists 10 AJK districts plus Outside AJK. Kotli is first and Outside AJK is last.
- [ ] Kotli has the tehsils Kotli, Sehnsa, Charhoi, Khuiratta, Fatehpur Thakiala (Nakyal) and Duliah Jattan, in that order.
- [ ] Spot-check two more districts against the brief (for example Bagh: Bagh, Dhirkot, Hari Ghel, Rera, Birpani; Neelum: Athmuqam, Sharda).
- [ ] Outside AJK has Rawalpindi / Islamabad, Other Pakistan City and Overseas / Diaspora.
- [ ] A district or tehsil you had already typed by hand (same name, any case) is not duplicated.
- [ ] Two villages that differed only by case or spaces before the upgrade now show one of them with the qualifier "Possible duplicate 1". Merge them (section 4).
- [ ] Restart the app twice. Nothing is duplicated and the order stays the same.

## 2. Navigation

- [ ] The sidebar shows seven destinations: Home; Patients (Patient list, Register child, Today's list, Alerts and reminders); Blood bank (Blood demand, Blood donors, Area map); Stock; Money and staff (Cash book, Attendance, Salaries, Donors, Staff, Payment setup); Reports; Settings (Users and permissions, Backups and licence, Audit log, Deleted records, Data import and export). The open destination lists its screens under it. The collapse button turns the sidebar into an icon rail.
- [ ] After sign-in the app opens on Patients.
- [ ] Each link opens its screen in one click. No top tab strip remains except inside a patient profile and the Alerts queues.
- [ ] Clicking a sidebar item with the mouse leaves no heavy focus ring; pressing Tab shows a clear ring.
- [ ] The header shows where you are (for example Patients / Patient list / child name) and detail screens have a Back to patients button.
- [ ] The search button (Ctrl+K), the alerts bell and the backup status stay visible on every screen. Ctrl+K finds a child by name, father, reg no, village or phone and also opens screens by name.
- [ ] The account menu at the foot of the sidebar switches the theme between Light, Dark and Same as Windows; the choice is kept after a restart.
- [ ] Sign in as a Manager with no Administration access: Users and permissions, Audit log and Deleted records are not listed under Settings. Remove a module grant and confirm its link disappears.
- [ ] In read-only emergency mode, Users & Permissions is still listed for the Super Admin.

## 3. Locations inside forms

- [ ] Register Child: District defaults to Kotli. Tehsil shows "Select a District first" until a district is chosen; Village shows "Select a Tehsil first" until a tehsil is chosen.
- [ ] Type a new village name in Village: an Add "name" option appears. Choose it; the village is created and selected without leaving the form, and fields already typed are kept.
- [ ] Type the exact name of a village that already exists in that tehsil: the form offers Select existing village (with its qualifier and record count) or Add distinct village with a Union Council / Post Office qualifier. Try both.
- [ ] A village with a qualifier displays as "Village (UC)" in the dropdown, the Patients list and search, and as "Village, Tehsil, District" where the full place is shown.
- [ ] Add a village in one form, then open Add blood donor: the new village is already in the list without restarting.
- [ ] Repeat the location checks in Patient Profile edit, Add/Edit Blood Donor (Kotli default) and Add/Edit Financial Donor (optional AJK location section).

## 4. AJK Area Map

- [ ] The map draws with no internet connection (unplug or disable network first).
- [ ] Children, Blood Donors, NGO Donors and Blood Demand each reshade the districts, and the legend updates.
- [ ] Hovering or focusing a district shows Children, Blood Donors, Eligible Today, NGO Donors and Donations PKR.
- [ ] Kotli counts match what you entered: active children, blood donors, eligible today, NGO donors and donations total.
- [ ] Clicking Kotli shows its tehsils with counts; clicking a tehsil shows the village directory with counts per village, ranked, searchable, with qualifier badges.
- [ ] From the village directory: Add village, Rename a village, and (Super Admin) Merge duplicate village. After merging, every child, blood donor and NGO donor from the source village now shows the target village, the source disappears, and the Audit Log shows the merge.
- [ ] Merging across two different tehsils is refused. A Manager does not see the Merge action.
- [ ] Mirpur tehsil Islamgarh and Bagh tehsils Rera and Birpani appear in the tehsil list and cards but have no outline on the map (the official boundary data has none); confirm they still open.
- [ ] The Outside AJK & Overseas Diaspora panel shows diaspora donors and children by country, including donors with no AJK location.
- [ ] The map credits its boundary source (OCHA / HDX, CC BY-IGO).
- [ ] Blood Demand counts children whose next transfusion is due within 30 days, overdue ones included.
- [ ] Donations PKR is whole rupees and excludes in-kind and voided donations.

## 5. Safe delete and restore

- [ ] Delete a test child from the Patients row action and another from the Patient Profile header. The dialog requires a reason; Delete stays disabled while the reason is empty.
- [ ] The deleted child disappears at once from Patients, global search, Alerts, Blood Demand, Dashboard KPIs, reports and the map counts.
- [ ] A donor assigned to the deleted child's open transfusion is back in the ready pool on Blood Demand.
- [ ] Delete a blood donor: it disappears from Blood Donors, Blood Demand eligible counts and the map.
- [ ] Delete a financial donor who has donations: the dialog warns about existing donations. After deleting, the donor leaves Financial Donors and the map, while Cash Book vouchers and balances are unchanged and show "Archived Donor".
- [ ] Administration > Deleted Records lists all three with date, deleted by and reason. Restore each; it returns to every list and count.
- [ ] Audit Log shows SOFT_DELETE and RESTORE entries with the reasons.
- [ ] A Manager with edit (not full void) has no Delete action, and Restore is shown only to the Super Admin.
- [ ] In read-only emergency mode, Delete and Restore are unavailable.

## 6. Dropdowns and wording

- [ ] Blood donor: Gender is Male / Female / Other; status reads Eligible, Temporarily Deferred, Permanently Deferred; an optional Last Donation Date sets the next eligible date 90 days later.
- [ ] Register Child / Patient Profile: dropdowns for Gender, Blood Group (8 groups), Lifecycle Status, Father Status, Housing (Owned, Rented, Shared / Family), Financial Tier, Splenectomy (No, Yes, Unknown), Hep B / Hep C / HIV (Unknown, Negative, Positive) and Diagnosis presets with Other.
- [ ] Clinical and finance forms use dropdowns for Transfusion Reaction, Lab Category, Checkup Status, Assistance Type, Payment Method, Donor Type (One-Time, Monthly Regular, Institutional), Fund Type (Zakat, Sadaqah, General) and Staff Status (Active, On Leave, Resigned).
- [ ] Country defaults to Pakistan and suggests United Kingdom, UAE, Saudi Arabia and Other.
- [ ] Staff marked On Leave still appear in Attendance and are included in Payroll.

## 7. Screen layout fixes

- [ ] Attendance: the month grid scrolls sideways, the Staff column stays fixed, every day column is readable and the Month picker is narrow.
- [ ] Register Child: sections use a 3 or 4 column grid with no truncated labels; support checkboxes sit in one shaded strip; Use webcam is beside Child Photo with a preview; labels read Date of Birth, B-Form / CRC, Father CNIC, Monthly Income (PKR), HIV.
- [ ] Patients: each row shows Reg #, name, blood group badge, village and tehsil, lifecycle badge, support pills, next transfusion date, and View / Delete.
- [ ] Blood Demand: opens on the first blood group that has demand, highlights the selected row, and the Transfusion-supported only checkbox sits inline with its label.
- [ ] Blood Donors: a search with no match shows an empty-state card.
- [ ] Dashboard: two KPI rows (Clinical & Support, Financial Balances), capitalised titles, narrow Month picker.
- [ ] Alerts & Reminders: tabs read Transfusions, Consultations, Lab Tests, Medicine Stock; buckets Overdue, Due Today, Next 7 Days with red, amber and teal accents.
- [ ] Financial Donors: Monthly Pledge, Start and End appear only for Monthly Regular; labels are capitalised; the AJK location section is optional.
- [ ] Payment Setup: Zakat allowed and Zakat blocked show as green and red pills; Allow Zakat is disabled when Classification is administrative.
- [ ] Staff Directory: Search staff and Add staff are on one row.
- [ ] Emergency mode: the banner is amber/red with an Activate license button; Copy Request Code copies the activation request.
- [ ] Window titles read "Thalas - NGO Operations" and "Thalas Review - Synthetic data only".

## 8. Print and backup

- [ ] Print a registration slip and a donor receipt for a Kotli record; the village shows with its qualifier.
- [ ] Take a local backup after the session and confirm the backup indicator turns green.
