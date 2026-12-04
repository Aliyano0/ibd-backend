/**
 * Escaping by default (spec 062 §4.2): every value put into `html\`…\`` is escaped. Only what `html` itself built is
 * passed through, and a plain string is not mistaken for it.
 */

class Markup {
  readonly #value: string;
  constructor(value: string) {
    this.#value = value;
  }
  toString(): string {
    return this.#value;
  }
}

export type SafeHtml = Markup;

export type HtmlValue =
  string | number | SafeHtml | null | undefined | false | readonly HtmlValue[];

/** `{` is escaped as well, so a customer's text can never be read as a Brevo template placeholder */
export const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\{/g, "&#123;");

const render = (value: HtmlValue): string => {
  if (value === null || value === undefined || value === false) return "";
  if (value instanceof Markup) return value.toString();
  if (typeof value === "string" || typeof value === "number") return escapeHtml(String(value));
  return value.map(render).join("");
};

export function html(strings: TemplateStringsArray, ...values: HtmlValue[]): SafeHtml {
  return new Markup(
    strings.reduce((out, part, i) => out + part + (i < values.length ? render(values[i]) : ""), ""),
  );
}

/** Text with its line breaks kept */
export const multiline = (value: string): SafeHtml => {
  const lines = value.split(/\r?\n/);
  return html`${lines.map((line, i) => (i === 0 ? html`${line}` : html`<br />${line}`))}`;
};

/** Only web, mail and phone addresses may become links */
export const safeUrl = (url: string): string =>
  /^(https?:\/\/|mailto:|tel:)\S+$/i.test(url) ? url : "#";
