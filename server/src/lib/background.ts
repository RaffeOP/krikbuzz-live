// Runs work that nobody waits for, such as writing commentary after a ball went out.
// announce.ts starts it; index.ts waits for it before closing the database connections.
// Critical rule: background work can fail without anyone noticing, so every failure is logged
// here, and none of them can stop the server or hold up a ball.
const runningTasks = new Set<Promise<void>>();

/** Starts `work` and returns at once. `description` says in the log what failed. */
export function runInBackground(description: string, work: () => Promise<void>): void {
  const task = work()
    .catch((err: unknown) => {
      console.error(`${description} failed:`, err);
    })
    .finally(() => runningTasks.delete(task));
  runningTasks.add(task);
}

/** Resolves when everything that was started has finished, including work added meanwhile. */
export async function finishBackgroundWork(): Promise<void> {
  while (runningTasks.size > 0) await Promise.all(runningTasks);
}
