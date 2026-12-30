import { boolean, date, integer, pgTable, primaryKey, serial, text, timestamp } from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** Coordinators who may edit the site, matched to their confirmed login email. Coordinators and the owner can change this list. */
export const staff = pgTable("staff", {
  email: text().primaryKey(),
  name: text(), // null = added before names were recorded
  createdAt: createdAt(),
});

export const notices = pgTable("notices", {
  id: serial().primaryKey(),
  text: text().notNull(),
  createdAt: createdAt(),
});

export const posters = pgTable("posters", {
  id: serial().primaryKey(),
  alt: text().notNull(),
  fileKey: text("file_key").notNull(),
  createdAt: createdAt(),
});

/** One timetable cell. No row means "not yet scheduled". */
export const slots = pgTable(
  "slots",
  {
    grade: integer().notNull(),
    subject: text().notNull(),
    day: integer().notNull(), // 0 = Monday
    time: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.grade, t.subject, t.day] })],
);

export const groupLinks = pgTable("group_links", {
  key: text().primaryKey(),
  url: text().notNull(),
});

export const resources = pgTable("resources", {
  id: serial().primaryKey(),
  kind: text().notNull().default("resource"), // a key of MATERIALS, or LESSON
  title: text().notNull(),
  subject: text().notNull(),
  grade: integer().notNull(),
  url: text(),
  schedule: text(), // online lessons only: when it takes place, in the administrator's words
  fileKey: text("file_key"),
  createdAt: createdAt(),
});

export const learners = pgTable("learners", {
  id: serial().primaryKey(),
  name: text().notNull(),
  /** Lowercase login email. Siblings may share a parent's. Null = added before logins existed. */
  email: text(),
  grade: integer().notNull(),
  subjects: text().array().notNull(),
  createdAt: createdAt(),
});

export const attendance = pgTable(
  "attendance",
  {
    learnerId: integer("learner_id")
      .notNull()
      .references(() => learners.id, { onDelete: "cascade" }),
    subject: text().notNull(),
    date: date({ mode: "string" }).notNull(),
    present: boolean().notNull(),
  },
  (t) => [primaryKey({ columns: [t.learnerId, t.subject, t.date] })],
);

/** One paid month of the programme year. No row means "not paid". */
export const payments = pgTable(
  "payments",
  {
    learnerId: integer("learner_id")
      .notNull()
      .references(() => learners.id, { onDelete: "cascade" }),
    month: integer().notNull(), // 1 = January
    fileKey: text("file_key"), // proof of payment; null when paid without one, e.g. cash
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.learnerId, t.month] })],
);
