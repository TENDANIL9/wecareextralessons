import {
  acceptInvite, AuthError, getUser, handleAuthCallback, login, logout, requestPasswordRecovery, signup, updateUser,
} from "@netlify/identity";
import { $ } from "./util.ts";

type Mode = "login" | "signup" | "forgot" | "reset" | "invite";
const COPY: Record<Mode, [title: string, help: string, button: string]> = {
  login: ["Log in", "For registered learners and coordinators.", "Log in"],
  signup: ["Create account", "Use the same email address you gave the coordinator when registering.", "Create account"],
  forgot: ["Forgot password", "We’ll email you a link to choose a new one.", "Send link"],
  reset: ["Choose a new password", "At least 8 characters.", "Save password"],
  invite: ["Welcome", "Choose a password to finish setting up your account.", "Save password"],
};

let mode: Mode = "login";
let inviteToken = "";
const dialog = $<HTMLDialogElement>("auth");
const form = $<HTMLFormElement>("authForm");

function message(text: string, error = false) {
  $("authMsg").textContent = text;
  $("authMsg").className = error ? "error" : "";
}

function setMode(next: Mode) {
  mode = next;
  [$("authTitle").textContent, $("authHelp").textContent, $("authGo").textContent] = COPY[next];
  const settingPassword = next === "reset" || next === "invite";
  $("authEmail").hidden = settingPassword;
  $("authPassword").hidden = next === "forgot";
  form.email.disabled = settingPassword;
  form.password.disabled = next === "forgot";
  form.password.autocomplete = next === "login" ? "current-password" : "new-password";
  $("authMore").hidden = $("authOwner").hidden = settingPassword;
  for (const b of $("authMore").querySelectorAll("button")) b.hidden = b.dataset.mode === next;
  message("");
}

export function openLogin(next: Mode = "login") {
  setMode(next);
  if (!dialog.open) dialog.showModal();
}

function explain(e: unknown): string {
  if (e instanceof AuthError) {
    if (mode === "login" && (e.status === 400 || e.status === 401))
      return "Wrong email or password, or the email has not been confirmed yet.";
    if (e.status === 403) return "New accounts are not allowed at the moment.";
    if (e.status === 429) return "Please check your inbox for the earlier email, or try again in 15 minutes.";
  }
  return e instanceof Error ? e.message : "Something went wrong. Please try again.";
}

export function setupAuth(changed: () => Promise<void>) {
  $("authMore").addEventListener("click", (e) => {
    const next = (e.target as HTMLElement).dataset.mode as Mode | undefined;
    if (next) setMode(next);
  });
  $("authClose").addEventListener("click", () => dialog.close());
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const email = form.email.value.trim();
    const password = form.password.value;
    const go = $<HTMLButtonElement>("authGo");
    go.disabled = true;
    message("Please wait…");
    try {
      if (mode === "forgot") {
        await requestPasswordRecovery(email);
        message("If that account exists, a link is on its way. Check your inbox.");
        return;
      }
      if (mode === "signup") {
        const user = await signup(email, password);
        if (!user.confirmedAt) {
          message("Check your inbox and open the link to confirm your email. Then log in here.");
          return;
        }
      } else if (mode === "login") await login(email, password);
      else if (mode === "invite") await acceptInvite(inviteToken, password);
      else await updateUser({ password });
      form.reset();
      dialog.close();
      await changed();
    } catch (err) {
      message(explain(err), true);
    } finally {
      go.disabled = false;
    }
  });
}

/** Handles links from confirmation, invite and password emails. Returns a message to show, if any. */
export async function finishEmailLink(): Promise<string> {
  try {
    const result = await handleAuthCallback();
    if (result?.type === "recovery") openLogin("reset");
    if (result?.type === "invite") {
      inviteToken = result.token ?? "";
      openLogin("invite");
    }
    return result?.type === "confirmation" ? "Email confirmed. You are logged in." : "";
  } catch (e) {
    console.error(e);
    return "That email link did not work. It may have expired or already been used.";
  }
}

export const identityEmail = async () => (await getUser())?.email ?? null;
export { logout };
