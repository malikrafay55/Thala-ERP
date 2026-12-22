// Release checks for the signing and publication jobs. Run from the repository root.
//
//   node scripts/release-assets.mjs candidate    local manifest, lockfile, release note and edition checks without a tag
//   node scripts/release-assets.mjs source    tag, versions, notes and approved main ancestry
//   node scripts/release-assets.mjs standard  source checks, then stage the signed standard installers and latest.json
//   node scripts/release-assets.mjs review    source checks, then stage the signed Review installer and latest-review.json
//   node scripts/release-assets.mjs seal      check the complete eight-asset set and write SHA256SUMS
//   node scripts/release-assets.mjs verify    check the nine published files again before publication
//
// Every check fails closed: a missing file, another edition's key or feed, a different version,
// a tag outside main or a signature that does not verify stops the job before anything is staged.
import { readFileSync, readdirSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from "node:fs";
import { createHash, verify } from "node:crypto";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const read = path => readFileSync(path, "utf8").trim();
const decode = value => Buffer.from(value, "base64");
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const standard = JSON.parse(read("src-tauri/tauri.conf.json"));
const review = JSON.parse(read("src-tauri/tauri.review.conf.json"));
const { version } = standard;
const tag = "v" + version;
const root = "https://github.com/malikrafay55/Thala-ERP/releases";
const out = "target/publish/";
// The Review build merges its overlay into the standard configuration (JSON merge patch).
const merge = (base, patch) => {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) return patch;
  const result = base !== null && typeof base === "object" && !Array.isArray(base) ? { ...base } : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete result[key];
    else result[key] = merge(result[key], value);
  }
  return result;
};
const editions = {
  standard: { config: standard, identifier: "org.thalas.desktop", product: "Thalas", manifest: "latest.json" },
  review: { config: merge(standard, review), identifier: "org.thalas.review", product: "Thalas Review", manifest: "latest-review.json" },
};

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function commit(ref) {
  try {
    return git("rev-parse", "--verify", "--quiet", ref + "^{commit}");
  } catch {
    assert.fail("Missing " + ref);
  }
}

// Tag, versions and notes agree, and the tagged commit is already on approved main.
function candidate() {
  assert.match(version, /^\d+\.\d+\.\d+$/, "Unexpected version " + version);
  assert.equal(JSON.parse(read("package.json")).version, version, "package.json version differs");
  const cargo = read("src-tauri/Cargo.toml").match(/^version\s*=\s*"([^"]+)"/m);
  assert.equal(cargo?.[1], version, "src-tauri/Cargo.toml version differs");
  assert(!("version" in review) || review.version === version, "Review configuration version differs");
  assert(existsSync("docs/releases/" + tag + ".md"), "Release notes docs/releases/" + tag + ".md are missing");
  assert(read("docs/releases/" + tag + ".md").length > 0, "Release notes are empty");
  const lock = JSON.parse(read("package-lock.json"));
  assert.equal(lock.version, version, "package-lock.json version differs");
  assert.equal(lock.packages?.[""]?.version, version, "npm root package version differs");
  const locked = read("Cargo.lock").split("[[package]]").filter(block => /^name = "thalas"$/m.test(block));
  assert.equal(locked.length, 1, "Expected one thalas entry in Cargo.lock");
  assert.equal(locked[0].match(/^version = "([^"]+)"$/m)?.[1], version, "Cargo.lock version differs");
  const standardKey = edition("standard").key.key;
  const reviewKey = edition("review").key.key;
  assert(!standardKey.equals(reviewKey), "Editions share an updater key");
}

function source() {
  assert.equal(process.env.GITHUB_REF_NAME, tag, "Tag does not match version " + version);
  candidate();
  const head = commit("HEAD");
  assert.equal(commit("refs/tags/" + tag), head, "Checked out source is not the tagged commit");
  const main = process.env.RELEASE_MAIN_REF || "refs/remotes/origin/main";
  const tip = commit(main);
  try {
    git("merge-base", "--is-ancestor", head, tip);
  } catch {
    assert.fail("Tagged commit is not on " + main);
  }
}

function publicKey(config) {
  const raw = decode(decode(config.plugins.updater.pubkey).toString().split(/\r?\n/)[1]);
  assert.equal(raw.length, 42, "Malformed updater public key");
  const key = {
    key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), raw.subarray(10)]),
    type: "spki", format: "der",
  };
  return { id: raw.subarray(2, 10), key };
}

// Configuration of one edition: identity, product name, its own key and its own feed.
function edition(name) {
  const e = editions[name];
  assert(e, "Unknown edition " + name);
  assert.equal(e.config.identifier, e.identifier, "Wrong identifier for " + name);
  assert.equal(e.config.productName, e.product, "Wrong product name for " + name);
  assert.notEqual(standard.plugins.updater.pubkey, review.plugins.updater.pubkey, "Editions share an updater key");
  assert.deepEqual(e.config.plugins.updater.endpoints, [root + "/latest/download/" + e.manifest], "Wrong feed for " + name);
  assert.equal(e.config.plugins.updater.requireSignedVersion, true, "Signed version not required for " + name);
  assert.equal(e.config.bundle?.windows?.allowDowngrades, false, "Downgrades allowed for " + name);
  return { ...e, ...publicKey(e.config) };
}

