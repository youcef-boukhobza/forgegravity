import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const dist = path.resolve("dist");
const forbiddenHosts = [
  "jsdelivr",
  "fonts.googleapis.com",
  "fonts.gstatic.com",
  "google-analytics.com",
  "googletagmanager.com",
];

async function walk(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...await walk(full));
    else files.push(full);
  }
  return files;
}

const offenders = [];
for (const file of await walk(dist)) {
  if (!/\.(js|css|html|json|txt)$/.test(file)) continue;
  const content = await readFile(file, "utf8");
  for (const host of forbiddenHosts) {
    const escapedHost = host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const urlPattern = new RegExp(`https?:(?:\\\\/|/){2}[^\\s"'<>]*${escapedHost}[^\\s"'<>]*`, "i");
    const match = content.match(urlPattern);
    if (match) offenders.push(`${file}: ${match[0]}`);
  }
}

if (offenders.length) {
  console.error(`External-host references found:\n${offenders.join("\n")}`);
  process.exit(1);
}
console.log("Offline build check passed.");
