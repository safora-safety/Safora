import crypto from "crypto";

// Zero-dependency pure-TypeScript minimal valid PDF 1.4 generator (ADM-4)

export interface EvidencePdfAlert {
  id: number;
  status: string;
  source?: string | null;
  latitude: number;
  longitude: number;
  batteryPercentage?: number | null;
  audioUrl?: string | null;
  isFalseAlarm?: boolean;
  createdAt: string;
  resolvedAt?: string | null;
}

export interface EvidencePdfDelivery {
  tier: number;
  channel: string;
  status: string;
  sentAt?: string | null;
  ackedAt?: string | null;
}

export interface EvidencePdfEvent {
  eventType: string;
  actorName?: string | null;
  note?: string | null;
  createdAt: string;
}

export interface EvidencePdfBreadcrumb {
  lat: number;
  lng: number;
  battery?: number | null;
  recordedAt: string;
}

export interface EvidencePdfInput {
  disclaimer: string;
  generatedAt: string;
  sha256Checksum: string;
  packet: {
    alert: EvidencePdfAlert;
    deliveries: EvidencePdfDelivery[];
    timeline: EvidencePdfEvent[];
    breadcrumbs: EvidencePdfBreadcrumb[];
    breadcrumbsTruncated?: boolean;
  };
}

interface PdfLine {
  text: string;
  bold?: boolean;
  size?: number;
  gapBefore?: number;
}

/**
 * Deterministic SHA-256 hex digest of the canonical packet JSON.
 */
export function computePacketSha256(packet: unknown): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(packet), "utf8")
    .digest("hex");
}

function toPdfAscii(input: string): string {
  return input
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, "...")
    .replace(/\r?\n/g, " ")
    // Replace non-printable ASCII and non-ASCII with safe placeholder
    // eslint-disable-next-line no-control-regex
    .replace(/[^\x20-\x7E]/g, "?");
}

