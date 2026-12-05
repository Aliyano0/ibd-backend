/**
 * `npm run email:preview` (spec 062 §4.4): writes sample emails to `email-previews/` with an index page that shows
 * each at phone and desktop width. Made-up data; nothing is sent and no database is read.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { previewSamples, staffPreviewSamples } from "./email-preview-samples.js";
import { plainText } from "../src/services/email/plain-text.js";

process.env.FRONTEND_URL ||= "https://iqbalbookdepot.com";

const out = join(process.cwd(), "email-previews");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const samples = [...previewSamples(), ...staffPreviewSamples()];
for (const sample of samples) {
  writeFileSync(join(out, `${sample.name}.html`), sample.html);
  writeFileSync(join(out, `${sample.name}.txt`), plainText(sample.html));
}

const frame = (name: string, width: number) =>
  `<iframe src="${name}.html" title="${name} at ${width}px" style="width:${width}px;max-width:100%;height:900px;border:1px solid #ccc;background:#fff"></iframe>`;
writeFileSync(
  join(out, "index.html"),
  `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Email previews</title><body style="font-family:sans-serif;margin:16px">` +
    samples
      .map(
        (s) =>
          `<h2>${s.title}</h2><p><a href="${s.name}.html">open</a> · <a href="${s.name}.txt">plain text</a></p><div style="display:flex;flex-wrap:wrap;gap:16px;align-items:flex-start">${frame(s.name, 375)}${frame(s.name, 700)}</div>`,
      )
      .join(""),
);
console.log(`${samples.length} sample emails written to ${join(out, "index.html")}`);
