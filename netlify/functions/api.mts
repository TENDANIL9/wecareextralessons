import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import type { Config, Context } from "@netlify/functions";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { attendance, groupLinks, learners, notices, payments, posters, resources, slots, staff } from "../../db/schema.js";
import { FILE_TYPES, GRADES, groupOpenTo, GROUPS, LESSON, MATERIALS, MAX_UPLOAD, meetingService, OWNER_LOGGED_OUT, PAY_MONTHS, subjectsFor } from "../../shared/programme.js";

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
const bad = (message: string) => new HttpError(400, message);

const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });

const files = () => getStore({ name: "uploads", consistency: "strong" });

type Editor = { email: string; owner: boolean };
type Learner = { name: string; grade: number; subjects: string[] };
type Visitor = { editor: Editor | null; learners: Learner[] };

/**
 * People who are always coordinators, without anyone registering them.
 * Stored as SHA-256 hashes of their lowercase emails because this repository is public.
 */
const PERMANENT_COORDINATORS = new Set([
  "c38e185020f8605110ed2ab7192da615e25a0de61ad636408d0372ba571262bf",
  "c2f2c6fd281567a96aabc9ec2202ea3d41542d1600043418007f484c9bbba70f",
  "09b548addd975eb059a34717395a9dbfebf6f309a52e9f4009e9c66966f22080",
]);
const isPermanent = (email: string) => PERMANENT_COORDINATORS.has(createHash("sha256").update(email).digest("hex"));

/**
 * The confirmed email of the visitor's login, or null. Identity itself checks the login, so it cannot be forged.
 * The library's getUser() is not used here: inside a function it sends Netlify's admin token instead of the visitor's,
 * so it never reports whether the email is confirmed.
 */
async function confirmedEmail(context: Context): Promise<string | null> {
  const token = context.cookies.get("nf_jwt");
  const site = process.env.URL;
  if (!token || !site) return null;
  const url = new URL("/.netlify/identity/user", site);
  // A redirect from http to https would drop the login.
  if (url.hostname !== "localhost") url.protocol = "https:";
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
  if (res.status >= 500) throw new Error(`Identity answered ${res.status}`);
  if (!res.ok) return null; // expired or invalid login
  const user = (await res.json()) as { email?: string; confirmed_at?: string };
  return user.email && user.confirmed_at ? user.email.toLowerCase() : null;
}

/** Works out who is asking. Checked on every request, so removing someone takes effect immediately. */
async function currentVisitor(context: Context): Promise<Visitor> {
  // The owner signs in through Netlify, which has no sign-out of its own, so this site remembers that they logged out.
  if (context.user && !context.cookies.get(OWNER_LOGGED_OUT))
    return { editor: { email: context.user.email ?? "Site owner", owner: true }, learners: [] };
  const email = await confirmedEmail(context);
  if (!email) return { editor: null, learners: [] };
  const [[row], enrolled] = await Promise.all([
    db.select().from(staff).where(eq(staff.email, email)),
    db
      .select({ name: learners.name, grade: learners.grade, subjects: learners.subjects })
      .from(learners)
      .where(eq(learners.email, email))
      .orderBy(asc(learners.name)),
  ]);
  const permanent = isPermanent(email);
  // Adds them to the coordinators list the first time they log in.
  if (permanent && !row) await db.insert(staff).values({ email }).onConflictDoNothing();
  return { editor: row || permanent ? { email, owner: false } : null, learners: enrolled };
}

const mayOpenResource = (who: Visitor, r: { grade: number; subject: string }) =>
  !!who.editor || who.learners.some((l) => l.grade === r.grade && l.subjects.includes(r.subject));

function mayOpenGroup(who: Visitor, key: string): boolean {
  if (who.editor) return true;
  const group = GROUPS.find((g) => g.key === key);
  return !!group && who.learners.length > 0 && groupOpenTo(group, who.learners.map((l) => l.grade));
}