function escapePdfText(input: string): string {
  return toPdfAscii(input)
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

function wrapLine(text: string, maxChars: number): string[] {
  const clean = toPdfAscii(text).trim();
  if (!clean) return [""];
  if (clean.length <= maxChars) return [clean];

  const words = clean.split(/\s+/);
  const out: string[] = [];
  let current = "";

  for (const word of words) {
    if (word.length > maxChars) {
      if (current) {
        out.push(current);
        current = "";
      }
      for (let i = 0; i < word.length; i += maxChars) {
        out.push(word.slice(i, i + maxChars));
      }
      continue;
    }
    const candidate = current ? `${current} ${word}` : word;
    if (candidate.length <= maxChars) {
      current = candidate;
    } else {
      out.push(current);
      current = word;
    }
  }
  if (current) out.push(current);
  return out;
}

function buildDossierLines(input: EvidencePdfInput): PdfLine[] {
  const { disclaimer, generatedAt, sha256Checksum, packet } = input;
  const { alert, deliveries, timeline, breadcrumbs, breadcrumbsTruncated } =
    packet;

  const lines: PdfLine[] = [];
  const pushWrapped = (
    text: string,
    opts: { bold?: boolean; size?: number; gapBefore?: number } = {},
  ) => {
    const size = opts.size ?? 9.5;
    const maxChars = Math.max(48, Math.floor(495 / (size * 0.56)));
    const wrapped = wrapLine(text, maxChars);
    wrapped.forEach((segment, idx) => {
      lines.push({
        text: segment,
        bold: opts.bold,
        size,
        gapBefore: idx === 0 ? opts.gapBefore : 0,
      });
    });
  };

  pushWrapped(`SAFORA SOS Evidence Dossier - Alert #${alert.id}`, {
    bold: true,
    size: 14,
  });
  pushWrapped(disclaimer, { bold: true, size: 10, gapBefore: 4 });
  pushWrapped(`Generated At (UTC): ${generatedAt}`, { size: 9, gapBefore: 2 });
  pushWrapped(`Packet SHA-256: ${sha256Checksum}`, { size: 8.5, gapBefore: 2 });

  pushWrapped("1. Alert Summary", { bold: true, size: 11, gapBefore: 10 });
  pushWrapped(`Alert ID: ${alert.id}`);
  pushWrapped(`Status: ${alert.status} | False Alarm: ${alert.isFalseAlarm ? "Yes" : "No"}`);
  pushWrapped(`Source: ${alert.source || "manual"}`);
  pushWrapped(
    `Coordinates: ${Number(alert.latitude).toFixed(6)}, ${Number(alert.longitude).toFixed(6)}`,
  );
  pushWrapped(
    `Battery: ${alert.batteryPercentage != null ? `${alert.batteryPercentage}%` : "N/A"}`,
  );
  pushWrapped(`Created At: ${alert.createdAt}`);
  pushWrapped(`Resolved At: ${alert.resolvedAt || "Unresolved"}`);
  if (alert.audioUrl) {
    pushWrapped(`Audio Evidence URL: ${alert.audioUrl}`, { size: 8.5 });
  }

  pushWrapped(`2. Alert Deliveries (${deliveries.length})`, {
    bold: true,
    size: 11,
    gapBefore: 10,
  });
  if (deliveries.length === 0) {
    pushWrapped("No delivery records found.");
  } else {
    for (const d of deliveries) {
      pushWrapped(
        `Tier ${d.tier} | ${d.channel.toUpperCase()} | Status: ${d.status} | Sent: ${d.sentAt || "-"} | Acked: ${d.ackedAt || "-"}`,
        { size: 8.5 },
      );
    }
  }

  pushWrapped(`3. Dispatch Timeline (${timeline.length})`, {
    bold: true,
    size: 11,
    gapBefore: 10,
  });
  if (timeline.length === 0) {
    pushWrapped("No dispatch timeline events recorded.");
  } else {
    for (const ev of timeline) {
      const actor = ev.actorName ? ` (${ev.actorName})` : "";
      pushWrapped(
        `[${ev.createdAt}] ${ev.eventType}${actor}: ${ev.note || "-"}`,
        { size: 8.5 },
      );
    }
  }

  pushWrapped(
    `4. Location Breadcrumbs (Included: ${breadcrumbs.length}${breadcrumbsTruncated ? ", truncated to latest 500" : ""})`,
    { bold: true, size: 11, gapBefore: 10 },
  );
  if (breadcrumbs.length === 0) {
    pushWrapped("No breadcrumbs attached to this alert.");
  } else {
    const MAX_SAMPLE = 40;
    const sample =
      breadcrumbs.length <= MAX_SAMPLE
        ? breadcrumbs
        : [
            ...breadcrumbs.slice(0, 10),
            null,
            ...breadcrumbs.slice(breadcrumbs.length - 30),
          ];
    for (const b of sample) {
      if (b === null) {
        pushWrapped(
          `... ${breadcrumbs.length - 40} intermediate breadcrumb(s) omitted in PDF summary; full list is in JSON packet ...`,
          { size: 8 },
        );
      } else {
        pushWrapped(
          `${b.recordedAt} | ${Number(b.lat).toFixed(6)}, ${Number(b.lng).toFixed(6)} | Battery: ${b.battery != null ? `${b.battery}%` : "-"}`,
          { size: 8 },
        );
      }
    }
  }

  return lines;
}

/**
 * Generates a valid, multipage-safe PDF 1.4 dossier Buffer using Helvetica Type1 fonts.
 */
export function generateEvidencePdf(input: EvidencePdfInput): Buffer {
  const PAGE_W = 595; // A4 width in pt
  const PAGE_H = 842; // A4 height in pt
  const MARGIN_X = 48;
  const TOP_Y = 794;
  const BOTTOM_Y = 52;

  const lines = buildDossierLines(input);
  const pages: Array<Array<{ y: number; line: PdfLine }>> = [];
  let currentPage: Array<{ y: number; line: PdfLine }> = [];
  let y = TOP_Y;

  for (const line of lines) {
    const size = line.size ?? 9.5;
    const step = size * 1.38;
    const gap = line.gapBefore ?? 0;
    if (y - gap - step < BOTTOM_Y && currentPage.length > 0) {
      pages.push(currentPage);
      currentPage = [];
      y = TOP_Y;
    } else if (currentPage.length > 0) {
      y -= gap;
    }
    currentPage.push({ y, line });
    y -= step;
  }
  if (currentPage.length > 0 || pages.length === 0) {
    pages.push(currentPage);
  }

  // Object numbering:
  // 1: Catalog
  // 2: Pages
  // 3: Font Helvetica (/F1)
  // 4: Font Helvetica-Bold (/F2)
  // For each page i: (5 + 2*i) = Page, (6 + 2*i) = Content stream
  const objects: string[] = [];
  const pageObjNums: number[] = [];

  for (let i = 0; i < pages.length; i++) {
    pageObjNums.push(5 + i * 2);
  }

  objects.push(`1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n`);
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(" ")}] /Count ${pages.length} >>\nendobj\n`,
  );
  objects.push(
    `3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n`,
  );
  objects.push(
    `4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n`,
  );

  for (let i = 0; i < pages.length; i++) {
    const pageNum = 5 + i * 2;
    const contentNum = 6 + i * 2;
    const commands: string[] = [];
    for (const item of pages[i]) {
      const fontRef = item.line.bold ? "/F2" : "/F1";
      const size = (item.line.size ?? 9.5).toFixed(1);
      commands.push(
        `BT ${fontRef} ${size} Tf ${MARGIN_X} ${item.y.toFixed(1)} Td (${escapePdfText(item.line.text)}) Tj ET`,
      );
    }
    // Footer with page number and non-certified notice
    commands.push(
      `BT /F1 7.5 Tf ${MARGIN_X} 28 Td (${escapePdfText(`Safora SOS Dossier | Not certified evidence | Page ${i + 1} of ${pages.length}`)}) Tj ET`,
    );
    const streamBody = commands.join("\n") + "\n";
    const streamLen = Buffer.byteLength(streamBody, "latin1");

    objects.push(
      `${pageNum} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentNum} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${contentNum} 0 obj\n<< /Length ${streamLen} >>\nstream\n${streamBody}endstream\nendobj\n`,
    );
  }

  let pdf = "%PDF-1.4\n%\xE2\xE3\xCF\xD3\n";
  const offsets: number[] = [0]; // index 0 unused (object 0 is free)

  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += obj;
  }

  const xrefOffset = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, "latin1");
}
