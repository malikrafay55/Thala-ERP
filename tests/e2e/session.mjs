// Session privacy checks: browser storage after each step, launch-bound draft
// recovery, the 15-minute idle lock (also across a reload), sign-out, a second
// user, password change, a revoked account, update refusal with unsaved work,
// and the packaged content security policy on the built app.
import { ORIGIN, PORT } from "./origin.mjs";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { signedGrant } from "./controls.mjs";
import { answerConfirm, navTo, sidebar, userMenu } from "./nav.mjs";
import { addUser } from "./m6.mjs";

const PASSWORD = "example-only-222";
const CHILD = "Private Session Child";
const DIAGNOSIS = "Synthetic confidential diagnosis";
const CNIC = "12345-1234567-1";

async function storage(page) {
  return page.evaluate(async () => {
    const dump = (s) =>
      Object.fromEntries(Object.keys(s).map((k) => [k, s.getItem(k)]));
    const dbs = indexedDB.databases ? await indexedDB.databases() : [];
    const names = "caches" in window ? await caches.keys() : [];
    return {
      local: dump(localStorage),
      session: dump(sessionStorage),
      dbs: dbs.map((d) => d.name),
      caches: names,
      cookie: document.cookie,
    };
  });
}

// Persistent browser storage may hold only ciphertext under thalas: keys and
// the update preference. No plaintext record, password or token anywhere.
function clean(state, secrets, label) {
  const text = JSON.stringify(state);
  for (const s of secrets)
    assert(!text.includes(s), label + ": storage holds " + s.slice(0, 6));
  assert.deepEqual(state.dbs, [], label + ": IndexedDB");
  assert.deepEqual(state.caches, [], label + ": Cache Storage");
  assert.equal(state.cookie, "", label + ": cookies");
  // The theme choice (light, dark or same as Windows) is not sensitive.
  for (const [k, v] of Object.entries(state.local))
    if (k === "thalas-theme") assert.match(v, /^(light|dark)$/, label);
    else assert.equal(k, "thalas.updates.check-at-startup", label + ": " + k);
  for (const [k, v] of Object.entries(state.session)) {
    assert(k.startsWith("thalas:"), label + ": " + k);
    assert.match(v, /^[A-Za-z0-9+/]+=*$/, label + ": not ciphertext");
  }
}

