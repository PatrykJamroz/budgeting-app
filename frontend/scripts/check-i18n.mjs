// Checks that every language has the same message keys as English.
// Plural forms are compared by base key: en has _one/_other, pl also _few/_many.
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "i18n", "messages");
const PLURAL = /_(zero|one|two|few|many|other)$/;

function keys(obj, prefix = "") {
  return Object.entries(obj).flatMap(([k, v]) =>
    v && typeof v === "object" ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`.replace(PLURAL, "")],
  );
}

let failed = false;
const langs = readdirSync(root);
for (const file of readdirSync(join(root, "en"))) {
  const en = new Set(keys(JSON.parse(readFileSync(join(root, "en", file), "utf8"))));
  for (const lang of langs.filter((l) => l !== "en")) {
    let other;
    try {
      other = new Set(keys(JSON.parse(readFileSync(join(root, lang, file), "utf8"))));
    } catch (e) {
      console.error(`${lang}/${file}: ${e.message}`);
      failed = true;
      continue;
    }
    const missing = [...en].filter((k) => !other.has(k));
    const extra = [...other].filter((k) => !en.has(k));
    if (missing.length) console.error(`${lang}/${file} missing: ${missing.join(", ")}`);
    if (extra.length) console.error(`${lang}/${file} extra: ${extra.join(", ")}`);
    if (missing.length || extra.length) failed = true;
  }
}
if (failed) process.exit(1);
console.log("i18n: all languages have the same keys");