// ---- input checks ----
function str(value: unknown, label: string, max: number): string {
  const s = typeof value === "string" ? value.trim() : "";
  if (!s) throw bad(`${label} is required.`);
  if (s.length > max) throw bad(`${label} is too long (maximum ${max} characters).`);
  return s;
}
function grade(value: unknown): number {
  const g = Number(value);
  if (!GRADES.includes(g)) throw bad("Choose a grade from 8 to 12.");
  return g;
}
function subject(value: unknown, g: number): string {
  if (typeof value !== "string" || !subjectsFor(g).includes(value)) throw bad(`That subject is not offered in Grade ${g}.`);
  return value;
}
function rowId(value: unknown): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 2147483647) throw bad("Invalid item.");
  return n;
}
function httpsUrl(value: unknown): URL {
  try {
    const url = new URL(str(value, "Link", 1000));
    if (url.protocol === "https:") return url;
  } catch (e) {
    if (e instanceof HttpError) throw e;
  }
  throw bad("Links must start with https://");
}
function isoDate(value: unknown): string {
  const s = String(value);
  const d = new Date(`${s}T00:00:00Z`);
  if (!/^20\d\d-\d\d-\d\d$/.test(s) || isNaN(+d) || d.toISOString().slice(0, 10) !== s) throw bad("Choose a valid date.");
  return s;
}
function emailAddress(value: unknown): string {
  const email = str(value, "Email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad("Enter a valid email address.");
  return email;
}
function payMonth(value: unknown): number {
  const m = Number(value);
  if (!Number.isInteger(m) || m < 1 || m > PAY_MONTHS.length) throw bad("Choose a month from January to November.");
  return m;
}
function learnerDetails(b: { name?: unknown; email?: unknown; grade?: unknown; subjects?: unknown }) {
  const g = grade(b.grade);
  if (!Array.isArray(b.subjects) || !b.subjects.length) throw bad("Choose at least one subject.");
  const subjects = [...new Set(b.subjects.map((s) => subject(s, g)))];
  return { name: str(b.name, "Name", 120), email: emailAddress(b.email), grade: g, subjects };
}
async function body(req: Request): Promise<Record<string, unknown>> {
  const data = await req.json().catch(() => null);
  if (!data || typeof data !== "object") throw bad("Invalid request.");
  return data;
}

/** Which file types each kind of upload accepts, and how to say so. */
const ACCEPTS = {
  poster: { exts: ["jpg", "png", "webp"], help: "Choose a JPG, PNG or WebP image." },
  proof: { exts: ["pdf", "jpg", "png", "webp"], help: "Choose a PDF, JPG, PNG or WebP file." },
  material: { exts: Object.values(FILE_TYPES), help: "Choose a PDF, Word, JPG, PNG or WebP file." },
};
type Upload = keyof typeof ACCEPTS;

const saveFile = async (req: Request, use: Upload) =>
  storeFile(req.headers.get("content-type") ?? "", await req.arrayBuffer(), use);

async function storeFile(type: string, data: ArrayBuffer, use: Upload): Promise<string> {
  const ext = Object.hasOwn(FILE_TYPES, type) ? FILE_TYPES[type] : null;
  if (!ext || !ACCEPTS[use].exts.includes(ext)) throw bad(ACCEPTS[use].help);
  if (!data.byteLength) throw bad("That file is empty.");
  if (data.byteLength > MAX_UPLOAD) throw new HttpError(413, "Files can be up to 4 MB. For larger files, add a Google Drive link.");
  const key = `${crypto.randomUUID()}.${ext}`;
  await files().set(key, data);
  return key;
}

/** Runs a database write that refers to a new file, and discards the file if the write fails. */
async function keepingFile<T>(fileKey: string | null, write: () => Promise<T>): Promise<T> {
  try {
    return await write();
  } catch (e) {
    if (fileKey) await files().delete(fileKey);
    throw e;
  }
}

/** Names a download after its title, with a plain version for older browsers. */
function attachment(name: string): string {
  const safe = name.replace(/[\\/:*?"<>|\p{Cc}]/gu, "-");
  const encoded = encodeURIComponent(safe).replace(/['()]/g, (c) => `%${c.charCodeAt(0).toString(16)}`);
  return `attachment; filename="${safe.replace(/[^\x20-\x7e]|%/g, "-")}"; filename*=UTF-8''${encoded}`;
}

/** Posters are public, resources follow the learner's subjects, and proof of payment is for coordinators. */
async function serveFile(key: string, asDownload: boolean, context: Context): Promise<Response> {
  const missing = new HttpError(404, "File not found, or you do not have access to it. Try logging in first.");
  const type = Object.keys(FILE_TYPES).find((t) => key.endsWith(`.${FILE_TYPES[t]}`));
  if (!type || !/^[0-9a-f-]{36}\.\w+$/.test(key)) throw missing;
  const [poster] = await db.select().from(posters).where(eq(posters.fileKey, key));
  let title = "file";
  if (!poster) {
    const who = await currentVisitor(context);
    const [resource] = await db.select().from(resources).where(eq(resources.fileKey, key));
    const allowed = resource ? mayOpenResource(who, resource) : !!who.editor;
    if (!allowed) throw missing;
    if (resource) title = resource.title;
  }
  const data = await files().get(key, { type: "stream" });
  if (!data) throw missing;
  return new Response(data, {
    headers: {
      "Content-Type": type,
      "X-Content-Type-Options": "nosniff",
      ...(asDownload && { "Content-Disposition": attachment(`${title}.${FILE_TYPES[type]}`) }),
      "Cache-Control": poster ? "public, max-age=3600" : "private, no-store",
    },
  });
}

async function route(req: Request, context: Context): Promise<Response> {
  const url = new URL(req.url);
  const [area, id, part] = url.pathname.replace(/^\/api\//, "").split("/");
  const q = url.searchParams;
  const action = `${req.method} ${area}`;

  if (action === "GET files") return serveFile(id ?? "", q.has("download"), context);

  if (action === "GET site") {
    const [who, noticeRows, posterRows, slotRows, linkRows, resourceRows] = await Promise.all([
      currentVisitor(context),
      db.select().from(notices).orderBy(desc(notices.id)).limit(50),
      db.select().from(posters).orderBy(desc(posters.id)),
      db.select().from(slots),
      db.select().from(groupLinks),
      db.select().from(resources).orderBy(desc(resources.id)),
    ]);
    return json({
      editor: who.editor,
      learners: who.learners,
      notices: noticeRows,
      posters: posterRows,
      slots: slotRows,
      links: linkRows.filter((l) => mayOpenGroup(who, l.key)),
      resources: resourceRows.filter((r) => mayOpenResource(who, r)),
    });
  }

  if (req.method !== "GET" && req.headers.get("origin") !== url.origin) throw new HttpError(403, "Request blocked.");

  if (action === "POST logout") {
    if (context.user)
      context.cookies.set({
        name: OWNER_LOGGED_OUT, value: "1", path: "/", httpOnly: true, secure: url.protocol === "https:", sameSite: "Lax", maxAge: 30 * 86400,
      });
    return json({ ok: true });
  }

  // Everything below is for coordinators and the owner only. Both have the same control.
  const { editor } = await currentVisitor(context);
  if (!editor) throw new HttpError(401, "Please log in as a coordinator.");

  switch (action) {
    case "POST notices": {
      const text = str((await body(req)).text, "Notice", 1000);
      return json((await db.insert(notices).values({ text }).returning())[0], 201);
    }
    case "DELETE notices":
      await db.delete(notices).where(eq(notices.id, rowId(id)));
      return json({ ok: true });

    case "POST posters": {
      const alt = str(q.get("alt"), "Description", 300);
      const fileKey = await saveFile(req, "poster");
      return json((await db.insert(posters).values({ alt, fileKey }).returning())[0], 201);
    }
    case "DELETE posters": {
      const [row] = await db.delete(posters).where(eq(posters.id, rowId(id))).returning();
      if (row) await files().delete(row.fileKey);
      return json({ ok: true });
    }

    case "PUT slots": {
      const b = await body(req);
      const g = grade(b.grade);
      const s = subject(b.subject, g);
      const day = Number(b.day);
      if (!Number.isInteger(day) || day < 0 || day > 6) throw bad("Invalid day.");
      const time = typeof b.time === "string" ? b.time.trim() : "";
      if (!time) {
        await db.delete(slots).where(and(eq(slots.grade, g), eq(slots.subject, s), eq(slots.day, day)));
      } else {
        await db
          .insert(slots)
          .values({ grade: g, subject: s, day, time: str(time, "Time", 40) })
          .onConflictDoUpdate({ target: [slots.grade, slots.subject, slots.day], set: { time } });
      }
      return json({ ok: true });
    }

    case "PUT links": {
      const b = await body(req);
      const key = String(b.key);
      if (!GROUPS.some((g) => g.key === key)) throw bad("Unknown group.");
      if (!b.url) {
        await db.delete(groupLinks).where(eq(groupLinks.key, key));
        return json({ ok: true });
      }
      const link = httpsUrl(b.url);
      if (!["chat.whatsapp.com", "whatsapp.com", "www.whatsapp.com", "wa.me"].includes(link.hostname))
        throw bad("Use a WhatsApp link, such as https://chat.whatsapp.com/…");
      await db
        .insert(groupLinks)
        .values({ key, url: link.href })
        .onConflictDoUpdate({ target: groupLinks.key, set: { url: link.href } });
      return json({ ok: true });
    }

    case "POST resources": {
      // A link arrives as JSON; a file arrives as the raw body with its details in the query string.
      const isLink = (req.headers.get("content-type") ?? "").startsWith("application/json");
      const b = isLink ? await body(req) : Object.fromEntries(q);
      const g = grade(b.grade);
      const kind = String(b.kind ?? "resource");
      if (kind === LESSON) {
        const values = {
          kind, grade: g, subject: subject(b.subject, g), title: str(b.title, "Title", 150),
          schedule: str(b.schedule, "Day and time", 100), url: httpsUrl(b.url).href,
        };
        if (!meetingService(values.url)) throw bad("Use a Microsoft Teams or Zoom meeting link.");
        return json((await db.insert(resources).values(values).returning())[0], 201);
      }
      if (!Object.hasOwn(MATERIALS, kind)) throw bad("Choose homework, a test or a resource.");
      const details = { kind, grade: g, subject: subject(b.subject, g), title: str(b.title, "Title", 150) };
      const source = isLink ? { url: httpsUrl(b.url).href } : { fileKey: await saveFile(req, "material") };
      return json((await db.insert(resources).values({ ...details, ...source }).returning())[0], 201);
    }
    case "DELETE resources": {
      const [row] = await db.delete(resources).where(eq(resources.id, rowId(id))).returning();
      if (row?.fileKey) await files().delete(row.fileKey);
      return json({ ok: true });
    }

    case "GET register": {
      const g = grade(q.get("grade"));
      const s = subject(q.get("subject"), g);
      const inClass = and(eq(learners.grade, g), sql`${s} = any(${learners.subjects})`);
      const [people, marks] = await Promise.all([
        db.select().from(learners).where(inClass).orderBy(asc(learners.name)),
        db
          .select({ learnerId: attendance.learnerId, date: attendance.date, present: attendance.present })
          .from(attendance)
          .innerJoin(learners, eq(attendance.learnerId, learners.id))
          .where(and(inClass, eq(attendance.subject, s))),
      ]);
      return json({ learners: people, marks });
    }
    case "GET learners": {
      const [people, paid] = await Promise.all([
        db.select().from(learners).orderBy(asc(learners.grade), asc(learners.name)),
        db
          .select({ learnerId: payments.learnerId, month: payments.month, fileKey: payments.fileKey })
          .from(payments)
          .orderBy(asc(payments.month)),
      ]);
      return json({ learners: people, payments: paid });
    }
    case "POST learners": {
      // Sent as a form so the learner, first payment and proof are saved together or not at all.
      const form = await req.formData().catch(() => null);
      if (!form) throw bad("Invalid request.");
      const values = learnerDetails({ ...Object.fromEntries(form), subjects: form.getAll("subjects") });
      const month = payMonth(form.get("month"));
      const [same] = await db
        .select({ id: learners.id })
        .from(learners)
        .where(and(eq(learners.email, values.email), sql`lower(${learners.name}) = lower(${values.name})`));
      if (same) throw new HttpError(409, `${values.name} is already registered with that email.`);
      const proof = form.get("proof");
      const fileKey =
        proof instanceof Blob && proof.size ? await storeFile(proof.type, await proof.arrayBuffer(), "proof") : null;
      const learner = await keepingFile(fileKey, () =>
        db.transaction(async (tx) => {
          const [row] = await tx.insert(learners).values(values).returning();
          await tx.insert(payments).values({ learnerId: row.id, month, fileKey });
          return row;
        }),
      );
      return json(learner, 201);
    }
    case "PUT learners": {
      const values = learnerDetails(await body(req));
      const [row] = await db.update(learners).set(values).where(eq(learners.id, rowId(id))).returning();
      if (!row) throw new HttpError(404, "Learner not found.");
      return json(row);
    }
    case "DELETE learners": {
      const learnerId = rowId(id);
      const proofs = await db.select().from(payments).where(eq(payments.learnerId, learnerId));
      await db.delete(learners).where(eq(learners.id, learnerId));
      await Promise.all(proofs.map((p) => p.fileKey && files().delete(p.fileKey)));
      return json({ ok: true });
    }

    case "PUT payments": {
      // A file body attaches proof; a JSON body marks the month paid without one, e.g. for cash.
      const learnerId = rowId(id);
      const month = payMonth(part);
      const [learner] = await db.select({ id: learners.id }).from(learners).where(eq(learners.id, learnerId));
      if (!learner) throw new HttpError(404, "Learner not found.");
      if ((req.headers.get("content-type") ?? "").startsWith("application/json")) {
        await db.insert(payments).values({ learnerId, month }).onConflictDoNothing();
        return json({ ok: true });
      }
      const fileKey = await saveFile(req, "proof");
      const [old] = await keepingFile(fileKey, async () => {
        const before = await db
          .select()
          .from(payments)
          .where(and(eq(payments.learnerId, learnerId), eq(payments.month, month)));
        await db
          .insert(payments)
          .values({ learnerId, month, fileKey })
          .onConflictDoUpdate({ target: [payments.learnerId, payments.month], set: { fileKey } });
        return before;
      });
      if (old?.fileKey) await files().delete(old.fileKey);
      return json({ ok: true });
    }
    case "DELETE payments": {
      const [row] = await db
        .delete(payments)
        .where(and(eq(payments.learnerId, rowId(id)), eq(payments.month, payMonth(part))))
        .returning();
      if (row?.fileKey) await files().delete(row.fileKey);
      return json({ ok: true });
    }

    case "PUT attendance": {
      const b = await body(req);
      const learnerId = rowId(b.learnerId);
      const date = isoDate(b.date);
      const [learner] = await db.select().from(learners).where(eq(learners.id, learnerId));
      if (!learner) throw new HttpError(404, "Learner not found.");
      if (typeof b.subject !== "string" || !learner.subjects.includes(b.subject)) throw bad("This learner does not take that subject.");
      const s = b.subject;
      if (b.present === null) {
        await db
          .delete(attendance)
          .where(and(eq(attendance.learnerId, learnerId), eq(attendance.subject, s), eq(attendance.date, date)));
      } else {
        if (typeof b.present !== "boolean") throw bad("Invalid mark.");
        await db
          .insert(attendance)
          .values({ learnerId, subject: s, date, present: b.present })
          .onConflictDoUpdate({
            target: [attendance.learnerId, attendance.subject, attendance.date],
            set: { present: b.present },
          });
      }
      return json({ ok: true });
    }

    case "GET staff": {
      const rows = await db.select().from(staff).orderBy(asc(staff.name), asc(staff.email));
      return json(rows.map((r) => ({ email: r.email, name: r.name, permanent: isPermanent(r.email) })));
    }
    case "POST staff": {
      const b = await body(req);
      const values = { name: str(b.name, "Name", 120), email: emailAddress(b.email) };
      // Registering the same email again corrects the name.
      await db.insert(staff).values(values).onConflictDoUpdate({ target: staff.email, set: { name: values.name } });
      return json(values, 201);
    }
    case "DELETE staff": {
      const target = decodeURIComponent(id ?? "");
      // Stops a coordinator locking themselves out by accident; another coordinator or the owner can remove them.
      if (!editor.owner && target === editor.email) throw bad("You cannot remove yourself. Ask another coordinator or the owner.");
      if (isPermanent(target)) throw bad("This person is a permanent coordinator and cannot be removed here.");
      await db.delete(staff).where(eq(staff.email, target));
      return json({ ok: true });
    }
  }
  throw new HttpError(404, "Not found.");
}

export default async (req: Request, context: Context) => {
  try {
    return await route(req, context);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message }, e.status);
    console.error(e);
    return json({ error: "Something went wrong. Please try again." }, 500);
  }
};

export const config: Config = { path: "/api/*" };
