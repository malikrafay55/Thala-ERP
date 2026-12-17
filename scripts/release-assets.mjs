// Stage only the installers whose signature, version and edition we can verify.
import { readFileSync, readdirSync, writeFileSync, mkdirSync, copyFileSync } from "node:fs";
import { createHash, verify } from "node:crypto";
import assert from "node:assert/strict";

const read = path => readFileSync(path, "utf8").trim();
const decode = value => Buffer.from(value, "base64");
const standard = JSON.parse(read("src-tauri/tauri.conf.json"));
const review = JSON.parse(read("src-tauri/tauri.review.conf.json"));
const { version } = standard;
const edition = process.argv[2];
assert(["standard", "review"].includes(edition));
const isReview = edition === "review";
const config = isReview ? review : standard;
const tag = "v" + version;
assert.equal(tag, process.env.GITHUB_REF_NAME);
assert.equal(config.identifier, isReview ? "org.thalas.review" : "org.thalas.desktop");
assert.equal(config.productName, isReview ? "Thalas Review" : "Thalas");
assert.notEqual(standard.plugins.updater.pubkey, review.plugins.updater.pubkey);
const root = "https://github.com/malikrafay55/Thala-ERP/releases";
const manifest = isReview ? "latest-review.json" : "latest.json";
assert.deepEqual(config.plugins.updater.endpoints, [root + "/latest/download/" + manifest]);
const publicKey = decode(decode(config.plugins.updater.pubkey).toString().split(/\r?\n/)[1]);
assert.equal(publicKey.length, 42);
const key = {
  key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), publicKey.subarray(10)]),
  type: "spki", format: "der",
};
const out = "target/publish/";
mkdirSync(out, {recursive: true});
function stage(folder, suffix) {
  const dir = "target/release/bundle/" + folder + "/";
  const files = readdirSync(dir).filter(name =>
    name.startsWith(config.productName + "_" + version + "_x64") && name.endsWith(suffix));
  assert.equal(files.length, 1, "Expected one installer for " + config.productName + " " + folder);
  const path = dir + files[0];
  const signature = read(path + ".sig");
  const [, encoded, comment, global] = decode(signature).toString().split(/\r?\n/);
  const packet = decode(encoded);
  assert.equal(packet.length, 74);
  assert(packet.subarray(2, 10).equals(publicKey.subarray(2, 10)));
  assert(comment.startsWith("trusted comment: "));
  const trusted = comment.slice("trusted comment: ".length);
  assert(trusted.split("\t").includes("version:" + version), "Missing signed version");
  const sig = packet.subarray(10);
  assert(verify(null, Buffer.concat([sig, Buffer.from(trusted)]), key, decode(global)));
  const bytes = readFileSync(path);
  const algorithm = packet.subarray(0, 2).toString();
  assert(["Ed", "ED"].includes(algorithm));
  const message = algorithm === "ED" ? createHash("blake2b512").update(bytes).digest() : bytes;
  assert(verify(null, message, key, sig), "Installer signature failed");
  const name = files[0].replaceAll(" ", "-");
  copyFileSync(path, out + name);
  copyFileSync(path + ".sig", out + name + ".sig");
  console.log("Verified", name, createHash("sha256").update(bytes).digest("hex"));
  return { url: root + "/download/" + tag + "/" + name, signature };
}
const installer = stage("nsis", "-setup.exe");
if (!isReview) stage("msi", ".msi");
writeFileSync(out + manifest, JSON.stringify({
  version, notes: read("docs/releases/" + tag + ".md"), pub_date: new Date().toISOString(),
  platforms: { "windows-x86_64": installer },
}, null, 2));
