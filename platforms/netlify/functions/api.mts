
import type { Config } from "@netlify/functions";
import { createApi, shareRedirect } from "../../../server/api";
import { dispatchNetlify, netlifyEnv } from "../runtime";

export const config: Config = { path: ["/api/*", "/share"] };

export default function handler(request: Request) {
  if (new URL(request.url).pathname === "/share") return shareRedirect(request);
  const env = netlifyEnv();
  return createApi(env, { dispatch: (jobs) => dispatchNetlify(jobs, env) })(request);
}
