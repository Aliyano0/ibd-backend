/** The plain-text version of an email built by `layout` (spec 062 §4.1). Written for our own markup, not any HTML. */

const ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&#123;": "{",
  "&nbsp;": " ",
};

export function plainText(page: string): string {
  const text = page
    .replace(/<head>[\s\S]*?<\/head\s*>/, "")
    .replace(/<!--text-skip-->[\s\S]*?<!--\/text-skip-->/g, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<img[^>]*alt="([^"]*)"[^>]*>/g, "$1")
    // Spacing in the source means nothing; only the elements below start a new line
    .replace(/\s+/g, " ")
    // Prettier lays our markup out, so a closing tag may have space before its `>`
    .replace(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a\s*>/g, (_all, href: string, label: string) => {
      const shown = label.replace(/<[^>]*>/g, "").trim();
      return /^(tel|mailto):/.test(href) || shown === href ? shown : `${shown} (${href})`;
    })
    // Lines of their own: item details, a notice's title
    .replace(/<(span|strong) style="display:block[^>]*>(.*?)<\/\1\s*>/g, "\n$2\n")
    .replace(/<br ?\/?>|<\/?(p|h1|h2|div|tr)\b[^>]*>/g, "\n")
    .replace(/<\/td\s*>/g, " ")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|nbsp|#39|#123);/g, (entity) => ENTITIES[entity] ?? entity);

  return text
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
