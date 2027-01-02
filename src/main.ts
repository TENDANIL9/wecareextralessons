import { DAYS, FILE_TYPES, GRADES, GROUPS, LESSON, MATERIALS, MAX_UPLOAD, meetingService, PAY_MONTHS, PAY_YEAR, SUBJECTS, subjectsFor } from "../shared/programme.ts";
import { finishEmailLink, identityEmail, logout, openLogin, setupAuth } from "./auth.ts";
import { $, api, download, h, prepareUpload, shrinkImage } from "./util.ts";

type Resource = { id: number; kind: string; schedule: string | null; title: string; subject: string; grade: number; url: string | null; fileKey: string | null };
type Site = {
  editor: { email: string; owner: boolean } | null;
  /** The registered learners this login belongs to; more than one when siblings share an email. */
  learners: { name: string; grade: number; subjects: string[] }[];
  notices: { id: number; text: string; createdAt: string }[];
  posters: { id: number; alt: string; fileKey: string }[];
  slots: { grade: number; subject: string; day: number; time: string }[];
  links: { key: string; url: string }[];
  resources: Resource[];
};
type Register = {
  learners: { id: number; name: string; subjects: string[] }[];
  marks: { learnerId: number; date: string; present: boolean }[];
};

type Learner = { id: number; name: string; email: string | null; grade: number; subjects: string[] };
type Payment = { learnerId: number; month: number; fileKey: string | null };

const VIEWS: Record<string, string> = {
  home: "Home", info: "Information", timetable: "Timetable", join: "WhatsApp", lessons: "Online lessons", resources: "Homework & resources", registration: "Registration", registers: "Attendance registers", coordinators: "Coordinators",
};
/** Sections registered learners do not use. The server refuses them this data too. */
const STAFF_VIEWS = ["registration", "registers", "coordinators"];
let site: Site = { editor: null, learners: [], notices: [], posters: [], slots: [], links: [], resources: [] };
let register: Register = { learners: [], marks: [] };
let enrolment: { learners: Learner[]; payments: Payment[] } = { learners: [], payments: [] };
let editing: Learner | null = null;
let email: string | null = null;
let day = (new Date().getDay() + 6) % 7;
let regGrade = GRADES[0];
let regRequest = 0;

const readMyGrade = () => {
  try { return localStorage.getItem("myGrade") ?? ""; } catch { return ""; }
};
let myGrade = GRADES.includes(Number(readMyGrade())) ? readMyGrade() : "";

/** Registered learners, coordinators and the owner can view every group, lesson and resource. */
const isMember = () => !!site.editor || !!site.learners.length;
const select = (id: string) => $<HTMLSelectElement>(id);
const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** The seven days, Monday to Sunday, of the week containing a date. */
const weekOf = (d: Date) =>
  DAYS.map((_, i) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7) + i));
const shortDate = (d: Date) => d.toLocaleDateString("en-ZA", { day: "numeric", month: "long" });
const timeFor = (grade: number, subject: string, d: number) =>
  site.slots.find((s) => s.grade === grade && s.subject === subject && s.day === d)?.time ?? "";
const classRows = (grade: string) =>
  GRADES.filter((g) => !grade || g === Number(grade)).flatMap((g) => subjectsFor(g).map((subject) => ({ grade: g, subject })));

function status(text: string, error = false) {
  $("status").textContent = text;
  $("status").className = error ? "error" : "mute";
  $("status").hidden = !text;
  if (error) $("status").scrollIntoView({ block: "center" });
}

/** Runs a save, reports the result, and stops double clicks. */
async function save(button: HTMLButtonElement | null, done: string, work: () => Promise<unknown>): Promise<boolean> {
  if (button) button.disabled = true;
  status("Saving…");
  try {
    await work();
    status(done);
    return true;
  } catch (e) {
    status(e instanceof Error ? e.message : "That did not save. Please try again.", true);
    return false;
  } finally {
    if (button) button.disabled = false;
  }
}

const removeButton = (what: string, path: string, after: () => Promise<void> = load) =>
  h("button", {
    type: "button", class: "plain", "aria-label": `Remove ${what}`,
    onclick: (e: Event) => {
      if (confirm(`Remove ${what}? This cannot be undone.`))
        void save(e.currentTarget as HTMLButtonElement, "Removed.", async () => { await api("DELETE", path); await after(); });
    },
  }, "Remove");

const pressTabs = (box: HTMLElement, items: [string, number][], current: number, pick: (n: number) => void) =>
  box.replaceChildren(...items.map(([label, n]) =>
    h("button", { type: "button", "aria-pressed": String(n === current), onclick: () => pick(n) }, label)));