// The detached signature must come from this edition's key, name this file and carry this version.
function check(e, bytes, signature, fileName) {
  const lines = decode(signature).toString().split(/\r?\n/);
  assert(lines.length >= 4, "Malformed signature for " + fileName);
  const [, encoded, comment, global] = lines;
  const packet = decode(encoded);
  assert.equal(packet.length, 74, "Malformed signature for " + fileName);
  assert(packet.subarray(2, 10).equals(e.id), "Signed with another key: " + fileName);
  assert(comment.startsWith("trusted comment: "), "Missing trusted comment for " + fileName);
  const trusted = comment.slice("trusted comment: ".length).split("\t");
  assert(trusted.includes("version:" + version), "Missing signed version for " + fileName);
  assert(trusted.includes("file:" + fileName), "Signature names another file than " + fileName);
  const sig = packet.subarray(10);
  assert(verify(null, Buffer.concat([sig, Buffer.from(trusted.join("\t"))]), e.key, decode(global)),
    "Trusted comment signature failed for " + fileName);
  const algorithm = packet.subarray(0, 2).toString();
  assert(["Ed", "ED"].includes(algorithm), "Unknown signature algorithm for " + fileName);
  const message = algorithm === "ED" ? createHash("blake2b512").update(bytes).digest() : bytes;
  assert(verify(null, message, e.key, sig), "Installer signature failed for " + fileName);
}

const published = fileName => fileName.replaceAll(" ", "-");

function stage(e, folder, suffix) {
  const dir = "target/release/bundle/" + folder + "/";
  const files = existsSync(dir) ? readdirSync(dir).filter(name =>
    name.startsWith(e.product + "_" + version + "_x64") && name.endsWith(suffix)) : [];
  assert.equal(files.length, 1, "Expected one installer for " + e.product + " " + folder);
  const path = dir + files[0];
  assert(existsSync(path + ".sig"), "Missing signature for " + files[0]);
  const signature = read(path + ".sig");
  const bytes = readFileSync(path);
  check(e, bytes, signature, files[0]);
  const name = published(files[0]);
  copyFileSync(path, out + name);
  copyFileSync(path + ".sig", out + name + ".sig");
  console.log("Verified", name, sha256(bytes));
  return { url: root + "/download/" + tag + "/" + name, signature };
}

function feed(name) {
  source();
  const e = edition(name);
  mkdirSync(out, { recursive: true });
  const installer = stage(e, "nsis", "-setup.exe");
  const platforms = { "windows-x86_64": installer, "windows-x86_64-nsis": installer };
  if (name === "standard") platforms["windows-x86_64-msi"] = stage(e, "msi", ".msi");
  writeFileSync(out + e.manifest, JSON.stringify({
    version, notes: read("docs/releases/" + tag + ".md"), pub_date: new Date().toISOString(),
    platforms,
  }, null, 2));
}

// The eight assets a release consists of, by edition, under the names the bundler gave them.
function expected() {
  const nsis = product => product + "_" + version + "_x64-setup.exe";
  return {
    standard: { manifest: "latest.json", installers: { nsis: nsis("Thalas"), msi: "Thalas_" + version + "_x64_en-US.msi" } },
    review: { manifest: "latest-review.json", installers: { nsis: nsis("Thalas Review") } },
  };
}

// Every staged installer verifies, and both feeds point at exactly these files and signatures.
function assets(withSums) {
  const want = expected();
  const names = [];
  for (const [name, set] of Object.entries(want)) {
    names.push(set.manifest);
    for (const file of Object.values(set.installers)) names.push(published(file), published(file) + ".sig");
  }
  if (withSums) names.push("SHA256SUMS");
  const present = existsSync(out) ? readdirSync(out).sort() : [];
  assert.deepEqual(present, [...names].sort(), "Release assets differ from the expected set");
  for (const [name, set] of Object.entries(want)) {
    const e = edition(name);
    const manifest = JSON.parse(read(out + set.manifest));
    assert.equal(manifest.version, version, "Feed " + set.manifest + " announces another version");
    assert.equal(manifest.notes, read("docs/releases/" + tag + ".md"), "Feed notes differ from the release notes");
    const platform = file => ({ url: root + "/download/" + tag + "/" + published(file), signature: read(out + published(file) + ".sig") });
    const platforms = { "windows-x86_64": platform(set.installers.nsis), "windows-x86_64-nsis": platform(set.installers.nsis) };
    if (set.installers.msi) platforms["windows-x86_64-msi"] = platform(set.installers.msi);
    assert.deepEqual(manifest.platforms, platforms, "Feed " + set.manifest + " points at other files");
    for (const file of Object.values(set.installers))
      check(e, readFileSync(out + published(file)), read(out + published(file) + ".sig"), file);
  }
  return names;
}

function sums(names) {
  return names.filter(n => n !== "SHA256SUMS").sort()
    .map(n => sha256(readFileSync(out + n)) + "  " + n).join("\n") + "\n";
}

const mode = process.argv[2];
if (mode === "candidate") {
  candidate();
  console.log("Verified source metadata and edition configuration for", tag);
} else if (mode === "source") source();
else if (mode === "standard" || mode === "review") feed(mode);
else if (mode === "seal") {
  source();
  writeFileSync(out + "SHA256SUMS", sums(assets(false)));
  console.log("Sealed", tag);
} else if (mode === "verify") {
  assert.equal(process.env.GITHUB_REF_NAME, tag, "Tag does not match version " + version);
  const names = assets(true);
  assert.equal(readFileSync(out + "SHA256SUMS", "utf8"), sums(names), "SHA256SUMS does not match the assets");
  console.log("Verified release", tag);
} else assert.fail("Usage: release-assets.mjs candidate|source|standard|review|seal|verify");
