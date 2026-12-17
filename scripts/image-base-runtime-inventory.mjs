import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const apkDatabase = "/lib/apk/db/installed";
const nodeNoticePath = "/usr/local/LICENSE";

// Read the package metadata shipped in the image. APK file records can repeat field
// names, so retain only the package-level fields used in this inventory.
const packageFields = ["P", "V", "A", "L", "o", "c", "U", "C"];
const manifest = await readFile(apkDatabase, "utf8");
const packages = manifest.trimEnd().split("\n\n").map(stanza => {
  const [metadata] = stanza.split("\nF:", 1);
  const fields = new Map(metadata.split("\n").filter(line => line[1] === ":" && packageFields.includes(line[0]))
    .map(line => [line[0], line.slice(2)]));
  const [name, version, architecture, declaredLicense, origin, sourceRevision, homepage, recordedPackageChecksum] =
    packageFields.map(key => fields.get(key) || null);
  if (!name || !version || !architecture || !declaredLicense || !origin) {
    throw new Error("Incomplete installed Alpine package metadata");
  }
  return { name, version, architecture, declaredLicense, origin, sourceRevision, homepage, recordedPackageChecksum };
}).sort((left, right) => left.name.localeCompare(right.name, "en"));
if (new Set(packages.map(entry => entry.name)).size !== packages.length) {
  throw new Error("Duplicate installed Alpine package");
}

const nodeNotice = await readFile(nodeNoticePath);
if (!nodeNotice.length || !Buffer.from(nodeNotice.toString("utf8")).equals(nodeNotice)) {
  throw new Error("The packaged Node.js license must be nonempty UTF-8");
}
process.stdout.write(JSON.stringify({
  schemaVersion: "workos.base-runtime-inventory/1",
  alpine: { packageDatabase: apkDatabase, packages },
  node: {
    version: process.versions.node,
    notice: {
      path: nodeNoticePath,
      sha256: createHash("sha256").update(nodeNotice).digest("hex"),
      text: nodeNotice.toString("utf8"),
    },
  },
}, null, 2) + "\n");
