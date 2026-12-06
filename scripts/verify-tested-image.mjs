import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);
const digestPattern = /^sha256:[0-9a-f]{64}$/;
const revisionLabel = "org.opencontainers.image.revision";
const archiveName = "image.tar.gz";
const payloads = [
  archiveName,
  "npm-runtime.cdx.json",
  "npm-third-party-notices.json",
  "stylesheet-notices.txt",
  "alpine-packages.txt",
  "source-commit.txt",
  "image-id.txt",
];

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function fileHash(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    hash.update(chunk);
  }
  return hash.digest("hex");
}

async function checkPayloads(directory) {
  const manifest = await readFile(join(directory, "SHA256SUMS"), "utf8");
  const hashes = new Map();
  for (const line of manifest.trimEnd().split(/\r?\n/)) {
    const entry = /^([0-9a-f]{64})  ([a-z0-9.-]+)$/.exec(line);
    assert(entry && payloads.includes(entry[2]) && !hashes.has(entry[2]),
      "Unexpected or duplicate SHA256SUMS entry");
    hashes.set(entry[2], entry[1]);
  }
  assert.equal(hashes.size, payloads.length, "Incomplete SHA256SUMS");
  for (const [name, hash] of hashes) {
    assert.equal(await fileHash(join(directory, name)), hash, name + " checksum mismatch");
  }
}

