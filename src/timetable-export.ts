import { DAYS } from "../shared/programme.ts";
import { canvasJpeg, download, h } from "./util.ts";

export type TimetableRow = { grade: number; subject: string; times: string[] };

async function draw(rows: TimetableRow[], title: string) {
  await document.fonts.ready;
  const first = 330, col = 180, rowH = 46, top = 130, pad = 30;
  const width = pad * 2 + first + col * 7;
  const height = top + rowH * (rows.length + 1) + pad;
  const canvas = h("canvas", { width, height });
  const c = canvas.getContext("2d")!;
  const text = (s: string, x: number, y: number, font: string, color: string, max?: number) => {
    c.font = `${font} 'Atkinson Hyperlegible', sans-serif`;
    c.fillStyle = color;
    c.fillText(s, x, y, max);
  };
  c.fillStyle = "#fff";
  c.fillRect(0, 0, width, height);
  c.fillStyle = "#0f4d3a";
  c.fillRect(0, 0, width, 100);
  c.fillStyle = "#f2a900";
  c.fillRect(0, 100, width, 8);
  text("WE CARE Extra Classes", pad, 45, "bold 34px", "#fff");
  text(title, pad, 80, "22px", "#f2a900");
  DAYS.forEach((d, i) => text(d, pad + first + col * i, top + 30, "bold 20px", "#14231c"));
  rows.forEach((r, n) => {
    const y = top + rowH * (n + 1);
    c.fillStyle = n % 2 ? "#fff" : "#f6f4ee";
    c.fillRect(pad / 2, y, width - pad, rowH);
    text(`Gr ${r.grade} ${r.subject}`, pad, y + 30, "bold 19px", "#14231c", first - 15);
    r.times.forEach((t, i) => text(t || "—", pad + first + col * i, y + 30, "19px", t ? "#14231c" : "#55665d", col - 12));
  });
  return canvas;
}

export async function exportTimetable(kind: "pdf" | "jpg", rows: TimetableRow[], title: string) {
  const canvas = await draw(rows, title);
  const name = `we-care-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  if (kind === "jpg") return download(await canvasJpeg(canvas), `${name}.jpg`);
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const scale = Math.min(277 / canvas.width, 190 / canvas.height);
  pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 10, 10, canvas.width * scale, canvas.height * scale);
  download(pdf.output("blob"), `${name}.pdf`);
}