export async function exerciseSession({
  page,
  browser,
  host,
  setup,
  server,
  click,
  fill,
  button,
  credentials,
}) {
  const api = "http://" + host + "/api/v1";
  const tokens = new Set();
  let current = "";
  page.on("request", (r) => {
    const a = r.headers().authorization;
    if (a?.startsWith("Bearer ") && a.length > 40) {
      current = a.slice(7);
      tokens.add(current);
    }
  });
  const nav = (name) => navTo(page, name);
  const secrets = () => [CHILD, DIAGNOSIS, CNIC, PASSWORD, ...tokens];
  const status = (token, path = "/auth/me") =>
    page.evaluate(
      async ([url, t]) =>
        (await fetch(url, { headers: { Authorization: "Bearer " + t } }))
          .status,
      [api + path, token],
    );
  // Stand-in for the desktop update bridge: an update is available and the
  // install command reports a failed safety backup.
  await page.addInitScript(() => {
    window.isTauri = true;
    window.__invokes = [];
    window.__TAURI_INTERNALS__ = {
      invoke: async (cmd) => {
        window.__invokes.push(cmd);
        if (cmd === "check_for_update")
          return {
            status: "available",
            current: "0.1.5",
            version: "0.1.6",
            notes: "Synthetic release notes",
            published: null,
          };
        if (cmd === "install_update") throw "UPDATE_BACKUP_FAILED";
        throw "UPDATE_CHECK_FAILED";
      },
    };
  });
  await page.clock.install();
  await page.reload();
  await page
    .getByRole("heading", {
      name: /^(Patients|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]{2} \d{4})$/,
    })
    .waitFor();

  await click("Users and permissions");
  await addUser(page, "session-clerk");

  // Registration runs in three steps; a step's fields are only visible on it.
  const step = (n) =>
    page
      .getByRole("navigation", { name: "Registration steps" })
      .getByRole("button", { name: new RegExp("^" + n + "\\. ") })
      .click();

  // Draft with sensitive synthetic values.
  await nav("Register child");
  await fill("full_name", CHILD);
  await step(2);
  await fill("father_cnic", CNIC);
  await step(3);
  await page.locator("[name=diagnosis_preset]").selectOption("Other");
  await fill("diagnosis_other", DIAGNOSIS);
  await page.waitForFunction(
    (child) =>
      Object.keys(sessionStorage).some((k) => k.includes(":registration:")) &&
      !JSON.stringify(sessionStorage).includes(child),
    CHILD,
  );
  clean(await storage(page), secrets(), "draft");

  // A reload in the same launch restores the draft.
  page.once("dialog", (d) => d.accept());
  await page.reload();
  await nav("Register child");
  await page.getByText(/Unsaved registration draft restored/).waitFor();
  assert.equal(await page.locator("[name=full_name]").inputValue(), CHILD);
  clean(await storage(page), secrets(), "reload");
  console.log(
    "PASS storage holds only ciphertext and the update preference; draft restored after reload in the same launch",
  );

  // Idle lock at 15 minutes hides the screen and survives a reload.
  const unlock = page.getByRole("dialog", { name: "Screen locked" });
  await page.clock.fastForward("14:00");
  await page.waitForTimeout(200);
  assert.equal(await unlock.count(), 0, "not locked before 15 minutes");
  // Backup status and alerts are not asked for while locked.
  const polls = [];
  const watch = (r) => {
    if (/\/(backup\/status|alerts\/summary)/.test(r.url())) polls.push(r.url());
  };
  await page.clock.fastForward("01:30");
  await unlock.waitFor();
  page.on("request", watch);
  // Locked on the server too: the same token answers 401 until the password is entered.
  const lockedToken = current;
  await expectStatus(status, lockedToken, 401, "locked session still answers");
  await page.clock.fastForward("02:00");
  await page.waitForTimeout(300);
  page.off("request", watch);
  assert.deepEqual(polls, [], "polling while locked");
  for (const hidden of [
    sidebar(page),
    page.locator("[name=full_name]"),
    page.locator("main"),
  ])
    assert.equal(
      await hidden.first().isVisible(),
      false,
      hidden + " visible while locked",
    );
  clean(await storage(page), secrets(), "locked");
  page.once("dialog", (d) => d.accept());
  await page.reload();
  await unlock.waitFor();
  await page.waitForTimeout(500);
  assert.equal(await sidebar(page).count(), 0, "reload unlocked");
  assert.equal(await unlock.isVisible(), true);
  await unlock.locator("input[name=password]").fill("wrong-password-1");
  await unlock.getByRole("button", { name: "Continue" }).click();
  await unlock.getByText(/Could not unlock/).waitFor();
  const kept = current;
  await unlock.locator("input[name=password]").fill(PASSWORD);
  await unlock.getByRole("button", { name: "Continue" }).click();
  await unlock.waitFor({ state: "hidden" });
  await sidebar(page).waitFor();
  await page
    .getByRole("heading", {
      name: /^(Patients|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]{2} \d{4})$/,
    })
    .waitFor();
  // Unlocking carries on with the same session, which works again.
  assert.equal(current, kept);
  assert.equal(kept, lockedToken);
  await expectStatus(status, kept, 200, "unlocked session refused");
  console.log(
    "PASS idle lock at 15 minutes locks the session on the server, pauses polling, survives reload and unlocks the same session",
  );

  // Update refusal: the restored draft counts as unsaved work.
  await nav("Register child");
  await page.getByText(/Unsaved registration draft restored/).waitFor();
  await page.clock.fastForward("00:06");
  await click("Review update");
  await click("Install and restart");
  await page.getByText(/A form on screen has unsaved changes/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.__invokes), [
    "check_for_update",
  ]);
  await click("Later");
  // Typed work counts too.
  await step(1);
  await fill("secondary_phone", "03000000000");
  await click("Review update");
  await click("Install and restart");
  await page.getByText(/A form on screen has unsaved changes/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.__invokes), [
    "check_for_update",
  ]);
  await click("Later");
  await click("Cancel");
  await answerConfirm(page, "Discard", "Discard this unsaved registration?");
  await page.getByRole("heading", { name: "Patients" }).waitFor();
  await click("Review update");
  await click("Install and restart");
  await page.getByText(/safety backup could not be completed/).waitFor();
  assert.deepEqual(await page.evaluate(() => window.__invokes), [
    "check_for_update",
    "install_update",
  ]);
  await click("Later");
  await nav("Patients");
  await page.getByRole("heading", { name: "Patients" }).waitFor();
  console.log(
    "PASS update refused with a restored or typed draft, failed safety backup leaves the app working",
  );

  // Sign-out removes the session and drafts; the next user sees none of it.
  await nav("Register child");
  await fill("full_name", CHILD);
  await page.waitForFunction(() =>
    Object.keys(sessionStorage).some((k) => k.includes(":registration:")),
  );
  const adminToken = current;
  await click("Sign out");
  await answerConfirm(page, "Leave", "Leave registration?");
  await button("Sign in").waitFor();
  let state = await storage(page);
  assert.deepEqual(Object.keys(state.session), [], "storage after sign-out");
  clean(state, secrets(), "signed out");
  await expectStatus(status, adminToken, 401, "token after sign-out");
  await credentials("session-clerk");
  await click("Sign in");
  await page
    .getByRole("heading", {
      name: /^(Patients|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]{2} \d{4})$/,
    })
    .waitFor();
  await nav("Register child");
  await page.locator("[name=full_name]").waitFor();
  assert.equal(await page.locator("[name=full_name]").inputValue(), "");
  assert.equal(
    await page.getByText(/Unsaved registration draft restored/).count(),
    0,
  );
  assert.equal(await page.getByText(CHILD).count(), 0);

  // Password change signs this user out everywhere.
  const clerkToken = current;
  await userMenu(page, "Change password");
  const change = page.getByRole("dialog", { name: "Change password" });
  await change.locator("[name=old]").fill(PASSWORD);
  await change.locator("[name=new]").fill("example-only-333");
  await change.locator("[name=again]").fill("example-only-333");
  await change.getByRole("button", { name: "Save and sign out" }).click();
  await button("Sign in").waitFor();
  state = await storage(page);
  assert.deepEqual(Object.keys(state.session), []);
  await expectStatus(status, clerkToken, 401, "token after password change");
  await fill("username", "session-clerk");
  await fill("password", "example-only-333");
  await click("Sign in");
  await page
    .getByRole("heading", {
      name: /^(Patients|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]{2} \d{4})$/,
    })
    .waitFor();
  // Open Patients first so Register child is one click once the account is revoked.
  await nav("Patient list");
  await page.getByRole("heading", { name: "Patients" }).waitFor();

  // An administrator deactivates the account while it is open.
  const admin = await page.evaluate(async (url) => {
    const r = await fetch(url + "/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body: JSON.stringify({
        username: "demo-admin",
        password: "example-only-222",
      }),
    });
    return (await r.json()).data.token;
  }, api);
  tokens.add(admin);
  const code = await page.evaluate(
    async ([url, t]) => {
      const auth = { Authorization: "Bearer " + t };
      const users = (
        await (await fetch(url + "/users", { headers: auth })).json()
      ).data;
      const u = users.find((x) => x.username === "session-clerk");
      const r = await fetch(url + "/users/" + u.id, {
        method: "PATCH",
        headers: {
          ...auth,
          "Content-Type": "application/json",
          "If-Match": u.updated_at,
        },
        body: JSON.stringify({ active: false }),
      });
      return r.status;
    },
    [api, admin],
  );
  assert.equal(code, 200);
  await nav("Register child");
  await unlock.waitFor();
  assert.equal(await sidebar(page).isVisible(), false);
  await unlock.getByRole("button", { name: "Sign out" }).click();
  await button("Sign in").waitFor();
  state = await storage(page);
  assert.deepEqual(Object.keys(state.session), []);
  clean(state, secrets(), "revoked");
  console.log(
    "PASS sign-out, second user, password change and revoked account leave no session, draft or token behind",
  );

  // A new launch injects a new key: the previous launch's session and
  // draft cannot be read and are removed.
  await credentials("demo-admin");
  await click("Sign in");
  await page
    .getByRole("heading", {
      name: /^(Patients|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]{2} \d{4})$/,
    })
    .waitFor();
  await nav("Register child");
  await fill("full_name", CHILD);
  await page.waitForFunction(() =>
    Object.keys(sessionStorage).some((k) => k.includes(":registration:")),
  );
  await page.addInitScript(() => {
    window.__CLINIC__.sessionKey = "ab".repeat(32);
  });
  page.once("dialog", (d) => d.accept());
  await page.reload();
  await button("Sign in").waitFor();
  state = await storage(page);
  assert.deepEqual(Object.keys(state.session), [], "previous launch data");
  clean(state, secrets(), "new launch");
  console.log(
    "PASS a new launch key discards the previous launch's session and draft",
  );

  await packagedCsp({ browser, server, host, setup });
}

