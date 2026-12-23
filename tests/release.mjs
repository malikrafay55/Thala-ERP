import assert from "node:assert/strict";
import { spawnSync, execFileSync } from "node:child_process";
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
// Offline checks of scripts/release-assets.mjs with synthetic installers, throwaway
// keys and a temporary Git repository. Nothing is built, signed for real or published.
const script =
  process.env.RELEASE_SCRIPT ||
  fileURLToPath(new URL("../scripts/release-assets.mjs", import.meta.url));
const repo = fileURLToPath(new URL("..", import.meta.url));
const VERSION = "9.8.7";
const TAG = "v" + VERSION;
const ROOT = "https://github.com/malikrafay55/Thala-ERP/releases";
const dirs = [];

function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = publicKey.export({ type: "spki", format: "der" }).subarray(12);
  const id = randomBytes(8);
  const line = Buffer.concat([Buffer.from("Ed"), id, raw]).toString("base64");
  const text =
    "untrusted comment: minisign public key: " +
    id.toString("hex").toUpperCase() +
    "\n" +
    line +
    "\n";
  return { id, privateKey, pubkey: Buffer.from(text).toString("base64") };
}
const keys = { standard: keypair(), review: keypair() };

// Detached signature in the format the bundler writes (prehashed, signed trusted comment).
function signature(key, bytes, comment) {
  const sig = sign(
    null,
    createHash("blake2b512").update(bytes).digest(),
    key.privateKey,
  );
  const global = sign(
    null,
    Buffer.concat([sig, Buffer.from(comment)]),
    key.privateKey,
  );
  const packet = Buffer.concat([Buffer.from("ED"), key.id, sig]);
  const text = [
    "untrusted comment: signature from tauri secret key",
    packet.toString("base64"),
    "trusted comment: " + comment,
    global.toString("base64"),
    "",
  ].join("\n");
  return Buffer.from(text).toString("base64");
}

const git = (cwd, ...args) =>
  execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", ...args],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();

const INSTALLERS = {
  standardNsis: ["nsis", "Thalas_" + VERSION + "_x64-setup.exe", "standard"],
  standardMsi: ["msi", "Thalas_" + VERSION + "_x64_en-US.msi", "standard"],
  reviewNsis: ["nsis", "Thalas Review_" + VERSION + "_x64-setup.exe", "review"],
};

function fixture(change = {}) {
  const dir = mkdtempSync(join(tmpdir(), "release-check-"));
  dirs.push(dir);
  const write = (path, text) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const base = JSON.parse(
    readFileSync(join(repo, "src-tauri/tauri.conf.json"), "utf8"),
  );
  const overlay = JSON.parse(
    readFileSync(join(repo, "src-tauri/tauri.review.conf.json"), "utf8"),
  );
  base.version = VERSION;
  base.plugins.updater.pubkey = keys.standard.pubkey;
  overlay.plugins.updater.pubkey = keys.review.pubkey;
  change.config?.(base, overlay);
  write("src-tauri/tauri.conf.json", JSON.stringify(base, null, 2));
  write("src-tauri/tauri.review.conf.json", JSON.stringify(overlay, null, 2));
  write(
    "package.json",
    JSON.stringify({ version: change.packageVersion ?? VERSION }),
  );
  write(
    "src-tauri/Cargo.toml",
    '[package]\nname="thalas"\nversion="' + VERSION + '"\n',
  );
  write(
    "package-lock.json",
    JSON.stringify({
      version: VERSION,
      packages: { "": { version: VERSION } },
    }),
  );
  write(
    "Cargo.lock",
    '[[package]]\nname = "thalas"\nversion = "' + VERSION + '"\n',
  );
  write("docs/releases/" + TAG + ".md", "Synthetic release notes.\n");
  for (const [slot, [folder, name, edition]] of Object.entries(INSTALLERS)) {
    if (change.omit === slot) continue;
    const bytes = randomBytes(65536);
    const path = "target/release/bundle/" + folder + "/" + name;
    write(path, bytes);
    if (change.omitSig === slot) continue;
    const key = keys[change.signer?.[slot] ?? edition];
    const comment =
      change.comment?.[slot] ??
      "timestamp:1797870779\tfile:" + name + "\tversion:" + VERSION;
    write(
      path + ".sig",
      signature(key, change.tamper === slot ? randomBytes(16) : bytes, comment),
    );
  }
  git(dir, "-c", "init.defaultBranch=main", "init", "-q");
  writeFileSync(join(dir, ".gitignore"), "target/\n");
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "approved");
  git(dir, "update-ref", "refs/remotes/origin/main", "HEAD");
  if (change.branch) {
    git(dir, "checkout", "-q", "-b", "side");
    git(dir, "commit", "-q", "--allow-empty", "-m", "unapproved");
  }
  git(dir, "tag", TAG);
  if (change.afterTag)
    git(dir, "commit", "-q", "--allow-empty", "-m", "after tag");
  return dir;
}

