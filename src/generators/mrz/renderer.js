// Mock travel-document renderer for MRZ test images.
//
// Draws a data page whose MRZ band is set in OCR-B at the character pitch ICAO
// 9303 specifies, so the output can be fed to an MRZ recognition SDK. The
// renderer reports the zone it actually drew, and that rect — not a recomputed
// one — is what the ground truth marks, so the annotation cannot drift from the
// pixels.
//
// Everything decorative is driven by a seed derived from the record, so the
// same identity always draws the same document.

import { OCR_B_FONT } from "../shared/canvas.js";
import { hashSeed, makeRng } from "../shared/rng.js";

const MRZ_FORMAT_NOTES = {
  "Passport(TD3)": "ICAO 9303 · TD3 · 2 × 44",
  "ID Card(TD1)": "ICAO 9303 · TD1 · 3 × 30",
  "ID Card(TD2)": "ICAO 9303 · TD2 · 2 × 36",
  "Visa(A)": "ICAO 9303 · MRV-A · 2 × 44",
  "Visa(B)": "ICAO 9303 · MRV-B · 2 × 36"
};

const COUNTRY_BACKGROUNDS = {
  USA: { colors: ["#b22234", "#3c3b6e", "#ffffff"], pattern: "stripes" },
  CAN: { colors: ["#ff0000", "#ffffff"], pattern: "simple" },
  GBR: { colors: ["#012169", "#C8102E", "#ffffff"], pattern: "union" },
  FRA: { colors: ["#0055a4", "#ffffff", "#ef4135"], pattern: "vertical" },
  // Germany is encoded as 'D' in the MRZ (ICAO Doc 9303 exception); keep the ISO code as an alias.
  D: { colors: ["#000000", "#dd0000", "#ffce00"], pattern: "horizontal" },
  DEU: { colors: ["#000000", "#dd0000", "#ffce00"], pattern: "horizontal" },
  CHN: { colors: ["#de2910", "#ffde00"], pattern: "simple" },
  JPN: { colors: ["#bc002d", "#ffffff"], pattern: "simple" },
  AUS: { colors: ["#012169", "#ffffff"], pattern: "simple" },
  IND: { colors: ["#ff9933", "#ffffff", "#138808"], pattern: "horizontal" },
  BRA: { colors: ["#009739", "#fedd00"], pattern: "simple" },
  RUS: { colors: ["#ffffff", "#0039a6", "#d52b1e"], pattern: "horizontal" },
  MEX: { colors: ["#006847", "#ffffff", "#ce1126"], pattern: "vertical" },
  ESP: { colors: ["#c60b1e", "#ffc400"], pattern: "simple" },
  ITA: { colors: ["#009246", "#ffffff", "#ce2b37"], pattern: "vertical" },
  ZAF: { colors: ["#007a4d", "#ffb612", "#de3831"], pattern: "simple" },
  NLD: { colors: ["#ae1c28", "#ffffff", "#21468b"], pattern: "horizontal" },
  SWE: { colors: ["#006aa7", "#fecc00"], pattern: "simple" },
  ARG: { colors: ["#74acdf", "#ffffff", "#74acdf"], pattern: "horizontal" },
  BEL: { colors: ["#000000", "#fdda24", "#ef3340"], pattern: "vertical" },
  CHE: { colors: ["#da291c", "#ffffff"], pattern: "simple" }
};

function countryBackground(countryCode) {
  return COUNTRY_BACKGROUNDS[countryCode] || { colors: ["#e8f4f8", "#d4e9f2", "#c1dfe9"], pattern: "simple" };
}

function recordSeed(data) {
  return hashSeed([
    data.surname, data.givenNames, data.docNumber,
    data.countryCode, data.birthDate, data.sex
  ].join("|"));
}

function mixColor(a, b, t) {
  const parse = (hex) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const [r1, g1, b1] = parse(a);
  const [r2, g2, b2] = parse(b);
  const mix = (x, y) => Math.round(x + (y - x) * t);
  return `rgb(${mix(r1, r2)},${mix(g1, g2)},${mix(b1, b2)})`;
}

