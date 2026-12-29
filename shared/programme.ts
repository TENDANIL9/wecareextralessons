export const GRADES = [8, 9, 10, 11, 12];
export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/** Which grades each subject is offered in. */
export const SUBJECTS: Record<string, number[]> = {
  Mathematics: [8, 9, 10, 11, 12],
  "Natural Sciences": [8, 9],
  "Mathematical Literacy": [10, 11, 12],
  "Physical Sciences": [10, 11, 12],
  "Life Sciences": [10, 11, 12],
};

export const subjectsFor = (grade: number) =>
  Object.keys(SUBJECTS).filter((s) => SUBJECTS[s].includes(grade));

export const GROUPS = [
  ...GRADES.map((g) => ({ key: `grade-${g}`, name: `Grade ${g}`, grade: g as number | null })),
  { key: "parents", name: "Parents", grade: null },
  { key: "notices", name: "Notices", grade: null },
];

/** Groups open to a registered learner: their own grade's, plus the ones for everybody. */
export const groupOpenTo = (group: { grade: number | null }, grades: number[]) =>
  group.grade === null || grades.includes(group.grade);

/** Fees are paid from January to November. */
export const PAY_YEAR = 2027;
export const PAY_MONTHS = [
  "January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November",
];

/** What administrators can attach to a subject, in the order learners see it. */
export const MATERIALS: Record<string, { heading: string; one: string }> = {
  homework: { heading: "Homework", one: "homework" },
  test: { heading: "Tests", one: "test" },
  resource: { heading: "Study resources", one: "resource" },
};

/** Online lessons are stored with the materials, so the same access rules protect them. */
export const LESSON = "lesson";

/** The meeting service a link belongs to, or null if it is neither Teams nor Zoom. */
export function meetingService(link: string): "Microsoft Teams" | "Zoom" | null {
  if (!URL.canParse(link)) return null;
  const { protocol, hostname } = new URL(link);
  if (protocol !== "https:") return null;
  if (["teams.microsoft.com", "teams.live.com", "teams.cloud.microsoft"].includes(hostname)) return "Microsoft Teams";
  return /(^|\.)zoom\.(us|com)$/.test(hostname) ? "Zoom" : null;
}

export const MAX_UPLOAD = 4 * 1024 * 1024;
export const FILE_TYPES: Record<string, string> = {
  "application/pdf": "pdf",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
};

/** Cookie set when the owner logs out. It can only take access away, so it needs no signature. */
export const OWNER_LOGGED_OUT = "owner_logged_out";