// ---- public sections ----
function renderHome() {
  const now = new Date();
  const week = weekOf(now);
  const [monday, sunday] = [week[0], week[6]];
  const termStarted = localDate(sunday) >= "2027-01-05";
  const classes = site.slots
    .filter((s) => !myGrade || s.grade === Number(myGrade))
    .sort((a, b) => a.day - b.day || a.time.localeCompare(b.time) || a.grade - b.grade);
  $("week").hidden = !termStarted || !classes.length;
  $("weekFor").textContent = `${shortDate(monday)} to ${shortDate(sunday)} · ${myGrade ? `Grade ${myGrade}` : "All grades"}`;
  $("weekList").replaceChildren(...classes.map((s) =>
    h("li", {}, h("span", {}, h("strong", {}, DAYS[s.day]), ` · Grade ${s.grade} ${s.subject}`), h("span", {}, s.time))));

  $("notices").replaceChildren(...(site.notices.length
    ? site.notices.map((n) => h("li", {},
        h("span", {}, n.text, "\n", h("small", { class: "mute" }, shortDate(new Date(n.createdAt)))),
        site.editor && removeButton("this notice", `notices/${n.id}`)))
    : [h("li", { class: "mute" }, "No new notices.")]));

  $("posters").hidden = !site.posters.length;
  $("posters").replaceChildren(...site.posters.map((p) => h("figure", {},
    h("img", { class: "up", src: `/api/files/${p.fileKey}`, alt: p.alt, loading: "lazy" }),
    site.editor && removeButton("this poster", `posters/${p.id}`))));
}

function renderDay() {
  pressTabs($("dayTabs"), DAYS.map((d, i) => [d, i]), day, (n) => { day = n; renderDay(); });
  const rows = classRows(select("ttGrade").value)
    .map((r) => ({ ...r, time: timeFor(r.grade, r.subject, day) }))
    .filter((r) => r.time)
    .sort((a, b) => a.time.localeCompare(b.time) || a.grade - b.grade);
  $("dayList").replaceChildren(...(rows.length
    ? rows.map((r) => h("li", {}, h("span", {}, h("strong", {}, `Grade ${r.grade}`), ` · ${r.subject}`), h("span", {}, r.time)))
    : [h("li", { class: "mute" }, `No classes scheduled on ${DAYS[day]}.`)]));
}

function renderTimetable() {
  renderDay();
  const cell = (grade: number, subject: string, d: number) => {
    const time = timeFor(grade, subject, d);
    if (!site.editor) return h("td", {}, time || "—");
    return h("td", {}, h("input", {
      value: time, maxlength: 40, placeholder: "—", "aria-label": `Grade ${grade} ${subject}, ${DAYS[d]}`,
      onchange: async (e: Event) => {
        const value = (e.target as HTMLInputElement).value.trim();
        const ok = await save(null, "Timetable saved.", () => api("PUT", "slots", { grade, subject, day: d, time: value }));
        if (!ok) return;
        // Updated in place so the box being typed in next keeps its focus.
        site.slots = site.slots.filter((s) => !(s.grade === grade && s.subject === subject && s.day === d));
        if (value) site.slots.push({ grade, subject, day: d, time: value });
        renderDay();
        renderHome();
      },
    }));
  };
  $("tt").replaceChildren(
    h("thead", {}, h("tr", {}, h("th", {}, "Class"), ...DAYS.map((d) => h("th", {}, d)))),
    h("tbody", {}, ...classRows(select("ttGrade").value).map((r) =>
      h("tr", {}, h("td", {}, h("strong", {}, `Gr ${r.grade}`), ` ${r.subject}`), ...DAYS.map((_, d) => cell(r.grade, r.subject, d))))),
  );
}

/** Explains why a private section is closed, with the next step for this visitor. */
function renderLocked() {
  const open = isMember();
  for (const box of document.querySelectorAll<HTMLElement>(".locked")) {
    box.hidden = open;
    box.replaceChildren(...(email
      ? [h("p", {}, `${email} is not registered yet. Ask a coordinator to register you with this email address.`)]
      : [
          h("p", {}, "Private to registered learners. Log in with the email address you registered with."),
          h("div", { class: "row" },
            h("button", { type: "button", onclick: () => openLogin() }, "Log in"),
            h("button", { type: "button", class: "plain", onclick: () => openLogin("signup") }, "Create account")),
        ]),
      h("p", {}, h("a", { href: "#info" }, "How to pay and register")));
  }
  for (const el of document.querySelectorAll<HTMLElement>(".members")) el.hidden = !open;
}

