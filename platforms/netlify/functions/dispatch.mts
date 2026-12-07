
import type { Config } from "@netlify/functions";
import { dueJobs } from "../../../server/processing";
import { dispatchNetlify, netlifyEnv } from "../runtime";

export const config: Config = { schedule: "* * * * *" };

export default async function handler() {
  const env = netlifyEnv();
  const jobs = await dueJobs(env);
  if (jobs.length) await dispatchNetlify(jobs, env);
}
