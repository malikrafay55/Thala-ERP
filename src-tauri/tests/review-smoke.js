// Runs only in the hidden disposable Review startup check.
(async () => {
  async function until(find) {
    for (;;) {
      const result = find();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 80));
    }
  }
  const enabled = () => Array.from(document.querySelectorAll("button:enabled"));
  const button = name => until(() => enabled()
    .find(b => (b.getAttribute("aria-label") || b.textContent.trim()) === name));
  const click = async name => (await button(name)).click();
  // Area map rows are buttons whose label sits in .bar-label next to the count.
  const area = async name => (await until(() => enabled()
    .find(b => b.querySelector(".bar-label")?.firstChild?.textContent.trim() === name))).click();
  // Controlled React inputs need the native setter plus an input event.
  const type = (input, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  await button("Create account");
  if (!window.__CLINIC__?.review) return;
  type(document.querySelector('[name="username"]'), "review-test");
  type(document.querySelector('[name="password"]'), crypto.randomUUID());
  await click("Create account");
  await button("Register Child");
  await click("AJK Area Map");
  await area("Kotli");
  await area("Kotli");
  await click("Add village");
  type(await until(() => document.querySelector("dialog input")), "Sample village");
  (await until(() => Array.from(document.querySelectorAll("dialog button:enabled"))
    .find(b => b.textContent.trim() === "Add village"))).click();
  await until(() => Array.from(document.querySelectorAll(".villages strong"))
    .some(s => s.textContent === "Sample village"));
  await click("Blood Donors");
  await button("Add blood donor");
  await click("Payment Setup");
  await button("Add account");
  await click("Cash Book");
  await button("Add expense");
  await click("Financial Donors");
  await button("Add donor");
  await click("Staff Directory");
  await button("Add staff");
  if (window.__CSV_SMOKE__) {
    const desk=document.querySelector(".csv-desk");
    desk.querySelector("summary").click();
    const select=await until(()=>desk.querySelector("select"));
    select.value="medicines";
    select.dispatchEvent(new Event("change",{bubbles:true}));
    const input=await until(()=>desk.querySelector("input[accept^='.csv']"));
    const data=new DataTransfer();
    data.items.add(new File(["source_ref,name,strength,unit,low_threshold\r\nsmoke,Example,100mg,tablets,1"],"sample.csv",{type:"text/csv"}));
    input.files=data.files;
    input.dispatchEvent(new Event("change",{bubbles:true}));
    await click("Confirm import");
    await until(()=>desk.innerText.includes("Import complete"));
    await click("Download records");
    await until(()=>desk.innerText.includes("Saved medicines.csv"));
  }
  document.title = "setup-ready";
})();
