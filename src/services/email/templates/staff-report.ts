/** The layout of the shop's monitoring emails: the single ops alert and the daily reports. */

import { heading, infoBox, layout, link, list, paragraph, sectionTitle } from "../components.js";
import { html, type SafeHtml } from "../html.js";
import { COLOR, FONT } from "../theme.js";

export interface ReportEmailSection {
  title: string;
  /** What the section's state is, in a word or two */
  state: string;
  tone: "ok" | "attention" | "unknown";
  summary: string;
  rows: ReadonlyArray<{ label: string; detail?: string | undefined }>;
}

const TONE = { ok: COLOR.sage, attention: COLOR["clay-dark"], unknown: COLOR.muted } as const;

const section = (part: ReportEmailSection): SafeHtml =>
  html`${sectionTitle(part.title)}
    <p
      style="margin:0 0 8px;font-family:${FONT.body};font-size:14px;line-height:1.6;color:${COLOR.dark};word-break:break-word;"
    >
      <strong style="color:${TONE[part.tone]};">${part.state}</strong> · ${part.summary}
    </p>
    ${
      part.rows.length
        ? list(
            part.rows.map(
              (row) =>
                html`<span style="font-size:13px;word-break:break-all;"
                  ><strong>${row.label}</strong>${row.detail ? html`: ${row.detail}` : ""}</span
                >`,
            ),
          )
        : ""
    }`;

export const reportEmailHtml = (report: {
  title: string;
  heading: string;
  intro: string;
  /** Shown on top when something needs a person */
  attention?: string | undefined;
  sections: readonly ReportEmailSection[];
  links?: ReadonlyArray<{ href: string; label: string }>;
}): string =>
  layout({
    audience: "staff",
    title: report.title,
    preheader: report.attention ?? report.intro,
    body: html`${heading(report.heading)}
    ${report.attention ? infoBox({ tone: "clay", body: report.attention }) : ""}
    ${paragraph(report.intro, { muted: true })} ${report.sections.map(section)}
    ${
      report.links?.length
        ? paragraph(
            html`${report.links.map((l, i) => html`${i ? " · " : ""}${link(l.href, l.label)}`)}`,
          )
        : ""
    }`,
  });

export const opsAlertHtml = (alert: {
  title: string;
  metric: string;
  details?: string[] | undefined;
  quietMinutes: number;
}): string =>
  layout({
    audience: "staff",
    title: alert.title,
    preheader: alert.details?.[0] ?? alert.title,
    body: html`${heading("Shop system alert")}
    ${infoBox({ tone: "clay", body: html`<strong>${alert.title}</strong>` })}
    ${alert.details?.length ? list(alert.details) : ""}
    ${paragraph(
      `Metric: ${alert.metric} (spec 041 §13). This alert repeats at most once every ${alert.quietMinutes} minutes; the event is also in the application log.`,
      { muted: true },
    )}`,
  });
