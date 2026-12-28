import { redirectToSignIn } from "@netlify/access";
import type { Config, Context } from "@netlify/functions";

/** Owner sign-in: members of the Netlify team that owns this site can always edit it. */
export default async (_req: Request, context: Context) => {
  if (!context.user) return redirectToSignIn();
  return new Response(null, {
    status: 302,
    headers: { Location: "/#registers", "Cache-Control": "private, no-store" },
  });
};

export const config: Config = { path: "/staff-sign-in" };
