// Runs only in the hidden disposable Review startup check.
(async () => {
  async function until(find) {
    for (;;) {
      const result = find();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 80));
    }
  }
  const button = name => until(() => Array.from(document.querySelectorAll("button:enabled"))
    .find(b => (b.getAttribute("aria-label") || b.textContent.trim()) === name));
  const click = async name => (await button(name)).click();
  await button("Create account");
  if (!window.__CLINIC__?.review) return;
  document.querySelector('[name="username"]').value = "review-test";
  document.querySelector('[name="password"]').value = crypto.randomUUID();
  await click("Create account");
  await click("Add Districts");
  (await until(() => document.querySelector('[name="value"]'))).value = "Sample district";
  await click("Save");
  await until(() => document.body.innerText.includes("Sample district"));
  await click("Patient Care");
  await button("Register child");
  await click("Blood Bank & Alerts");
  await click("Blood donors");
  await button("Add blood donor");
  await click("NGO Finance & HR");
  await button("Add account");
  await click("Cash book");
  await button("Add expense");
  await click("Donations");
  await button("Add donor");
  await click("Staff");
  await button("Add staff");
  document.title = "setup-ready";
})();