function renderLinks() {
  const grades = site.learners.length ? site.learners.map((l) => l.grade) : [Number(myGrade)];
  const mine = (g: (typeof GROUPS)[number]) => g.grade !== null && grades.includes(g.grade);
  const ordered = (isMember() ? [...GROUPS] : []).sort((a, b) => Number(mine(b)) - Number(mine(a)));
  $("links").replaceChildren(...ordered.map((g) => {
    const url = site.links.find((l) => l.key === g.key)?.url;
    return h("div", { class: "card" },
      h("h3", {}, g.name, mine(g) ? " · My grade" : ""),
      url
        ? h("a", { class: "btn", href: url, target: "_blank", rel: "noopener" }, "Join on WhatsApp")
        : h("p", { class: "mute" }, "Link coming soon. Ask a coordinator to add you."),
      site.editor && h("form", {
        class: "row",
        onsubmit: (e: SubmitEvent) => {
          e.preventDefault();
          const input = (e.currentTarget as HTMLFormElement).querySelector("input")!;
          void save(e.submitter as HTMLButtonElement, "Link saved.", async () => {
            await api("PUT", "links", { key: g.key, url: input.value.trim() });
            await load();
          });
        },
      },
        h("input", { class: "grow", type: "url", value: url ?? "", placeholder: "https://chat.whatsapp.com/…", "aria-label": `${g.name} link` }),
        h("button", {}, "Save")));
  }));
}

/** Every subject, narrowed by grade, with the ones a learner registered for first. */
function visibleSubjects(grade: string): string[] {
  if (!isMember()) return [];
  const mine = (s: string) => Number(site.learners.some((l) => l.subjects.includes(s)));
  return Object.keys(SUBJECTS)
    .filter((s) => !grade || SUBJECTS[s].includes(Number(grade)))
    .sort((a, b) => mine(b) - mine(a));
}

function renderLessons() {
  const grade = select("lesGrade").value;
  $("lessons").replaceChildren(...visibleSubjects(grade).map((subject) => {
    const list = site.resources.filter((r) => r.kind === LESSON && r.subject === subject && (!grade || r.grade === Number(grade)));
    return h("div", { class: "card" }, h("h3", {}, subject),
      list.length
        ? h("ul", { class: "list" }, ...list.map((r) => {
            const service = meetingService(r.url ?? "") ?? "the meeting";
            return h("li", {},
              h("span", {}, h("strong", {}, r.title), `\n${r.schedule}\n`, h("small", { class: "mute" }, `Grade ${r.grade} · ${service}`)),
              h("span", { class: "actions" },
                h("a", { class: "btn small", href: r.url, target: "_blank", rel: "noopener noreferrer", "aria-label": `Join ${r.title} on ${service}` }, "Join"),
                site.editor && removeButton(`“${r.title}”`, `resources/${r.id}`)));
          }))
        : h("p", { class: "mute" }, "No online lessons yet."),
      site.editor && h("button", {
        type: "button", class: "plain", "aria-label": `Add ${subject} lesson`, onclick: () => startLesson(subject),
      }, "Add lesson"));
  }));
}

const lessonSubjects = () =>
  select("oSubj").replaceChildren(...subjectsFor(Number(select("oGrade").value)).map((s) => h("option", {}, s)));

/** Opens the lesson form already set to the subject the administrator chose. */
function startLesson(subject: string) {
  select("oGrade").value = select("lesGrade").value || String(SUBJECTS[subject][0]);
  lessonSubjects();
  select("oSubj").value = subject;
  $("lessonForm").scrollIntoView({ block: "start" });
  $("oTitle").focus({ preventScroll: true });
}

function renderResources() {
  const grade = select("resGrade").value;
  const packs = visibleSubjects(grade);
  // The server only sends what this visitor may open.
  $("packs").replaceChildren(...packs.map((subject) => {
    const items = site.resources.filter((r) => r.subject === subject && (!grade || r.grade === Number(grade)));
    return h("div", { class: "card" }, h("h3", {}, subject),
      ...Object.entries(MATERIALS).flatMap(([kind, { heading, one }]) => {
        const list = items.filter((r) => r.kind === kind);
        return [
          h("h4", {}, heading),
          list.length
            ? h("ul", { class: "list" }, ...list.map(materialRow))
            : h("p", { class: "mute" }, `No ${heading.toLowerCase()} yet.`),
          site.editor && h("button", {
            type: "button", class: "plain", "aria-label": `Add ${subject} ${one}`, onclick: () => startMaterial(kind, subject),
          }, `Add ${one}`),
        ];
      }));
  }));
}