function run(dir, mode, env = {}) {
  const result = spawnSync(process.execPath, [script, mode], {
    cwd: dir,
    encoding: "utf8",
    env: { ...process.env, GITHUB_REF_NAME: TAG, RELEASE_MAIN_REF: "", ...env },
  });
  return { status: result.status, output: result.stdout + result.stderr };
}
const ok = (dir, mode, env) => {
  const r = run(dir, mode, env);
  assert.equal(r.status, 0, mode + " failed:\n" + r.output);
};
const refused = (dir, mode, pattern, env) => {
  const r = run(dir, mode, env);
  assert.notEqual(r.status, 0, mode + " accepted what it should refuse");
  assert.match(r.output, pattern);
};
const release = (dir) => {
  for (const mode of ["standard", "review", "seal", "verify"]) ok(dir, mode);
  return join(dir, "target/publish");
};

// Complete release: eight assets plus SHA256SUMS, both feeds bound to their own files.
{
  const out = release(fixture());
  const files = readdirSync(out).sort();
  assert.deepEqual(files, [
    "SHA256SUMS",
    "Thalas-Review_9.8.7_x64-setup.exe",
    "Thalas-Review_9.8.7_x64-setup.exe.sig",
    "Thalas_9.8.7_x64-setup.exe",
    "Thalas_9.8.7_x64-setup.exe.sig",
    "Thalas_9.8.7_x64_en-US.msi",
    "Thalas_9.8.7_x64_en-US.msi.sig",
    "latest-review.json",
    "latest.json",
  ]);
  const feed = JSON.parse(readFileSync(join(out, "latest.json"), "utf8"));
  assert.equal(feed.version, VERSION);
  assert.deepEqual(Object.keys(feed.platforms).sort(), [
    "windows-x86_64",
    "windows-x86_64-msi",
    "windows-x86_64-nsis",
  ]);
  assert.equal(
    feed.platforms["windows-x86_64-msi"].url,
    ROOT + "/download/" + TAG + "/Thalas_9.8.7_x64_en-US.msi",
  );
  assert.equal(
    feed.platforms["windows-x86_64"].url,
    feed.platforms["windows-x86_64-nsis"].url,
  );
  const reviewFeed = JSON.parse(
    readFileSync(join(out, "latest-review.json"), "utf8"),
  );
  assert.deepEqual(Object.keys(reviewFeed.platforms).sort(), [
    "windows-x86_64",
    "windows-x86_64-nsis",
  ]);
  assert.equal(
    reviewFeed.platforms["windows-x86_64"].url,
    ROOT + "/download/" + TAG + "/Thalas-Review_9.8.7_x64-setup.exe",
  );
  const sums = readFileSync(join(out, "SHA256SUMS"), "utf8").trim().split("\n");
  assert.equal(sums.length, 8);
  for (const line of sums) {
    const [hash, name] = line.split("  ");
    const actual = createHash("sha256")
      .update(readFileSync(join(out, name)))
      .digest("hex");
    assert.equal(hash, actual, name);
  }
}
console.log(
  "PASS complete release staged, both feeds bound to their own files, checksums sealed",
);

// Missing assets: an installer, a signature or a whole edition.
{
  refused(
    fixture({ omit: "standardMsi" }),
    "standard",
    /Expected one installer for Thalas msi/,
  );
  refused(
    fixture({ omit: "standardNsis" }),
    "standard",
    /Expected one installer for Thalas nsis/,
  );
  refused(
    fixture({ omit: "reviewNsis" }),
    "review",
    /Expected one installer for Thalas Review/,
  );
  refused(
    fixture({ omitSig: "standardNsis" }),
    "standard",
    /Missing signature/,
  );
  refused(fixture({ omitSig: "reviewNsis" }), "review", /Missing signature/);
  const dir = fixture();
  ok(dir, "standard");
  refused(dir, "seal", /differ from the expected set/);
  refused(dir, "verify", /differ from the expected set/);
}
console.log("PASS missing installers, signatures and editions refused");

