/**
 * Which commit this code is: what `/api/health` reports as `commit`.
 *
 * Render sets RENDER_GIT_COMMIT. A Lambda has no such variable, so scripts/lambda-deploy.ts writes the commit it built
 * from into the bundle (esbuild `define` of `process.env.BUILD_COMMIT`, which is why that one is read as a literal here and
 * not through a parameter). A checkout with uncommitted changes is stamped `<sha>+dirty`, so a deploy from an unpushed
 * working tree is visible instead of looking like the pushed commit. The two deploys are separate steps (CLAUDE.md,
 * "Deploying server code"): this is how a mismatch between Render and a Lambda is seen.
 */
export const BUILT_COMMIT: string | undefined = process.env.BUILD_COMMIT;

const short = (sha: string) => sha.trim().slice(0, sha.includes('+') ? sha.length : 7);

/** The running commit (7 characters, plus `+dirty` when stamped so), or null when nothing says. */
export function runningCommit(env: NodeJS.ProcessEnv = process.env, built: string | undefined = BUILT_COMMIT): string | null {
  const render = String(env.RENDER_GIT_COMMIT ?? '').trim();
  if (render) return short(render);
  const stamped = String(built ?? '').trim();
  return stamped ? short(stamped) : null;
}