const materialRow = (r: Resource) => h("li", {},
  h("span", {},
    h("a", { href: r.url ?? `/api/files/${r.fileKey}`, target: "_blank", rel: "noopener" }, r.title),
    h("small", { class: "mute" }, ` Grade ${r.grade}`)),
  h("span", { class: "actions" },
    r.fileKey
      ? h("a", { class: "btn small", href: `/api/files/${r.fileKey}?download`, download: "", "aria-label": `Download ${r.title}` }, "Download")
      : h("a", { class: "btn small", href: r.url, target: "_blank", rel: "noopener", "aria-label": `Open ${r.title}` }, "Open"),
    site.editor && removeButton(`“${r.title}”`, `resources/${r.id}`)));

/** Opens the add form already set to the section the administrator chose. */
function startMaterial(kind: string, subject: string) {
  const filtered = Number(select("resGrade").value);
  select("rKind").value = kind;
  select("rGrade").value = String(filtered || SUBJECTS[subject][0]);
  resourceSubjects();
  select("rSubj").value = subject;
  $("resForm").scrollIntoView({ block: "start" });
  $("rTitle").focus({ preventScroll: true });
}

/** Browsers on computers without Word may not recognise its files, so go by the name. */
function withType(file: File): File {
  const ext = /\.(docx?)$/i.exec(file.name)?.[1].toLowerCase();
  const type = Object.keys(FILE_TYPES).find((t) => FILE_TYPES[t] === ext);
  return type ? new File([file], file.name, { type }) : file;
}

function resourceSubjects() {
  select("rSubj").replaceChildren(...subjectsFor(Number(select("rGrade").value)).map((s) => h("option", {}, s)));
}

// ---- registration ----
/** Months that should be paid by now, starting from the learner's first paid month. */
function monthsDue(paid: Payment[]): number[] {
  const now = new Date();
  const current = now.getFullYear() < PAY_YEAR ? 0 : now.getFullYear() > PAY_YEAR ? PAY_MONTHS.length : now.getMonth() + 1;
  const first = paid.length ? Math.min(...paid.map((p) => p.month)) : Math.min(Math.max(current, 1), PAY_MONTHS.length);
  return PAY_MONTHS.map((_, i) => i + 1).filter((m) => m >= first && m <= current && !paid.some((p) => p.month === m));
}
const paidBy = (learnerId: number) => enrolment.payments.filter((p) => p.learnerId === learnerId);

function learnerSubjects(chosen: string[] = []) {
  $("learnerSubjects").replaceChildren(...subjectsFor(Number(select("lGrade").value)).map((s) =>
    h("label", {}, h("input", { type: "checkbox", name: "subjects", value: s, checked: chosen.includes(s) }), ` ${s}`)));
}

function editLearner(learner: Learner | null) {
  editing = learner;
  const form = $<HTMLFormElement>("learnerForm");
  form.reset();
  $("learnerTitle").textContent = learner ? `Edit ${learner.name}` : "Register a learner";
  $("learnerSave").textContent = learner ? "Save changes" : "Register learner";
  $("learnerCancel").hidden = !learner;
  $("firstPayment").hidden = $("proofHelp").hidden = !!learner;
  if (learner) {
    form.querySelector<HTMLInputElement>("[name=name]")!.value = learner.name;
    form.querySelector<HTMLInputElement>("[name=email]")!.value = learner.email ?? "";
    select("lGrade").value = String(learner.grade);
  } else {
    const now = new Date();
    select("lMonth").value = String(now.getFullYear() === PAY_YEAR ? Math.min(now.getMonth() + 1, PAY_MONTHS.length) : 1);
  }
  learnerSubjects(learner?.subjects);
  if (learner) {
    form.scrollIntoView({ block: "start" });
    form.querySelector<HTMLInputElement>("[name=email]")!.focus({ preventScroll: true });
  }
}

async function loadLearners() {
  enrolment = await api("GET", "learners");
  renderLearners();
}

function renderLearners() {
  const grade = Number(select("lFilter").value);
  const behindOnly = select("lPaid").value === "behind";
  const behind = (l: Learner) => !paidBy(l.id).length || monthsDue(paidBy(l.id)).length > 0;
  const shown = enrolment.learners.filter((l) => (!grade || l.grade === grade) && (!behindOnly || behind(l)));
  $("lCount").textContent = `${shown.length} ${shown.length === 1 ? "learner" : "learners"}`;
  $("learnerList").replaceChildren(...(shown.length ? shown.map((l) => {
    const paid = paidBy(l.id);
    const due = monthsDue(paid);
    return h("article", { class: "card learner" },
      h("h3", {}, l.name),
      h("p", {}, `Grade ${l.grade} · ${l.subjects.join(", ")}`),
      l.email
        ? h("p", { class: "mute" }, l.email)
        : h("p", { class: "error" }, "No email yet, so this learner cannot log in. Choose Edit to add one."),
      !paid.length && h("p", { class: "error" }, "No payments recorded."),
      h("div", { class: "months" }, ...PAY_MONTHS.map((name, i) => {
        const payment = paid.find((p) => p.month === i + 1);
        const state = payment ? (payment.fileKey ? "Paid, proof" : "Paid") : due.includes(i + 1) ? "Outstanding" : "Not paid";
        return h("button", {
          type: "button", class: payment ? "paid" : due.includes(i + 1) ? "due" : "", "aria-label": `${l.name}, ${name}: ${state}`,
          onclick: () => openPayment(l, i + 1),
        }, name, h("small", {}, state));
      })),
      h("div", { class: "row" },
        h("button", { type: "button", class: "plain", "aria-label": `Edit ${l.name}`, onclick: () => editLearner(l) }, "Edit"),
        removeButton(`${l.name}, with their payments, proof and attendance`, `learners/${l.id}`, async () => {
          if (editing?.id === l.id) editLearner(null);
          await Promise.all([loadLearners(), loadRegister()]);
        })));
  }) : [h("p", { class: "mute" }, "No learners to show.")]));
}

