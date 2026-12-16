import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
const dir = "src/shared/api/generated";
const output = execFileSync(
  "cargo",
  ["run", "--locked", "--quiet", "--example", "bindings"],
  { encoding: "utf8" },
).replaceAll("\r\n", "\n");
if (process.argv.includes("--write")) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(dir + "/index.ts", output);
} else if (
  readFileSync(dir + "/index.ts", "utf8").replaceAll("\r\n", "\n") !== output
)
  throw Error("Rust DTOs changed. Run node scripts/check-bindings.mjs --write");