async function expectStatus(status, token, code, label) {
  for (let i = 0; i < 20; i++) {
    if ((await status(token)) === code) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail(label);
}

const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json",
  ".woff2": "font/woff2",
};

// Serves the built app with the exact policy from tauri.conf.json and checks
// that signing in, the organization logo and several screens raise no
// violation while injected script and remote requests are blocked.
async function packagedCsp({ browser, server, host, setup }) {
  const csp = JSON.parse(await readFile("src-tauri/tauri.conf.json", "utf8"))
    .app.security.csp;
  const dist = join(process.cwd(), "dist");
  await readFile(join(dist, "index.html")).catch(() => {
    throw Error("Run npm run build before TEST_SESSION");
  });
  await server.close().catch(() => {});
  const site = createServer(async (req, res) => {
    const path = new URL(req.url, "http://localhost").pathname;
    const file = normalize(join(dist, path === "/" ? "index.html" : path));
    if (!file.startsWith(dist)) return res.writeHead(403).end();
    try {
      const body = await readFile(file);
      res.writeHead(200, {
        "Content-Type": types[extname(file)] ?? "application/octet-stream",
        "Content-Security-Policy": csp,
      });
      res.end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((r) => site.listen(PORT, "localhost", r));
  // Windows set to dark: the packaged build follows it before first paint.
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    colorScheme: "dark",
  });
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on("pageerror", (e) => console.error(e));
    await page.addInitScript(
      (config) => {
        window.__CLINIC__ = config;
        window.__csp = [];
        document.addEventListener("securitypolicyviolation", (e) =>
          window.__csp.push(e.effectiveDirective + " " + e.blockedURI),
        );
      },
      {
        url: "http://" + host + "/api/v1",
        setup,
        sessionKey:
          crypto.randomUUID().replaceAll("-", "") +
          crypto.randomUUID().replaceAll("-", ""),
      },
    );
    let token = "";
    page.on("request", (r) => {
      const a = r.headers().authorization;
      if (a?.startsWith("Bearer ") && a.length > 40) token = a.slice(7);
    });
    await page.goto(ORIGIN);
    await page.locator('[name="username"]').fill("demo-admin");
    await page.locator('[name="password"]').fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page
      .getByRole("heading", {
        name: /^(Patients|(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2} [A-Z][a-z]{2} \d{4})$/,
      })
      .waitFor();
    assert.equal(
      await page.evaluate(() =>
        document.documentElement.classList.contains("dark"),
      ),
      true,
      "follows the Windows dark setting",
    );
    const imported = await page.evaluate(
      async ([url, t, bytes]) => {
        const form = new FormData();
        form.append("license", new Blob([new Uint8Array(bytes)]), "test.lic");
        return (
          await fetch(url + "/license/import", {
            method: "POST",
            headers: {
              Authorization: "Bearer " + t,
              "Idempotency-Key": crypto.randomUUID(),
            },
            body: form,
          })
        ).status;
      },
      ["http://" + host + "/api/v1", token, [...signedGrant(60)]],
    );
    assert.equal(imported, 200);
    await page.reload();
    const logo = page.locator('img[alt="Organization logo"]').first();
    await logo.waitFor();
    assert.equal(
      await logo.evaluate(
        (img) => img.src.startsWith("blob:") && img.naturalWidth > 0,
      ),
      true,
    );
    for (const screen of ["Reports", "Register child", "Backups and licence"]) {
      await navTo(page, screen);
      await page.waitForLoadState("networkidle");
    }
    assert.deepEqual(await page.evaluate(() => window.__csp), []);
    const blocked = await page.evaluate(async () => {
      const s = document.createElement("script");
      s.textContent = "window.__inline = true";
      document.head.append(s);
      let remote = "allowed";
      try {
        await fetch("https://example.invalid/collect");
      } catch {
        remote = "blocked";
      }
      await new Promise((r) => setTimeout(r, 100));
      return { inline: window.__inline === true, remote, seen: window.__csp };
    });
    assert.equal(blocked.inline, false);
    assert.equal(blocked.remote, "blocked");
    assert(blocked.seen.some((v) => v.startsWith("script-src")));
    assert(blocked.seen.some((v) => v.startsWith("connect-src")));
    console.log(
      "PASS packaged CSP: sign-in, logo, theme script, dashboard, registration and backups load with no violation; inline script and remote requests blocked",
    );
  } finally {
    await context.close();
    await new Promise((r) => site.close(r));
  }
}