let paying: { learner: Learner; month: number } | null = null;
function openPayment(learner: Learner, month: number) {
  paying = { learner, month };
  const payment = paidBy(learner.id).find((p) => p.month === month);
  $<HTMLFormElement>("payForm").reset();
  $("payMsg").textContent = "";
  $("payTitle").textContent = `${learner.name}, ${PAY_MONTHS[month - 1]} ${PAY_YEAR}`;
  $("payState").replaceChildren(!payment ? "Not paid yet."
    : payment.fileKey
      ? h("a", { href: `/api/files/${payment.fileKey}`, target: "_blank", rel: "noopener" }, "Paid. Open the proof of payment")
      : "Paid, with no proof attached.");
  $("payCash").hidden = !!payment;
  $("payClear").hidden = !payment;
  $<HTMLDialogElement>("pay").showModal();
}

/** Payment changes report inside the dialog, which covers the page's own status line. */
async function savePayment(work: (path: string) => Promise<unknown>) {
  if (!paying) return;
  const { learner, month } = paying;
  const buttons = $("payForm").querySelectorAll("button");
  buttons.forEach((b) => (b.disabled = true));
  $("payMsg").className = "";
  $("payMsg").textContent = "Saving…";
  try {
    await work(`payments/${learner.id}/${month}`);
    await loadLearners();
    $<HTMLDialogElement>("pay").close();
    status(`Payment updated for ${learner.name}, ${PAY_MONTHS[month - 1]}.`);
  } catch (e) {
    $("payMsg").className = "error";
    $("payMsg").textContent = e instanceof Error ? e.message : "That did not save. Please try again.";
  } finally {
    buttons.forEach((b) => (b.disabled = false));
  }
}

// ---- registers ----
function setRegGrade(g: number) {
  regGrade = g;
  const previous = select("regSubj").value;
  const subjects = subjectsFor(g);
  select("regSubj").replaceChildren(...subjects.map((s) => h("option", {}, s)));
  if (subjects.includes(previous)) select("regSubj").value = previous;
  pressTabs($("gradeTabs"), GRADES.map((n) => [`Grade ${n}`, n]), g, setRegGrade);
  void loadRegister().catch((e) => status(e.message, true));
}

async function loadRegister() {
  const request = ++regRequest;
  register = { learners: [], marks: [] };
  renderRegister();
  const data = await api<Register>("GET", `register?${new URLSearchParams({ grade: String(regGrade), subject: select("regSubj").value })}`);
  if (request !== regRequest) return; // a newer class was opened meanwhile
  register = data;
  renderRegister();
}

const markOf = (learnerId: number, date: string) => register.marks.find((m) => m.learnerId === learnerId && m.date === date)?.present;

const registerDay = () => {
  const chosen = $<HTMLInputElement>("regDate").value;
  return chosen ? new Date(`${chosen}T00:00`) : new Date();
};
function showWeek(d: Date) {
  $<HTMLInputElement>("regDate").value = localDate(d);
  renderRegister();
}
function moveWeek(weeks: number) {
  const d = registerDay();
  showWeek(new Date(d.getFullYear(), d.getMonth(), d.getDate() + weeks * 7));
}