/* A studio headshot drawn from primitives: no photograph, no external file and
   no likeness of any person. The face is a function of the record, so the same
   identity always draws the same portrait. */
function drawDocumentPhoto(ctx, x, y, w, h, data, rng) {
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  const backdrop = ["#cbd5e1", "#dbeafe", "#e2e8f0", "#f1f5f9", "#dcfce7"][Math.floor(rng() * 5)];
  const gradient = ctx.createLinearGradient(x, y, x, y + h);
  gradient.addColorStop(0, backdrop);
  gradient.addColorStop(1, mixColor(backdrop, "#94a3b8", 0.45));
  ctx.fillStyle = gradient;
  ctx.fillRect(x, y, w, h);

  const skinTones = ["#f1c27d", "#e0ac69", "#c68642", "#8d5524", "#ffdbac", "#d9a066"];
  const hairTones = ["#1b1b1b", "#3b2f2f", "#6b4423", "#a0522d", "#808080", "#d4b483"];
  const skin = skinTones[Math.floor(rng() * skinTones.length)];
  const hair = hairTones[Math.floor(rng() * hairTones.length)];
  const female = String(data.sex || "").toUpperCase() === "F";

  const cx = x + w / 2;
  const headR = w * 0.24;
  const headCy = y + h * 0.36;

  /* Shoulders */
  ctx.fillStyle = ["#1e293b", "#334155", "#475569", "#0f172a"][Math.floor(rng() * 4)];
  ctx.beginPath();
  ctx.ellipse(cx, y + h * 1.02, w * 0.46, h * 0.34, 0, 0, Math.PI * 2);
  ctx.fill();

  /* Neck */
  ctx.fillStyle = mixColor(skin, "#000000", 0.12);
  ctx.fillRect(cx - headR * 0.38, headCy + headR * 0.7, headR * 0.76, h * 0.16);

  /* Hair behind the head */
  ctx.fillStyle = hair;
  ctx.beginPath();
  ctx.ellipse(cx, headCy - headR * 0.1, headR * (female ? 1.2 : 1.08), headR * (female ? 1.35 : 1.12), 0, 0, Math.PI * 2);
  ctx.fill();
  if (female) {
    ctx.fillRect(cx - headR * 1.18, headCy - headR * 0.1, headR * 0.34, headR * 2.1);
    ctx.fillRect(cx + headR * 0.84, headCy - headR * 0.1, headR * 0.34, headR * 2.1);
  }

  /* Head */
  ctx.fillStyle = skin;
  ctx.beginPath();
  ctx.ellipse(cx, headCy, headR * 0.92, headR * 1.12, 0, 0, Math.PI * 2);
  ctx.fill();

  /* Fringe */
  ctx.fillStyle = hair;
  ctx.beginPath();
  ctx.ellipse(cx, headCy - headR * 0.72, headR * 0.98, headR * 0.52, 0, Math.PI, Math.PI * 2);
  ctx.fill();

  /* Features */
  ctx.fillStyle = "#1f2937";
  const eyeY = headCy - headR * 0.06;
  ctx.beginPath();
  ctx.ellipse(cx - headR * 0.34, eyeY, headR * 0.09, headR * 0.06, 0, 0, Math.PI * 2);
  ctx.ellipse(cx + headR * 0.34, eyeY, headR * 0.09, headR * 0.06, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = mixColor(skin, "#000000", 0.45);
  ctx.lineWidth = Math.max(1, headR * 0.05);
  ctx.beginPath();
  ctx.moveTo(cx - headR * 0.1, headCy + headR * 0.1);
  ctx.lineTo(cx - headR * 0.16, headCy + headR * 0.38);
  ctx.lineTo(cx + headR * 0.02, headCy + headR * 0.4);
  ctx.stroke();

  ctx.strokeStyle = mixColor(skin, "#7f1d1d", 0.45);
  ctx.lineWidth = Math.max(1, headR * 0.07);
  ctx.beginPath();
  ctx.moveTo(cx - headR * 0.3, headCy + headR * 0.62);
  ctx.quadraticCurveTo(cx, headCy + headR * 0.78, cx + headR * 0.3, headCy + headR * 0.62);
  ctx.stroke();

  ctx.restore();
}

function drawSignature(ctx, x, baselineY, maxWidth, data, rng) {
  const key = String(data.surname || "") + String(data.givenNames || "");
  ctx.save();
  ctx.strokeStyle = "#1e293b";
  ctx.lineWidth = 1.6;
  ctx.lineCap = "round";
  ctx.beginPath();
  let cursor = x;
  ctx.moveTo(cursor, baselineY);
  for (let i = 0; i < key.length && cursor < x + maxWidth; i++) {
    const code = key.charCodeAt(i);
    const step = 6 + (code % 7);
    const lift = ((code >> 2) % 13) - 6;
    ctx.quadraticCurveTo(cursor + step / 2, baselineY - 4 - lift, cursor + step, baselineY - (code % 5));
    cursor += step;
  }
  ctx.stroke();
  ctx.restore();
  void rng;
}

function drawGuilloche(ctx, cx, cy, radius, color) {
  ctx.save();
  ctx.globalAlpha = 0.22;
  ctx.strokeStyle = color;
  ctx.lineWidth = 0.6;
  for (let ring = 0; ring < 6; ring++) {
    const r = radius * (0.35 + ring * 0.11);
    ctx.beginPath();
    for (let a = 0; a <= Math.PI * 2 + 0.01; a += 0.02) {
      const wobble = Math.sin(a * (6 + ring)) * radius * 0.035;
      const px = cx + Math.cos(a) * (r + wobble);
      const py = cy + Math.sin(a) * (r + wobble);
      if (a === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/* MRZ zone geometry — the single place it is decided, so the preview, the
   exported test images and the ground-truth quad cannot disagree.

   ICAO 9303 fixes the character pitch and the character height at 2.54 mm: the
   number of characters on a line decides how WIDE the zone is, not how far
   apart the characters sit. So the pitch here is the font's own advance and
   only the font SIZE adapts — shrinking just far enough that the longest line
   fits the zone. */
export function mrzLayout(canvas, lines, docMargin, docWidth) {
  const padding = 25;
  const lineHeight = 30;
  const x = docMargin + 50;
  const available = docWidth - 100;
  const ctx = canvas.getContext("2d");
  const longest = lines.reduce((a, b) => (b.length > a.length ? b : a), "");

  let fontSize = 20;
  ctx.font = `${fontSize}px "${OCR_B_FONT}", monospace`;
  const naturalWidth = ctx.measureText(longest).width;
  if (naturalWidth > available) {
    fontSize = Math.max(8, Math.floor((fontSize * available) / naturalWidth));
    ctx.font = `${fontSize}px "${OCR_B_FONT}", monospace`;
  }
  const textWidth = ctx.measureText(longest).width;

  const height = lines.length * lineHeight + padding * 2;
  const y = canvas.height - docMargin - height;
  const firstBaseline = y + padding;
  const lastBaseline = firstBaseline + (lines.length - 1) * lineHeight;

  return {
    x,
    y,
    w: textWidth,
    h: height,
    padding,
    lineHeight,
    fontSize,
    firstBaseline,
    /* The glyphs themselves, without the padding: the band a reader has to
       find is the text, and that is what the ground truth should mark. */
    textX: x,
    textY: Math.round(firstBaseline - fontSize * 0.8),
    textW: textWidth,
    textH: Math.round(lastBaseline + fontSize * 0.25 - (firstBaseline - fontSize * 0.8))
  };
}

function drawMrzBandHints(ctx, opts) {
  const { docMargin, docWidth, mrz, contentBottom, data, countryColor, formatNote, rng } = opts;
  const left = docMargin + 50;
  const right = docMargin + docWidth - 50;
  const dividerY = mrz.y - 16;
  const gap = dividerY - contentBottom;

  ctx.save();
  ctx.textAlign = "left";
  ctx.fillStyle = "#94a3b8";
  ctx.font = "bold 9px Arial";
  ctx.fillText("MACHINE READABLE ZONE", left, dividerY - 9);

  ctx.textAlign = "right";
  ctx.font = "9px Arial";
  ctx.fillText(formatNote, right, dividerY - 9);

  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(left, dividerY + 0.5);
  ctx.lineTo(right, dividerY + 0.5);
  ctx.stroke();

  if (gap >= 96) {
    ctx.textAlign = "left";
    ctx.fillStyle = "#94a3b8";
    ctx.font = "bold 9px Arial";
    ctx.fillText("HOLDER SIGNATURE", left, contentBottom + 26);

    const lineY = contentBottom + 62;
    ctx.strokeStyle = "#c3ccd6";
    ctx.beginPath();
    ctx.moveTo(left, lineY + 0.5);
    ctx.lineTo(left + 200, lineY + 0.5);
    ctx.stroke();

    drawSignature(ctx, left + 8, lineY - 4, 182, data, rng);
  }

  if (gap >= 150) {
    drawGuilloche(ctx, docMargin + docWidth * 0.64, contentBottom + gap * 0.46, Math.min(78, gap * 0.46), countryColor);
  }
  ctx.restore();
}

/* Draw a data page onto `canvas` and return the MRZ zone it drew. */
export function renderDocument(canvas, data) {
  const ctx = canvas.getContext("2d");
  const isPassport = data.docType === "Passport(TD3)";
  canvas.width = 900;
  canvas.height = isPassport ? 640 : 580;

  const rng = makeRng(recordSeed(data));

  function truncateText(text, font, maxWidth) {
    ctx.font = font;
    if (ctx.measureText(text).width <= maxWidth) return text;
    let truncated = text;
    while (ctx.measureText(`${truncated}...`).width > maxWidth && truncated.length > 0) {
      truncated = truncated.slice(0, -1);
    }
    return truncated + (truncated.length < text.length ? "..." : "");
  }

  const countryCode = String(data.countryCode || "").toUpperCase() || "USA";
  const bgConfig = countryBackground(countryCode);

  const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  const alpha = bgConfig.pattern === "simple" ? "30" : "40";
  bgConfig.colors.forEach((color, i) => {
    const pos = bgConfig.colors.length > 1 ? i / (bgConfig.colors.length - 1) : 0;
    gradient.addColorStop(pos, color + alpha);
  });
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  /* Decorative pattern — seeded, so a document redraws identically. */
  ctx.save();
  ctx.globalAlpha = 0.05;
  ctx.fillStyle = bgConfig.colors[0];
  for (let i = 0; i < 50; i++) {
    const x = rng() * canvas.width;
    const y = rng() * canvas.height;
    const size = rng() * 60 + 20;
    ctx.beginPath();
    ctx.arc(x, y, size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  const docMargin = 40;
  const docWidth = canvas.width - docMargin * 2;
  const docHeight = canvas.height - docMargin * 2;
  const cornerRadius = 15;

  ctx.shadowColor = "rgba(0, 0, 0, 0.2)";
  ctx.shadowBlur = 20;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = "#f8f9fa";
  ctx.beginPath();
  ctx.roundRect(docMargin, docMargin, docWidth, docHeight, cornerRadius);
  ctx.fill();

  /* Security pattern — guilloche-like wave lines. */
  ctx.save();
  ctx.globalAlpha = 0.04;
  ctx.strokeStyle = bgConfig.colors[0];
  ctx.lineWidth = 0.5;
  for (let y = docMargin; y < docMargin + docHeight; y += 8) {
    ctx.beginPath();
    ctx.moveTo(docMargin, y);
    for (let x = docMargin; x < docMargin + docWidth; x += 10) {
      ctx.lineTo(x, y + Math.sin((x - docMargin) * 0.05) * 3);
    }
    ctx.stroke();
  }
  ctx.restore();

  /* Microprinting. */
  ctx.save();
  ctx.globalAlpha = 0.015;
  ctx.fillStyle = bgConfig.colors[0];
  ctx.font = "4px Arial";
  for (let y = docMargin + 10; y < docMargin + docHeight - 10; y += 8) {
    for (let x = docMargin + 10; x < docMargin + docWidth - 10; x += 30) {
      ctx.fillText(countryCode, x, y);
    }
  }
  ctx.restore();

  /* Corner security elements. */
  ctx.save();
  ctx.globalAlpha = 0.05;
  ctx.strokeStyle = bgConfig.colors[0];
  ctx.lineWidth = 1;
  for (let i = 0; i < 5; i++) {
    ctx.strokeRect(docMargin + 10 + i * 3, docMargin + 10 + i * 3, 30 - i * 6, 30 - i * 6);
    ctx.strokeRect(docMargin + docWidth - 40 + i * 3, docMargin + 10 + i * 3, 30 - i * 6, 30 - i * 6);
  }
  ctx.restore();

  ctx.shadowColor = "transparent";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 0;

  ctx.strokeStyle = `${bgConfig.colors[0]}30`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(docMargin, docMargin, docWidth, docHeight, cornerRadius);
  ctx.stroke();

  const lines = String(data.mrzText || "").split("\n");

  /* The band is measured before the page is filled in: how much decoration fits
     above it depends on where it starts, and nothing drawn later may push it. */
  const mrz = mrzLayout(canvas, lines, docMargin, docWidth);

  const headerHeight = 60;
  const headerGradient = ctx.createLinearGradient(docMargin, docMargin, docMargin + docWidth, docMargin + headerHeight);
  headerGradient.addColorStop(0, "#1e293b");
  headerGradient.addColorStop(1, "#334155");
  ctx.fillStyle = headerGradient;
  ctx.beginPath();
  ctx.roundRect(docMargin, docMargin, docWidth, headerHeight, [cornerRadius, cornerRadius, 0, 0]);
  ctx.fill();

  ctx.fillStyle = "rgba(255, 255, 255, 0.2)";
  ctx.beginPath();
  ctx.arc(docMargin + 45, docMargin + 30, 22, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "white";
  ctx.font = "bold 16px Arial";
  ctx.textAlign = "center";
  ctx.fillText(countryCode, docMargin + 45, docMargin + 36);

  ctx.textAlign = "left";
  ctx.font = 'bold 24px "Arial"';
  let titleText = "VISA";
  if (data.docType === "ID Card(TD1)" || data.docType === "ID Card(TD2)") titleText = "IDENTIFICATION CARD";
  else if (data.docType === "Passport(TD3)") titleText = "PASSPORT";
  ctx.fillText(titleText, docMargin + 85, docMargin + 30);

  ctx.font = '11px "Arial"';
  ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
  ctx.fillText(countryCode, docMargin + 85, docMargin + 48);

  const contentStartY = docMargin + headerHeight + 25;
  const photoX = docMargin + 50;
  const photoY = contentStartY;
  const photoWidth = 140;
  const photoHeight = 180;

  drawDocumentPhoto(ctx, photoX, photoY, photoWidth, photoHeight, data, rng);

  ctx.strokeStyle = "#94a3b8";
  ctx.lineWidth = 2;
  ctx.strokeRect(photoX, photoY, photoWidth, photoHeight);

  ctx.textAlign = "left";
  const infoX = photoX + photoWidth + 40;
  const infoWidth = docWidth - (infoX - docMargin) - 50;
  const fieldGap = 28;
  let currentY = contentStartY;

  function label(text, x, y) {
    ctx.font = '10px "Arial"';
    ctx.fillStyle = "#64748b";
    ctx.fillText(text, x, y);
  }
  function value(text, x, y, font = 'bold 16px "Arial"') {
    ctx.font = font;
    ctx.fillStyle = "#1e293b";
    ctx.fillText(text, x, y + 16);
  }

  label("SURNAME", infoX, currentY);
  value(truncateText(data.surname, 'bold 16px "Arial"', infoWidth), infoX, currentY);
  currentY += fieldGap;

  label("GIVEN NAMES", infoX, currentY);
  value(truncateText(data.givenNames, 'bold 16px "Arial"', infoWidth), infoX, currentY);
  currentY += fieldGap;

  label("NATIONALITY", infoX, currentY);
  value(data.nationality, infoX, currentY);
  currentY += fieldGap;

  const birthYY = Number.parseInt(String(data.birthDate).slice(0, 2), 10);
  const birthFullYear = birthYY > 50 ? `19${String(data.birthDate).slice(0, 2)}` : `20${String(data.birthDate).slice(0, 2)}`;
  label("DATE OF BIRTH", infoX, currentY);
  value(`${String(data.birthDate).slice(4, 6)}.${String(data.birthDate).slice(2, 4)}.${birthFullYear}`, infoX, currentY);
  currentY += fieldGap;

  label("SEX", infoX, currentY);
  value(data.sex, infoX, currentY);

  currentY = contentStartY;
  const infoX2 = infoX + infoWidth / 2;

  let docNumLabel = "PASSPORT NO.";
  if (data.docType === "ID Card(TD1)" || data.docType === "ID Card(TD2)") docNumLabel = "DOCUMENT NO.";
  else if (data.docType !== "Passport(TD3)") docNumLabel = "VISA NO.";
  label(docNumLabel, infoX2, currentY);
  value(truncateText(data.docNumber, 'bold 16px "Arial"', infoWidth / 2 - 10), infoX2, currentY);
  currentY += fieldGap;

  const expiryYY = Number.parseInt(String(data.expiryDate).slice(0, 2), 10);
  const expiryFullYear = expiryYY > 50 ? 1900 + expiryYY : 2000 + expiryYY;
  label("DATE OF ISSUE", infoX2, currentY);
  value(`${String(data.expiryDate).slice(4, 6)}.${String(data.expiryDate).slice(2, 4)}.${expiryFullYear - 10}`, infoX2, currentY);
  currentY += fieldGap;

  const expiryYearDisplay = expiryYY > 50 ? `19${String(data.expiryDate).slice(0, 2)}` : `20${String(data.expiryDate).slice(0, 2)}`;
  label("DATE OF EXPIRY", infoX2, currentY);
  value(`${String(data.expiryDate).slice(4, 6)}.${String(data.expiryDate).slice(2, 4)}.${expiryYearDisplay}`, infoX2, currentY);
  currentY += fieldGap;

  label("AUTHORITY", infoX2, currentY);
  value(countryCode, infoX2, currentY);

  drawMrzBandHints(ctx, {
    mrz,
    docMargin,
    docWidth,
    contentBottom: photoY + photoHeight,
    data,
    countryColor: bgConfig.colors[0],
    formatNote: MRZ_FORMAT_NOTES[data.docType] || "ICAO 9303",
    rng
  });

  ctx.fillStyle = "#000000";
  ctx.font = `${mrz.fontSize}px "${OCR_B_FONT}", monospace`;
  ctx.textAlign = "left";
  lines.forEach((line, index) => {
    ctx.fillText(line, mrz.x, mrz.firstBaseline + index * mrz.lineHeight);
  });

  ctx.save();
  ctx.globalAlpha = 0.08;
  ctx.font = "bold 80px Arial";
  ctx.fillStyle = "#ef4444";
  ctx.textAlign = "center";
  ctx.translate(canvas.width / 2, canvas.height / 2 - 50);
  ctx.rotate(-Math.PI / 6);
  ctx.fillText("SPECIMEN", 0, 0);
  ctx.restore();

  /* The layout is handed back so the engine can record the zone the renderer
     actually drew as the ground-truth quad, instead of recomputing it. */
  return { mrz };
}
