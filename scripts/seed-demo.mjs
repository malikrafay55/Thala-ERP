// Starts only a private instance of the debug harness. No paths or URLs from callers.
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { rm, lstat } from "node:fs/promises";
import assert from "node:assert/strict";
const args = process.argv.slice(2);
if (
  args.length !== 1 ||
  !["--demo", "--check", "--4gb", "--8gb"].includes(args[0])
)
  throw Error(
    "Use exactly --demo, --check, --4gb or --8gb. External targets are forbidden.",
  );
const show = args[0] === "--demo",
  cap = Number(args[0][2]) || 0,
  count = cap ? 1000 : 24;
const exe = fileURLToPath(
  new URL("../target/preview/Thalas-M8.exe", import.meta.url),
);
const id = randomUUID(),
  key = randomBytes(32).toString("hex");
const root = join(tmpdir(), "thalas-demo-" + id);
assert.equal(dirname(root), tmpdir());
assert.equal(
  await lstat(root).then(
    () => true,
    (e) => e.code !== "ENOENT",
  ),
  false,
);
let proc,
  lines,
  exited,
  base,
  setup,
  token,
  owned = false;
const day = (d) =>
  new Date(Date.now() + 18000000 + 86400000 * d).toISOString().slice(0, 10);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const admin = { username: "demo-owner", password: "demo-session-only" };