function renderRegister() {
  const week = weekOf(registerDay()).map((d, i) => ({ day: DAYS[i], label: shortDate(d), date: localDate(d) }));
  const today = localDate(new Date());
  const subject = select("regSubj").value;
  const { learners } = register;
  $("regWeek").textContent = `Monday ${week[0].label} to Sunday ${week[6].label} ${week[6].date.slice(0, 4)}`;

  const markButton = (id: number, name: string, { day, label, date }: (typeof week)[number], value: boolean) => {
    const on = markOf(id, date) === value;
    return h("button", {
      type: "button", class: value ? "p" : "a", "data-mark": `${id} ${date} ${value}`, "aria-pressed": String(on),
      "aria-label": `${name} ${value ? "present" : "absent"}, ${day} ${label}`,
      onclick: async (e: Event) => {
        const current = register;
        const next = on ? null : value; // pressing the same mark again clears it
        const ok = await save(e.currentTarget as HTMLButtonElement, "Register saved.",
          () => api("PUT", "attendance", { learnerId: id, subject, date, present: next }));
        if (!ok) return;
        current.marks = current.marks.filter((m) => !(m.learnerId === id && m.date === date));
        if (next !== null) current.marks.push({ learnerId: id, date, present: next });
        if (current !== register) return;
        const idle = document.activeElement === document.body || document.activeElement === e.target;
        renderRegister();
        // The grid is rebuilt, so put keyboard users back where they were.
        if (idle) document.querySelector<HTMLElement>(`[data-mark="${id} ${date} ${value}"]`)?.focus({ preventScroll: true });
      },
    }, value ? "✓" : "✗");
  };
  const total = (date: string) => {
    const marks = learners.map((l) => markOf(l.id, date));
    const present = marks.filter((m) => m === true).length;
    const absent = marks.filter((m) => m === false).length;
    return present + absent ? `${present} present, ${absent} absent` : "—";
  };
  $("regTable").replaceChildren(
    h("thead", {}, h("tr", {}, h("th", {}, "Learner"), ...week.map((d) =>
      h("th", { class: d.date === today ? "today" : undefined }, d.day, h("br"), h("small", { class: "mute" }, d.label))))),
    h("tbody", {}, ...(learners.length
      ? [
          ...learners.map((l) => h("tr", {}, h("td", {}, l.name),
            ...week.map((d) => h("td", { class: "mark" }, markButton(l.id, l.name, d, true), markButton(l.id, l.name, d, false))))),
          h("tr", {}, h("td", {}, h("strong", {}, "Total")), ...week.map((d) => h("td", {}, h("small", {}, total(d.date))))),
        ]
      : [h("tr", {}, h("td", { colspan: 8, class: "mute" }, "No learners in this class yet."))])));

  const dates = [...new Set(register.marks.map((m) => m.date))].sort();
  $("regHistory").replaceChildren(
    h("thead", {}, h("tr", {}, h("th", {}, "Learner"), h("th", {}, "Attended"), ...dates.map((d) => h("th", {}, d)))),
    h("tbody", {}, ...learners.map((l) => {
      const marks = register.marks.filter((m) => m.learnerId === l.id);
      return h("tr", {}, h("td", {}, l.name), h("td", {}, `${marks.filter((m) => m.present).length} of ${marks.length}`),
        ...dates.map((d) => {
          const p = markOf(l.id, d);
          return p === undefined ? h("td", {}, "—") : h("td", { class: p ? "P" : "A" }, p ? "✓" : "✗");
        }));
    })));
  $<HTMLButtonElement>("regCsv").disabled = !learners.length;
}

function downloadCsv() {
  const dates = [...new Set(register.marks.map((m) => m.date))].sort();
  // A leading apostrophe stops spreadsheets running a name as a formula.
  const q = (s: string) => `"${(/^[=+\-@\t]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`;
  const lines = [["Learner", ...dates], ...register.learners.map((l) =>
    [l.name, ...dates.map((d) => ({ true: "Present", false: "Absent" })[String(markOf(l.id, d))] ?? "")])];
  download(new Blob(["\ufeff" + lines.map((r) => r.map(q).join(",")).join("\r\n")], { type: "text/csv" }),
    `register-grade-${regGrade}-${select("regSubj").value.toLowerCase().replaceAll(" ", "-")}.csv`);
}

async function loadStaff() {
  const rows = await api<{ email: string; name: string | null }[]>("GET", "staff");
  $("staffList").replaceChildren(...(rows.length
    ? rows.map((r) => h("li", {},
        h("span", {}, r.name && h("strong", {}, r.name), r.name && "\n", r.email),
        removeButton(r.name ?? r.email, `staff/${encodeURIComponent(r.email)}`, loadStaff)))
    : [h("li", { class: "mute" }, "No coordinators registered yet.")]));
}