// Wrong edition: the other edition's key, identity or feed.
{
  refused(
    fixture({ signer: { standardNsis: "review" } }),
    "standard",
    /Signed with another key/,
  );
  refused(
    fixture({ signer: { standardMsi: "review" } }),
    "standard",
    /Signed with another key/,
  );
  refused(
    fixture({ signer: { reviewNsis: "standard" } }),
    "review",
    /Signed with another key/,
  );
  const swapFeed = (base, overlay) =>
    (overlay.plugins.updater.endpoints = [
      ROOT + "/latest/download/latest.json",
    ]);
  refused(fixture({ config: swapFeed }), "review", /Wrong feed for review/);
  const sameKey = (base, overlay) =>
    (overlay.plugins.updater.pubkey = base.plugins.updater.pubkey);
  refused(
    fixture({ config: sameKey }),
    "standard",
    /Editions share an updater key/,
  );
  const identity = (base, overlay) =>
    (overlay.identifier = "org.thalas.desktop");
  refused(
    fixture({ config: identity }),
    "review",
    /Wrong identifier for review/,
  );
  const product = (base) => (base.productName = "Thalas Review");
  refused(
    fixture({ config: product }),
    "standard",
    /Wrong product name for standard/,
  );
  const unbound = (_base, overlay) =>
    (overlay.plugins.updater.requireSignedVersion = false);
  refused(
    fixture({ config: unbound }),
    "review",
    /Signed version not required for review/,
  );
  const downgrade = (base) => (base.bundle.windows.allowDowngrades = true);
  refused(fixture({ config: downgrade }), "standard", /Downgrades allowed/);
}
console.log(
  "PASS other edition's key, identity, feed and update policy refused",
);

// The standard edition's own update policy: an updater that does not require a signed
// version, switched off or left out, is refused. A Review release, built on the standard
// configuration, is refused with it, and a Review overlay that turns the setting back on
// does not make the standard build acceptable.
{
  const off = (base) => (base.plugins.updater.requireSignedVersion = false);
  refused(
    fixture({ config: off }),
    "standard",
    /Signed version not required for standard/,
  );
  // A Review release is checked against the standard configuration it is built on.
  refused(
    fixture({ config: off }),
    "review",
    /Signed version not required for standard/,
  );
  const missing = (base) => delete base.plugins.updater.requireSignedVersion;
  refused(
    fixture({ config: missing }),
    "standard",
    /Signed version not required for standard/,
  );
  const rescued = (base, overlay) => {
    base.plugins.updater.requireSignedVersion = false;
    overlay.plugins.updater.requireSignedVersion = true;
  };
  refused(
    fixture({ config: rescued }),
    "standard",
    /Signed version not required for standard/,
  );
}
console.log(
  "PASS standard edition without a required signed version refused, switched off or left out",
);

// Wrong version: tag, manifests, signed trusted comment or installer file name.
{
  refused(fixture(), "standard", /Tag does not match/, {
    GITHUB_REF_NAME: "v9.8.8",
  });
  refused(fixture(), "source", /Tag does not match/, { GITHUB_REF_NAME: "" });
  refused(
    fixture({ packageVersion: "9.8.6" }),
    "source",
    /package.json version differs/,
  );
  const reviewVersion = (base, overlay) => (overlay.version = "9.8.6");
  refused(
    fixture({ config: reviewVersion }),
    "review",
    /Review configuration version differs/,
  );
  const older =
    "timestamp:1797870779\tfile:Thalas_9.8.7_x64-setup.exe\tversion:9.8.6";
  refused(
    fixture({ comment: { standardNsis: older } }),
    "standard",
    /Missing signed version/,
  );
  const unsigned = "timestamp:1797870779\tfile:Thalas_9.8.7_x64-setup.exe";
  refused(
    fixture({ comment: { standardNsis: unsigned } }),
    "standard",
    /Missing signed version/,
  );
  const dir = fixture();
  const from = join(
    dir,
    "target/release/bundle/msi/Thalas_9.8.7_x64_en-US.msi",
  );
  const to = join(dir, "target/release/bundle/msi/Thalas_9.8.6_x64_en-US.msi");
  writeFileSync(to, readFileSync(from));
  writeFileSync(to + ".sig", readFileSync(from + ".sig"));
  unlinkSync(from);
  unlinkSync(from + ".sig");
  refused(dir, "standard", /Expected one installer for Thalas msi/);
}
console.log(
  "PASS other versions in the tag, manifests, signature or file name refused",
);

// Source ancestry: only the tagged commit, and only when it is already on approved main.
{
  ok(fixture(), "source");
  refused(
    fixture({ branch: true }),
    "source",
    /Tagged commit is not on refs\/remotes\/origin\/main/,
  );
  refused(fixture({ branch: true }), "standard", /Tagged commit is not on/);
  refused(fixture({ branch: true }), "seal", /Tagged commit is not on/);
  refused(fixture({ afterTag: true }), "source", /not the tagged commit/);
  const dir = fixture();
  git(dir, "update-ref", "-d", "refs/remotes/origin/main");
  refused(dir, "source", /Missing refs\/remotes\/origin\/main/);
  git(dir, "tag", "-d", TAG);
  refused(dir, "source", /Missing refs\/tags\/v9\.8\.7/);
  const named = fixture({ branch: true });
  ok(named, "source", { RELEASE_MAIN_REF: "refs/heads/side" });
}
console.log(
  "PASS tags outside approved main, moved checkouts and missing refs refused",
);