async function next(prefix) {
  const timer = setTimeout(() => proc.kill(), 45000);
  try {
    while (true) {
      const { done, value } = await lines.next();
      if (done) throw Error("Demo process ended before " + prefix);
      if (value.startsWith(prefix)) return value;
    }
  } finally {
    clearTimeout(timer);
  }
}
async function launch(resume = false) {
  const start = performance.now();
  proc = spawn(exe, ["--synthetic"], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "inherit"],
    env: {
      ...process.env,
      THALAS_DEMO_ID: id,
      THALAS_DEMO_KEY: key,
      THALAS_JOB_GB: String(cap),
      ...(resume ? { THALAS_RESUME: "1" } : {}),
    },
  });
  exited = once(proc, "exit");
  lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
  const [, host, secret] = (await next("QA ")).split(" ");
  assert.match(host, /^127\.0\.0\.1:\d+$/);
  assert.match(secret, /^[a-f0-9-]{36}$/);
  owned = true;
  base = "http://" + host + "/api/v1/";
  setup = secret;
  token = "";
  await next("READY");
  return performance.now() - start;
}
async function stop() {
  if (proc?.exitCode === null) proc.stdin.write("EXIT\n");
  if (exited) {
    const [code] = await exited;
    assert.equal(code, 0);
  }
}
async function api(path, data) {
  const r = await fetch(base + path, {
    method: data ? "POST" : "GET",
    redirect: "error",
    headers: {
      "content-type": "application/json",
      "x-setup": setup,
      "idempotency-key": randomUUID(),
      authorization: "Bearer " + token,
    },
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(30000),
  });
  const result = await r.json();
  if (!r.ok)
    throw Error(path.split("?")[0] + " " + r.status + " " + result.error?.code);
  return result.data;
}
const groups = ["A+", "B+", "O+", "AB+", "A-", "B-", "O-", "AB-"];
const names = ["Ayla", "Hadi", "Zara", "Rayan", "Amna", "Isa", "Noor", "Farid"];
function intake(i, village_id, family) {
  return {
    patient: {
      full_name: "Demo " + names[i % 8] + " " + String(i + 1).padStart(4, "0"),
      dob: day(-2500 - i * 2),
      gender: i % 2 ? "male" : "female",
      blood_group: groups[i % 8],
      address: "Sample block " + (1 + (i % 6)),
      village_id,
      phone: "00000000000",
      lifecycle_status: "active",
      status_date: day(-180),
      diagnosis: "Synthetic record",
    },
    family: family
      ? { id: family }
      : {
          father_name: "Demo household " + i,
          father_alive: true,
          members: 5,
          earners: 1,
          affected_children: 2,
          housing: "rented",
          tier: i % 4 ? "partial" : "zakat_eligible",
          income_paisa: 2000000 + i * 500,
        },
    support: {
      effective_on: day(-180),
      reason: "Demo intake",
      free_medicines: true,
      free_lab_tests: i % 3 !== 0,
      blood_transfusion_support: i % 5 !== 0,
      financial_assistance: i % 2 === 0,
    },
    media_ids: [],
  };
}
async function seed() {
  assert.equal(await api("setup"), true);
  await api("setup", { ...admin, role: "super_admin" });
  token = (await api("auth/login", admin)).token;
  await api("users", {
    username: "demo-manager",
    password: admin.password,
    role: "manager",
  });
  const villages = [];
  for (const name of ["North", "South"]) {
    const d = await api("districts", { name: "Demo " + name });
    const t = await api("tehsils", {
      district_id: d.id,
      name: name + " centre",
    });
    for (const area of ["Garden", "Riverside"])
      villages.push(
        (await api("villages", { tehsil_id: t.id, name: name + " " + area }))
          .id,
      );
  }
  const test_type_id = (await api("lab-test-types"))[0].id;
  let first;
  for (let i = 0; i < count; i++) {
    const p = await api(
      "patients",
      intake(i, villages[(i >> 1) % 4], i % 2 ? first.family_id : null),
    );
    if (!(i % 2)) first = p;
    const patient_id = p.id,
      facility = "Sample external centre";
    for (let j = 0; j < 4; j++) {
      const date = day(-120 + 26 * j + (i % 10));
      await api("transfusions", {
        patient_id,
        performed_on: date,
        facility,
        transfused_group: groups[i % 8],
        pre_hb: 8 + j / 10,
        quantity: 1,
        unit: "units",
        reaction: "none",
      });
      await api("consultations", {
        patient_id,
        scheduled_on: date,
        completed_on: date,
        status: "completed",
        doctor: "Demo clinician",
        facility,
        purpose: "External review",
        height_cm: 120 + j,
        weight_kg: 25 + j,
      });
    }
    await api("transfusions", { patient_id, due_on: day((i % 34) - 3) });
    await api("lab-orders", {
      patient_id,
      test_type_id,
      due_on: day((i % 12) - 4),
    });
    if ((i + 1) % 200 === 0) console.log("Seeded", i + 1, "children");
  }
  for (let i = 0; i < 8; i++) {
    const d = await api("blood-donors", {
      name: "Demo volunteer " + i,
      phone: "00000000000",
      village_id: villages[i % 4],
      dob: "1990-01-01",
      blood_group: groups[i],
      gender: "demo",
      status: "eligible",
    });
    await api("blood-donations", {
      donor_id: d.id,
      donated_on: day(-89 - (i % 3)),
    });
  }
  for (const days of [-1, 60, 61]) {
    const m = await api("medicines", {
      name: "Demo stock " + days,
      strength: "Sample",
      unit: "piece",
      low_threshold: 3,
    });
    await api("stock-batches", {
      medicine_id: m.id,
      batch_no: "LOT-" + days,
      received_on: day(-30),
      expires_on: day(days),
      received: days === 61 ? 100 : 2,
      source: days === 60 ? "in_kind" : "purchased",
    });
  }
  const account_id = (await api("payment-accounts"))[0].id;
  const donor = await api("financial-donors", {
    name: "Synthetic giving circle",
    kind: "monthly",
    pledge_start: day(-100),
    pledge_paisa: 100000,
  });
  await api("donations", {
    donor_id: donor.id,
    account_id,
    method: "cash",
    amount_paisa: 150000,
    fund: "general",
    received_on: day(-5),
  });
  const staff = await api("staff", {
    name: "Demo coordinator",
    cnic: "0000000000000",
    address: "Sample office",
    phone: "00000000000",
    designation: "Coordinator",
    joined_on: day(-120),
    status: "active",
    base_paisa: 4000000,
  });
  await api("payroll-runs", { month: day(0).slice(0, 7), account_id });
  assert.ok(staff.staff_code);
  console.log(
    "PASS isolated households,",
    count,
    "children,",
    count * 10,
    "events, near-boundary donors and batches, finance and payroll",
  );
  return villages[0];
}
async function timed(fn) {
  const t = performance.now();
  const result = await fn();
  return [Math.ceil(performance.now() - t), result];
}
async function benchmark(village) {
  await stop();
  const launchMs = Math.ceil(await launch(true));
  token = (await api("auth/login", admin)).token;
  const [searchMs, hits] = await timed(() =>
    api("patients?q=Demo%20Ayla%200001"),
  );
  assert.equal(hits.length, 1);
  const [dashboardMs, data] = await timed(() => api("dashboard"));
  assert.equal(data.active, count);
  const j = await api("backups", { target: "local" });
  const before = await api("backups/" + j.id);
  const [intakeMs] = await timed(() =>
    api("patients", intake(count, village, null)),
  );
  let done;
  for (let i = 0; i < 300; i++) {
    done = await api("backups/" + j.id);
    if (done.status === "verified") break;
    await pause(100);
  }
  assert.equal(done.status, "verified");
  assert(["queued", "running"].includes(before.status));
  proc.stdin.write("PEAK\n");
  const peakBytes = Number((await next("PEAK ")).split(" ")[1]);
  console.log(
    JSON.stringify({
      jobGiB: cap,
      children: count,
      events: count * 10,
      launchMs,
      searchMs,
      dashboardMs,
      intakeMs,
      backupAtIntake: before.status,
      peakBytes,
    }),
  );
  assert(
    peakBytes > 0 &&
      peakBytes <= 1e9 &&
      launchMs <= 10000 &&
      searchMs <= 500 &&
      dashboardMs <= 2000 &&
      intakeMs <= 2000,
    "Target missed",
  );
  console.log("PASS native capped-job thresholds");
}
try {
  await launch();
  const village = await seed();
  if (show) {
    proc.stdin.write("SHOW\n");
    console.log(
      "Disposable demo. Sign in as demo-owner or demo-manager using the sample password documented in M8. Close the window to end.",
    );
    await exited;
  } else if (cap) await benchmark(village);
  else {
    assert.equal((await api("dashboard")).active, count);
    assert.equal((await api("blood-donors?eligible_today=true")).length, 5);
    console.log("PASS demo checks");
  }
} finally {
  await stop();
  if (owned && !(await lstat(root)).isSymbolicLink())
    await rm(root, { recursive: true, maxRetries: 10, retryDelay: 400 });
}
