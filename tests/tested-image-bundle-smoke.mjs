import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, linkSync, mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const bundle = resolve(process.argv[2]);
const revision = process.argv[3];
assert.match(revision, /^[0-9a-f]{40}$/);
const verifier = fileURLToPath(new URL("../scripts/verify-tested-image.mjs", import.meta.url));
const original = readFileSync(join(bundle, "SHA256SUMS"), "utf8");
const fixture = mkdtempSync(join(dirname(bundle), "workos-image-check-"));
const payloads = [
  "alpine-packages.txt", "base-runtime-inventory.json", "image-id.txt", "image.tar.gz", "npm-runtime.cdx.json",
  "npm-third-party-notices.json", "source-commit.txt", "stylesheet-notices.txt",
];
const files = [];

function expectFailure(expected, selectedRevision = revision) {
  const result = spawnSync(process.execPath, [verifier, fixture, selectedRevision], { encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, expected);
}

function replaceDigest(name, contents) {
  writeFileSync(join(fixture, name), contents);
  const hash = createHash("sha256").update(contents).digest("hex");
  const lines = original.trimEnd().split(/\r?\n/).map(line =>
    line.endsWith("  " + name) ? hash + "  " + name : line);
  writeFileSync(join(fixture, "SHA256SUMS"), lines.join("\n") + "\n");
}

try {
  for (const name of payloads) {
    const source = join(bundle, name);
    const target = join(fixture, name);
    if (name === "image.tar.gz") {
      linkSync(source, target);
    } else {
      copyFileSync(source, target);
    }
    files.push(target);
  }
  const manifest = join(fixture, "SHA256SUMS");
  writeFileSync(manifest, original);
  files.push(manifest);

  writeFileSync(join(fixture, "alpine-packages.txt"), "different inventory\n");
  expectFailure(/alpine-packages\.txt checksum mismatch/);
  copyFileSync(join(bundle, "alpine-packages.txt"), join(fixture, "alpine-packages.txt"));

  const otherRevision = (revision[0] === "0" ? "1" : "0") + revision.slice(1);
  replaceDigest("source-commit.txt", otherRevision + "\n");
  expectFailure(/Bundle source revision mismatch/);
  expectFailure(/Saved image revision mismatch/, otherRevision);
  copyFileSync(join(bundle, "source-commit.txt"), join(fixture, "source-commit.txt"));

  replaceDigest("image-id.txt", "sha256:" + "0".repeat(64) + "\n");
  expectFailure(/Bundle image ID does not match the archive/);
  copyFileSync(join(bundle, "image-id.txt"), join(fixture, "image-id.txt"));

  writeFileSync(manifest, original.split(/\r?\n/).filter(line => !line.endsWith("  base-runtime-inventory.json")).join("\n"));
  expectFailure(/base runtime inventory must be listed/);

  const inventory = JSON.parse(readFileSync(join(bundle, "base-runtime-inventory.json"), "utf8"));
  assert.ok(inventory.alpine.packages.length > 0);
  assert.equal(createHash("sha256").update(inventory.node.notice.text).digest("hex"), inventory.node.notice.sha256);
  inventory.alpine.packages[0].declaredLicense = "Synthetic changed declaration";
  replaceDigest("base-runtime-inventory.json", JSON.stringify(inventory, null, 2) + "\n");
  expectFailure(/Base runtime inventory differs from the saved image/);
  console.log("Tested image bundle rejects changed inventories, source revision and image ID");
} finally {
  for (const file of files) unlinkSync(file);
  rmdirSync(fixture);
}