// ---- page ----
async function load() {
  site = await api<Site>("GET", "site");
  const { editor } = site;
  email = editor?.email ?? (await identityEmail());
  $("who").hidden = !email;
  $("who").textContent = editor ? `${editor.owner ? "Owner" : "Coordinator"}: ${email}` : site.learners.length ? `Logged in as ${email}` : `${email} is not registered yet`;
  $("signIn").hidden = !!email;
  $("signOut").hidden = !email;
  for (const el of document.querySelectorAll<HTMLElement>(".ed")) el.hidden = !editor;
  for (const el of document.querySelectorAll<HTMLElement>(".ed-not")) el.hidden = !!editor;
  $("regLocked").hidden = !!editor;
  $("reg").hidden = !editor;
  $("staffLocked").hidden = !!editor?.owner;
  $("staff").hidden = !editor?.owner;
  showView();
  renderHome();
  renderTimetable();
  renderLocked();
  renderLinks();
  renderLessons();
  renderResources();
  if (editor) {
    setRegGrade(regGrade);
    await Promise.all([editor.owner && loadStaff(), loadLearners()]);
  } else {
    regRequest++;
    register = { learners: [], marks: [] };
    renderRegister();
    enrolment = { learners: [], payments: [] };
    editLearner(null);
    renderLearners();
  }
  if (!editor?.owner) $("staffList").replaceChildren();
}

function showView() {
  const id = location.hash.slice(1);
  const learnerOnly = !site.editor && !!site.learners.length;
  const current = Object.hasOwn(VIEWS, id) && !(learnerOnly && STAFF_VIEWS.includes(id)) ? id : "home";
  for (const v of Object.keys(VIEWS)) $(`v-${v}`).hidden = v !== current;
  $("nav").replaceChildren(...Object.entries(VIEWS).filter(([v]) => learnerOnly ? !STAFF_VIEWS.includes(v) : v !== "coordinators" || site.editor?.owner).map(([v, label]) =>
    h("a", { href: `#${v}`, "aria-current": v === current ? "page" : undefined }, label)));
}

function onSubmit(id: string, done: string, work: (form: HTMLFormElement) => Promise<unknown>, after: () => Promise<void> = load) {
  $(id).addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    await save((e as SubmitEvent).submitter as HTMLButtonElement, done, async () => {
      await work(form);
      form.reset();
      await after();
    });
  });
}
const field = (form: HTMLFormElement, name: string) => String(new FormData(form).get(name) ?? "").trim();
const fileIn = (form: HTMLFormElement) => form.querySelector<HTMLInputElement>("input[type=file]")!.files?.[0];

const gradeOptions = (all: boolean) => [
  ...(all ? [h("option", { value: "" }, "All grades")] : []),
  ...GRADES.map((g) => h("option", { value: g }, `Grade ${g}`)),
];
select("lFilter").replaceChildren(...gradeOptions(true));
select("lGrade").replaceChildren(...gradeOptions(false));
select("lMonth").replaceChildren(...PAY_MONTHS.map((m, i) => h("option", { value: i + 1 }, `${m} ${PAY_YEAR}`)));
editLearner(null);
select("oGrade").replaceChildren(...gradeOptions(false));
lessonSubjects();
for (const id of ["myGrade", "ttGrade", "resGrade", "lesGrade"]) {
  select(id).replaceChildren(...gradeOptions(true));
  select(id).value = myGrade;
}
select("rKind").replaceChildren(...Object.entries(MATERIALS).map(([kind, m]) =>
  h("option", { value: kind }, m.one[0].toUpperCase() + m.one.slice(1))));
select("rGrade").replaceChildren(...gradeOptions(false));
resourceSubjects();
$<HTMLInputElement>("regDate").value = localDate(new Date());

select("myGrade").addEventListener("change", () => {
  myGrade = select("myGrade").value;
  try { localStorage.setItem("myGrade", myGrade); } catch { /* private browsing: applies to this visit only */ }
  select("ttGrade").value = select("resGrade").value = select("lesGrade").value = myGrade;
  renderHome();
  renderTimetable();
  renderLinks();
  renderLessons();
  renderResources();
});
select("ttGrade").addEventListener("change", renderTimetable);
select("resGrade").addEventListener("change", renderResources);
select("lesGrade").addEventListener("change", renderLessons);
select("oGrade").addEventListener("change", lessonSubjects);
select("rGrade").addEventListener("change", resourceSubjects);
select("regSubj").addEventListener("change", () => void loadRegister().catch((e) => status(e.message, true)));
$("regDate").addEventListener("change", renderRegister);
$("weekBack").addEventListener("click", () => moveWeek(-1));
$("weekNext").addEventListener("click", () => moveWeek(1));
$("weekNow").addEventListener("click", () => showWeek(new Date()));
$("regCsv").addEventListener("click", downloadCsv);