async function readSavedImage(archive, revision) {
  const options = { cwd: dirname(archive), encoding: "buffer", maxBuffer: 4 * 1024 * 1024 };
  const file = basename(archive);
  const { stdout: listing } = await exec("tar", ["-tzf", file], options);
  const members = new Map();
  for (const name of listing.toString().trimEnd().split(/\r?\n/)) {
    const key = name.replace(/^\.\//, "");
    assert(!members.has(key), "Duplicate image archive member: " + key);
    members.set(key, name);
  }

  async function member(name) {
    assert(members.has(name), "Missing image archive member: " + name);
    const { stdout } = await exec("tar", ["-xOzf", file, members.get(name)], options);
    return stdout;
  }

  const images = JSON.parse(await member("manifest.json"));
  assert(Array.isArray(images) && images.length === 1, "Expected one saved image");
  const [image] = images;
  assert(image.RepoTags == null || image.RepoTags.length === 0, "Expected an untagged image");

  const path = /^(?:blobs\/sha256\/([0-9a-f]{64})|([0-9a-f]{64})\.json)$/.exec(image.Config);
  assert(path, "Invalid saved configuration path");
  const configBytes = await member(image.Config);
  const configHash = sha256(configBytes);
  assert.equal(configHash, path[1] ?? path[2], "Saved configuration digest mismatch");
  const configDigest = "sha256:" + configHash;
  const config = JSON.parse(configBytes);
  assert.equal(config.config?.Labels?.[revisionLabel], revision, "Saved image revision mismatch");
  assert(config.os && config.architecture, "Missing saved image platform");
  const layers = config.rootfs?.diff_ids;
  assert(Array.isArray(layers) && layers.length > 0 && layers.every(layer => digestPattern.test(layer)),
    "Invalid saved image layer digests");

  async function readDescriptor(descriptor) {
    assert(digestPattern.test(descriptor.digest), "Invalid OCI manifest digest");
    const bytes = await member("blobs/" + descriptor.digest.replace(":", "/"));
    assert.equal("sha256:" + sha256(bytes), descriptor.digest, "OCI manifest digest mismatch");
    assert.equal(bytes.length, descriptor.size, "OCI manifest size mismatch");
    return JSON.parse(bytes);
  }

  const archiveIds = new Set([configDigest]);
  if (members.has("index.json")) {
    const indexBytes = await member("index.json");
    const index = JSON.parse(indexBytes);
    assert.equal(index.manifests?.length, 1, "Expected one OCI image manifest");
    const [descriptor] = index.manifests;
    let manifest = await readDescriptor(descriptor);
    if (Array.isArray(manifest.manifests)) {
      assert.equal(manifest.schemaVersion, 2, "Invalid nested OCI index version");
      const runnable = manifest.manifests.filter(entry =>
        entry.platform?.os === config.os && entry.platform?.architecture === config.architecture);
      assert.equal(runnable.length, 1, "Expected one runnable manifest for the saved platform");
      const [runtime] = runnable;
      for (const entry of manifest.manifests) {
        if (entry === runtime) continue;
        assert(entry.platform?.os === "unknown" && entry.platform?.architecture === "unknown" &&
          entry.annotations?.["vnd.docker.reference.type"] === "attestation-manifest" &&
          entry.annotations?.["vnd.docker.reference.digest"] === runtime.digest,
        "Unexpected non-runtime OCI manifest");
        await readDescriptor(entry);
      }
      manifest = await readDescriptor(runtime);
      archiveIds.add(runtime.digest);
    }
    assert.equal(manifest.config?.digest, configDigest, "OCI image configuration mismatch");
    assert.equal(manifest.config?.size, configBytes.length, "OCI configuration size mismatch");
    archiveIds.add(descriptor.digest);
    archiveIds.add("sha256:" + sha256(indexBytes));
  }

  return { archiveIds, configDigest, os: config.os, architecture: config.architecture, layers };
}

async function loadAndCheckImage(archive, saved, revision) {
  const { stdout, stderr } = await exec("docker", ["image", "load", "--input", archive]);
  const loadedIds = Array.from(
    (stdout + "\n" + stderr).matchAll(/^Loaded image ID: (sha256:[0-9a-f]{64})\r?$/gm),
    ([, id]) => id,
  );
  assert(new Set(loadedIds).size <= 1, "Expected Docker to load one image");
  const candidates = new Set([...loadedIds, ...saved.archiveIds]);
  for (const id of candidates) {
    let inspected;
    try {
      const { stdout: image } = await exec("docker", ["image", "inspect", "--format", "{{json .}}", id]);
      inspected = JSON.parse(image);
    } catch (error) {
      if (error.code === 1 && /No such image/i.test(error.stderr)) continue;
      throw error;
    }
    assert(candidates.has(inspected.Id), "Unexpected loaded image ID");
    assert.equal(inspected.Config?.Labels?.[revisionLabel], revision, "Loaded image revision mismatch");
    assert.equal(inspected.Os, saved.os, "Loaded image OS mismatch");
    assert.equal(inspected.Architecture, saved.architecture, "Loaded image architecture mismatch");
    assert.deepEqual(inspected.RootFS?.Layers, saved.layers, "Loaded image layer digests mismatch");
    return inspected.Id;
  }
  throw new Error("Could not inspect the image imported by Docker");
}

async function main([path, revision, mode, ...rest]) {
  assert(path && /^[0-9a-f]{40}$/.test(revision ?? "") &&
    (mode === undefined || mode === "--prepare") && rest.length === 0,
  "Usage: node scripts/verify-tested-image.mjs DIRECTORY EXPECTED_TESTED_COMMIT [--prepare]");
  const directory = resolve(path);
  const archive = join(directory, archiveName);
  const prepare = mode === "--prepare";

  if (!prepare) {
    await checkPayloads(directory);
    const source = await readFile(join(directory, "source-commit.txt"), "utf8");
    assert.equal(source.trimEnd(), revision, "Bundle source revision mismatch");
  }
  const saved = await readSavedImage(archive, revision);
  if (prepare) {
    await writeFile(join(directory, "source-commit.txt"), revision + "\n", { flag: "wx" });
    await writeFile(join(directory, "image-id.txt"), saved.configDigest + "\n", { flag: "wx" });
    const hashes = [];
    for (const name of payloads) {
      hashes.push(await fileHash(join(directory, name)) + "  " + name);
    }
    await writeFile(join(directory, "SHA256SUMS"), hashes.join("\n") + "\n", { flag: "wx" });
  } else {
    const imageId = await readFile(join(directory, "image-id.txt"), "utf8");
    assert(saved.archiveIds.has(imageId.trimEnd()), "Bundle image ID does not match the archive");
  }

  const dockerImageId = await loadAndCheckImage(archive, saved, revision);
  console.log(JSON.stringify({
    sourceRevision: revision,
    configDigest: saved.configDigest,
    dockerImageId,
    platform: saved.os + "/" + saved.architecture,
    layers: saved.layers.length,
  }, null, 2));
}

main(process.argv.slice(2)).catch(error => {
  console.error("Image verification failed: " + error.message);
  process.exitCode = 1;
});
