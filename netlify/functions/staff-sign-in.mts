import { redirectToSignIn } from "@netlify/access";
import type { Config, Context } from "@netlify/functions";
import { OWNER_LOGGED_OUT } from "../../shared/programme.js";

/** Owner sign-in: members of the Netlify team that owns this site can always edit it. */
export default async (_req: Request, context: Context) => {
  if (!context.user) return redirectToSignIn();
  context.cookies.delete({ name: OWNER_LOGGED_OUT, path: "/" });
  return new Response(null, {
    status: 302,
    headers: { Location: "/#coordinators", "Cache-Control": "private, no-store" },
  });
};

export const config: Config = { path: "/staff-sign-in" };