// Signatures: altered installer, altered or unsigned trusted comment, another file's signature.
{
  refused(
    fixture({ tamper: "standardNsis" }),
    "standard",
    /Installer signature failed/,
  );
  refused(
    fixture({ tamper: "reviewNsis" }),
    "review",
    /Installer signature failed/,
  );
  const other =
    "timestamp:1797870779\tfile:Thalas_9.8.7_x64_en-US.msi\tversion:9.8.7";
  refused(
    fixture({ comment: { standardNsis: other } }),
    "standard",
    /names another file/,
  );
  const dir = fixture();
  const sigPath = join(
    dir,
    "target/release/bundle/nsis/Thalas_9.8.7_x64-setup.exe.sig",
  );
  const lines = Buffer.from(readFileSync(sigPath, "utf8"), "base64")
    .toString()
    .split("\n");
  lines[2] = lines[2].replace("timestamp:1797870779", "timestamp:1797870780");
  writeFileSync(sigPath, Buffer.from(lines.join("\n")).toString("base64"));
  refused(dir, "standard", /Trusted comment signature failed/);
  writeFileSync(sigPath, Buffer.from("not a signature").toString("base64"));
  refused(dir, "standard", /Malformed signature/);
}
console.log("PASS altered installers and failed or foreign signatures refused");

// Publication re-check: any change after sealing is caught before upload.
{
  const tampered = (edit, pattern) => {
    const dir = fixture();
    const out = release(dir);
    edit(out);
    refused(dir, "verify", pattern);
  };
  tampered((out) => {
    const path = join(out, "Thalas_9.8.7_x64_en-US.msi");
    const bytes = readFileSync(path);
    bytes[100] ^= 1;
    writeFileSync(path, bytes);
  }, /Installer signature failed/);
  tampered(
    (out) => writeFileSync(join(out, "extra.exe"), "x"),
    /differ from the expected set/,
  );
  tampered(
    (out) => unlinkSync(join(out, "latest-review.json")),
    /differ from the expected set/,
  );
  tampered((out) => {
    const path = join(out, "latest.json");
    const feed = JSON.parse(readFileSync(path, "utf8"));
    feed.platforms["windows-x86_64"].url =
      ROOT + "/download/v9.8.6/Thalas_9.8.6_x64-setup.exe";
    writeFileSync(path, JSON.stringify(feed));
  }, /points at other files/);
  tampered((out) => {
    const path = join(out, "latest.json");
    const feed = JSON.parse(readFileSync(path, "utf8"));
    feed.version = "9.9.0";
    writeFileSync(path, JSON.stringify(feed));
  }, /announces another version/);
  tampered((out) => {
    const path = join(out, "latest-review.json");
    const feed = JSON.parse(readFileSync(path, "utf8"));
    feed.platforms["windows-x86_64"].signature = feed.platforms[
      "windows-x86_64-nsis"
    ].signature = readFileSync(
      join(out, "Thalas_9.8.7_x64-setup.exe.sig"),
      "utf8",
    ).trim();
    writeFileSync(path, JSON.stringify(feed));
  }, /points at other files/);
  tampered((out) => {
    const path = join(out, "SHA256SUMS");
    writeFileSync(
      path,
      readFileSync(path, "utf8").replace(/^[0-9a-f]/, (c) =>
        c === "0" ? "1" : "0",
      ),
    );
  }, /SHA256SUMS does not match/);
  const dir = fixture();
  release(dir);
  refused(dir, "verify", /Tag does not match/, { GITHUB_REF_NAME: "v9.8.8" });
  refused(fixture(), "publish", /Usage/);
}
console.log("PASS changes after sealing refused before publication");

{
  const dir = fixture();
  ok(dir, "candidate", { GITHUB_REF_NAME: "" });
  const stale = (file, contents, reason) => {
    const path = join(dir, file);
    const original = readFileSync(path);
    writeFileSync(path, contents);
    refused(dir, "candidate", reason);
    writeFileSync(path, original);
  };
  stale(
    "package-lock.json",
    JSON.stringify({ version: "9.8.6" }),
    /package-lock.json version differs/,
  );
  stale(
    "package-lock.json",
    JSON.stringify({
      version: VERSION,
      packages: { "": { version: "9.8.6" } },
    }),
    /npm root package version differs/,
  );
  stale(
    "Cargo.lock",
    '[[package]]\nname = "thalas"\nversion = "9.8.6"\n',
    /Cargo.lock version differs/,
  );
  stale("docs/releases/" + TAG + ".md", "  ", /Release notes are empty/);
  console.log("PASS untagged candidate, stale lockfiles and empty notes");
}
for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
