/** Spec 062 §4.2 and §6: the shared email theme and its building blocks. */
import { beforeAll, describe, expect, it } from "@jest/globals";
import { previewSamples } from "../../scripts/email-preview-samples.js";
import {
  button,
  layout,
  orderItemsTable,
  rupees,
  totals,
  trackingBlock,
} from "@services/email/components.js";
import { html, multiline } from "@services/email/html.js";
import { plainText } from "@services/email/plain-text.js";
import { COLOR } from "@services/email/theme.js";

const NASTY = `<b>"x" & 'y'</b> {{params.x}}`;

let samples: ReturnType<typeof previewSamples>;
beforeAll(() => {
  process.env.FRONTEND_URL = "https://shop.example.test/";
  delete process.env.EMAIL_LOGO_URL;
  samples = previewSamples();
});

describe("escaping", () => {
  it("escapes every value, including braces, wherever it is put", () => {
    const page = layout({
      title: NASTY,
      preheader: NASTY,
      footerNote: NASTY,
      body: html`<p title="${NASTY}">${NASTY}</p>
        ${orderItemsTable([
          {
            name: NASTY,
            detail: NASTY,
            quantity: 1,
            unitPrice: 1,
            totalPrice: 1,
            giftWrap: { fee: 1, message: NASTY },
          },
        ])}
        ${trackingBlock({ courierName: NASTY, trackingNumber: NASTY, trackingUrl: NASTY })}`,
    });
    expect(page).not.toContain("<b>");
    expect(page).not.toContain("{");
    expect(page).toContain(
      "&lt;b&gt;&quot;x&quot; &amp; &#39;y&#39;&lt;/b&gt; &#123;&#123;params.x}}",
    );
  });

  it("passes through only markup that html built, in lists too", () => {
    const list = html`${["<i>", html`<li>ok</li>`]}`.toString();
    expect(list).toBe("&lt;i&gt;<li>ok</li>");
    expect(html`${null}${undefined}${false}${0}`.toString()).toBe("0");
    expect(multiline("a<\nb").toString()).toBe("a&lt;<br />b");
  });

  it("never links to anything but a web, mail or phone address", () => {
    expect(button({ href: "javascript:alert(1)", label: "x" }).toString()).toContain('href="#"');
    const plain = trackingBlock({
      courierName: "c",
      trackingNumber: "n",
      trackingUrl: "http://x.test",
    });
    expect(plain.toString()).not.toContain("Track parcel");
  });
});

describe("every sample email", () => {
  it("has no style block, no template braces and stays well under Gmail's 100 KB cut", () => {
    for (const sample of samples) {
      expect(sample.html).not.toMatch(/<style/i);
      expect(sample.html).not.toContain("{{");
      expect(Buffer.byteLength(sample.html)).toBeLessThan(100_000);
    }
  });

  it("shows the logo over https with alt text, and the footer's shop details and WhatsApp button", () => {
    for (const sample of samples) {
      const images = sample.html.match(/<img[^>]*>/g) ?? [];
      expect(images).toHaveLength(1);
      expect(images[0]).toContain('src="https://iqbalbookdepot.com/ibd-logo-main.png"');
      expect(images[0]).toContain('alt="Iqbal Book Depot"');
      expect(sample.html).toContain("Sat – Thu: 10am – 10pm");
      expect(sample.html).toContain("Friday: 10am – 1pm, 4pm – 8pm");
      expect(sample.html).toContain('href="https://wa.me/923332359864"');
      expect(sample.html).toContain("Chat on WhatsApp");
      expect(sample.html).toContain('href="https://shop.example.test/track-order"');
    }
  });

  it("puts the logo in a navy band set as colour and as gradient", () => {
    for (const sample of samples) {
      const header = sample.html.slice(0, sample.html.indexOf("<img"));
      expect(header).toContain('bgcolor="#2d3473"');
      expect(header).toContain("background-image:linear-gradient(#2d3473,#2d3473)");
    }
  });

  it("has a readable plain-text version", () => {
    const text = plainText(samples[0]!.html);
    expect(text).not.toMatch(/<|&amp;|&#39;/);
    expect(text.startsWith("Iqbal Book Depot")).toBe(true); // no bar above the logo
    expect(text).toContain("Thank you for your order");
    expect(text).toContain("Order IBD-QK418");
    expect(text).toContain("Hot Glue Sticks (Pack of 60 sticks)\nSKU: SKU-1\n\n1 × Rs. 2,100");
    expect(text).toContain("Total Rs. 4,310");
    expect(text).toContain(
      "View your order (https://shop.example.test/track-order?orderNumber=IBD-QK418)",
    );
    expect(text).toContain("Chat on WhatsApp (https://wa.me/923332359864)");
    expect(text).not.toContain("Button not working");
    expect(text).not.toContain("We have your order IBD-QK418. Total"); // the preheader is not part of the message
  });
});

describe("money and totals", () => {
  it("writes rupees as the site does", () => {
    expect(rupees(4310)).toBe("Rs. 4,310");
    expect(rupees(99.5)).toBe("Rs. 99.5");
  });

  it("marks a saving with a minus and leaves words as they are", () => {
    const out = totals([
      { label: "Saved", amount: 50, saving: true },
      { label: "Delivery", amount: "Free" },
    ]).toString();
    expect(out).toContain("−Rs. 50");
    expect(out).toContain("Free");
  });
});

// WCAG relative luminance
const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const contrast = (a: string, b: string) => {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high! + 0.05) / (low! + 0.05);
};

describe("text contrast", () => {
  it.each([
    ["body text", COLOR.dark, COLOR.white],
    ["secondary text", COLOR.muted, COLOR.white],
    ["links and the total", COLOR.navy, COLOR.white],
    ["buttons", COLOR.white, COLOR.navy],
    ["the WhatsApp button", COLOR.white, COLOR.whatsapp],
    ["gift wrap", COLOR["clay-dark"], COLOR.white],
    ["a saving", COLOR.sage, COLOR.white],
    ["a sage notice", COLOR.dark, COLOR["sage-soft"]],
    ["a link in a sage notice", COLOR.navy, COLOR["sage-soft"]],
    ["an amber notice", COLOR.dark, COLOR.amberSoft],
    ["a clay notice", COLOR.dark, COLOR["clay-soft"]],
    ["the footer's heading", COLOR.white, COLOR["navy-deep"]],
    ["the footer", COLOR.onDeep, COLOR["navy-deep"]],
    ["the footer's small print", COLOR.onDeepMuted, COLOR["navy-deep"]],
  ])("%s is readable", (_name, text, background) => {
    expect(contrast(text, background)).toBeGreaterThanOrEqual(4.5);
  });
});
