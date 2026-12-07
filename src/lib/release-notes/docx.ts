/**
 * Builds the release-notes .docx from a ReleaseNotesContent.
 *
 * The file is made from template/release-notes.docx (the client's own layout: cover, styles, fonts, header and footer images, the two tables).
 * The template holds tokens ({{COVER_TITLE}}, {{DATE}}, ...) and ONE sample row per table; this module replaces the tokens, repeats the
 * sample row per feature / alignment point and zips the result. No layout is built in code, so the look cannot drift from the template.
 * Every inserted value is XML-escaped (including "{", so a value can never form a template token).
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import { formatReleaseDate, NO_ALIGNMENT_TEXT, type ReleaseNotesContent } from "./model";

const TEMPLATE_PATH = path.join(process.cwd(), "src", "lib", "release-notes", "template", "release-notes.docx");

let templateCache: Buffer | null = null;

export async function loadTemplate(): Promise<Buffer> {
  if (!templateCache) templateCache = await fs.readFile(TEMPLATE_PATH);
  return templateCache;
}

/** XML text escape; "{" too, so user text never matches a template token. */
export function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\{/g, "&#123;");
}

const TOKEN_LEFT = /\{\{[A-Z_]+\}\}/;

function replaceAll(xml: string, token: string, value: string): string {
  return xml.split(token).join(value);
}

/** The element (from its opening tag before `at` to its closing tag after it) that contains `token`. */
function elementAround(xml: string, token: string, open: string, close: string): { start: number; end: number } {
  const at = xml.indexOf(token);
  if (at < 0) throw new Error(`Template token ${token} not found`);
  const start = xml.lastIndexOf(open, at);
  const end = xml.indexOf(close, at);
  if (start < 0 || end < 0) throw new Error(`Template element around ${token} not found`);
  return { start, end: end + close.length };
}

/** Repeat the one sample element that holds `token` (a paragraph or a table row), once per value; an empty list removes it. */
function repeat(xml: string, token: string, open: string, close: string, make: (sample: string) => string[]): string {
  const { start, end } = elementAround(xml, token, open, close);
  return xml.slice(0, start) + make(xml.slice(start, end)).join("") + xml.slice(end);
}

const STRONG_RUN = (token: string) => new RegExp(`<w:r><w:rPr><w:rStyle w:val="Strong"/></w:rPr><w:t>${token}</w:t></w:r>`);

/** Alternate rows get a very light fill (the template row carries {{ROW_SHD}} in each cell). */
const BAND = '<w:shd w:val="clear" w:color="auto" w:fill="F5F9FB"/>';

function tableRows(xml: string, keyToken: string, titleToken: string, textToken: string, rows: Array<{ key: string; title: string; text: string }>): string {
  return repeat(xml, keyToken, "<w:tr>", "</w:tr>", (sample) =>
    rows.map((r, i) => {
      let row = replaceAll(sample, "{{ROW_SHD}}", i % 2 === 1 ? BAND : "");
      row = replaceAll(row, keyToken, esc(r.key));
      if (r.title) {
        row = replaceAll(row, titleToken, `${esc(r.title)}${/[.:!?]$/.test(r.title) ? "" : ":"}`);
        row = replaceAll(row, textToken, r.text ? ` ${esc(r.text)}` : "");
      } else {
        row = row.replace(STRONG_RUN(titleToken), "");
        row = replaceAll(row, textToken, esc(r.text));
      }
      return row;
    })
  );
}

const isoNoMs = (d: Date): string => d.toISOString().replace(/\.\d{3}Z$/, "Z");

export async function buildReleaseNotesDocx(content: ReleaseNotesContent, opts: { now?: Date; template?: Buffer } = {}): Promise<Buffer> {
  const zip = await JSZip.loadAsync(opts.template ?? (await loadTemplate()));
  const docFile = zip.file("word/document.xml");
  const coreFile = zip.file("docProps/core.xml");
  if (!docFile || !coreFile) throw new Error("The release-notes template is not a valid .docx");

  let xml = await docFile.async("string");
  xml = replaceAll(xml, "{{COVER_TITLE}}", esc(content.coverTitle));
  xml = replaceAll(xml, "{{ANDROID}}", esc(content.androidVersion));
  xml = replaceAll(xml, "{{IOS}}", esc(content.iosVersion));
  xml = replaceAll(xml, "{{DATE}}", esc(formatReleaseDate(content.releaseDate)));
  xml = replaceAll(xml, "{{COMPANY}}", esc(content.companyName));

  xml = repeat(xml, "{{OVERVIEW}}", "<w:p>", "</w:p>", (sample) => content.overview.map((p) => replaceAll(sample, "{{OVERVIEW}}", esc(p))));
  xml = tableRows(
    xml,
    "{{F_KEY}}",
    "{{F_TITLE}}",
    "{{F_DESC}}",
    content.features.length ? content.features.map((f) => ({ key: f.key, title: f.title, text: f.description })) : [{ key: "-", title: "", text: "No features in this release." }]
  );
  xml = tableRows(
    xml,
    "{{A_KEY}}",
    "{{A_TITLE}}",
    "{{A_TEXT}}",
    content.alignment.length ? content.alignment.map((a) => ({ key: a.key, title: a.title, text: a.text })) : [{ key: "-", title: "", text: NO_ALIGNMENT_TEXT }]
  );
  if (TOKEN_LEFT.test(xml)) throw new Error(`Unfilled template token ${TOKEN_LEFT.exec(xml)![0]}`);
  zip.file("word/document.xml", xml);

  const core = (await coreFile.async("string")).split("{{CREATED}}").join(isoNoMs(opts.now ?? new Date()));
  zip.file("docProps/core.xml", core);

  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE", compressionOptions: { level: 6 } });
}
