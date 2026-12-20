import { readFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";

export async function exerciseCsv(page, dir) {
  const panel = page.locator(".csv-desk");
  await panel.locator("summary").click();
  const choose = panel.locator("select");
  const paths = await choose
    .locator("option")
    .evaluateAll((xs) => xs.map((x) => x.value));
  const button = (name) => panel.getByRole("button", { name, exact: true });
  const problems = [];
  let reg = "REG-" + new Date().getFullYear() + "-0001";
  for (const path of paths) {
    await choose.selectOption(path);
    if (path === "attendance")
      await panel.locator("[type=month]").fill("2025-01");
    await button("Download template").click();
    const file = path + "-template.csv";
    await panel.getByText("Saved " + file, { exact: true }).waitFor();
    let text = (await readFile(join(dir, file), "utf8"))
      .replace("EXAMPLE-REMOVE", "qa-" + path)
      .replaceAll(
        "Kotli / Kotli / Example",
        "Example District / Example Tehsil / Example Village / North",
      )
      .replaceAll("REG-2025-0001", reg);
    if (path === "lab-reports")
      await panel
        .locator("[multiple]")
        .setInputFiles({
          name: "example.pdf",
          mimeType: "application/pdf",
          buffer: Buffer.from("%PDF-1.4 synthetic"),
        });
    const input = panel.locator("input[accept^='.csv']");
    const upload = async (content) => {
      await input.setInputFiles({
        name: file,
        mimeType: "text/csv",
        buffer: Buffer.from(content),
      });
      await panel.locator("fieldset:not([disabled])").waitFor();
    };
    await upload(text);
    if (await button("Confirm import").isEnabled({ timeout: 3000 })) {
      await button("Confirm import").click();
      await panel.locator("fieldset:not([disabled])").waitFor();
    }
    const status = await panel
      .locator("tbody td:nth-child(2)")
      .first()
      .textContent();
    if (status !== "Saved") {
      problems.push([path, status]);
      console.log("FAIL", path, status);
      continue;
    }
    await button("Download records").click();
    await panel.getByText("Saved " + path + ".csv", { exact: true }).waitFor();
    const saved = await readFile(join(dir, path + ".csv"), "utf8");
    assert(saved.includes('"saved-'), path);
    await upload(text);
    assert(await button("Confirm import").isDisabled(), path);
    console.log("PASS import, persisted export and retry", path);
  }
  assert.deepEqual(problems, []);
}