for (const kind of ["pdf", "jpg"] as const) {
  $(kind === "pdf" ? "ttPdf" : "ttJpg").addEventListener("click", async (e) => {
    const button = e.currentTarget as HTMLButtonElement;
    button.disabled = true;
    try {
      const grade = select("ttGrade").value;
      const { exportTimetable } = await import("./timetable-export.ts");
      const rows = classRows(grade).map((r) => ({ ...r, times: DAYS.map((_, d) => timeFor(r.grade, r.subject, d)) }));
      await exportTimetable(kind, rows, `Weekly timetable · ${grade ? `Grade ${grade}` : "All grades"}`);
    } catch {
      status("The download did not work. Please try again.", true);
    } finally {
      button.disabled = false;
    }
  });
}

onSubmit("noticeForm", "Notice posted.", (f) => api("POST", "notices", { text: field(f, "text") }));
onSubmit("posterForm", "Poster added.", async (f) =>
  api("POST", `posters?${new URLSearchParams({ alt: field(f, "alt") })}`, await shrinkImage(fileIn(f)!)));
onSubmit("resForm", "Added. Every registered learner can now open it.", async (f) => {
  const details = { kind: field(f, "kind"), grade: field(f, "grade"), subject: field(f, "subject"), title: field(f, "title") };
  const url = field(f, "url");
  const chosen = fileIn(f);
  if (!url === !chosen) throw new Error("Add either a link or a file.");
  const file = chosen && (chosen.type.startsWith("image/") ? await prepareUpload(chosen) : withType(chosen));
  if (file && file.size > MAX_UPLOAD) throw new Error("Files can be up to 4 MB. For larger files, add a Google Drive link.");
  await (file ? api("POST", `resources?${new URLSearchParams(details)}`, file) : api("POST", "resources", { ...details, url }));
});
$("resForm").addEventListener("reset", () => setTimeout(resourceSubjects));
onSubmit("lessonForm", "Lesson added. Every registered learner can now join.", (f) =>
  api("POST", "resources", { kind: LESSON, ...Object.fromEntries(new FormData(f)) }));
$("lessonForm").addEventListener("reset", () => setTimeout(lessonSubjects));
$("learnerForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.currentTarget as HTMLFormElement;
  const learner = editing;
  const data = new FormData(form);
  const name = field(form, "name");
  const done = learner ? "Changes saved." : `${name} is registered. They can now create an account with ${field(form, "email")}.`;
  await save((e as SubmitEvent).submitter as HTMLButtonElement, done, async () => {
    if (!data.getAll("subjects").length) throw new Error("Choose at least one subject.");
    if (learner) {
      await api("PUT", `learners/${learner.id}`, {
        name, email: field(form, "email"), grade: field(form, "grade"), subjects: data.getAll("subjects"),
      });
    } else {
      const proof = fileIn(form);
      data.delete("proof");
      if (proof) data.set("proof", await prepareUpload(proof), "proof");
      await api("POST", "learners", data);
    }
    editLearner(null);
    await Promise.all([loadLearners(), loadRegister()]);
  });
});
select("lGrade").addEventListener("change", () => learnerSubjects(new FormData($<HTMLFormElement>("learnerForm")).getAll("subjects").map(String)));
$("learnerCancel").addEventListener("click", () => editLearner(null));
select("lFilter").addEventListener("change", renderLearners);
select("lPaid").addEventListener("change", renderLearners);
$("payForm").addEventListener("submit", (e) => {
  e.preventDefault();
  void savePayment(async (path) => api("PUT", path, await prepareUpload(fileIn($<HTMLFormElement>("payForm"))!)));
});
$("payCash").addEventListener("click", () => void savePayment((path) => api("PUT", path, {})));
$("payClear").addEventListener("click", () => {
  if (confirm("Mark this month as not paid? Any proof attached to it is deleted.")) void savePayment((path) => api("DELETE", path));
});
$("payClose").addEventListener("click", () => $<HTMLDialogElement>("pay").close());
onSubmit("staffForm", "Coordinator registered. They can now create an account with that email.", (f) =>
  api("POST", "staff", { name: field(f, "name"), email: field(f, "email") }), loadStaff);

$("signIn").addEventListener("click", () => openLogin());
$("regSignIn").addEventListener("click", () => openLogin());
$("signOut").addEventListener("click", async (e) => {
  const wasOwner = site.editor?.owner;
  await save(e.currentTarget as HTMLButtonElement,
    wasOwner ? "Logged out. On a shared device, also log out at netlify.com." : "Logged out.",
    async () => {
      await api("POST", "logout");
      if (await identityEmail()) await logout();
      await load();
    });
});
addEventListener("hashchange", () => { showView(); scrollTo(0, 0); });

showView();
setupAuth(load);
const note = await finishEmailLink();
showView();
try {
  await load();
  status(note);
} catch {
  status("Could not load the latest updates. Check your connection and reload the page.", true);
}
