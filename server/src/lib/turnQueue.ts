// Runs jobs one after the other, in the order they arrive.
// passwords.ts uses it because hashing would block the thread that delivers live balls, and
// routes/matches.ts so that many simulated balls at once do not take all database connections.
// Critical rule: a queue without a limit only hides the problem. Someone who sends thousands of
// logins would make every real fan wait for minutes. Above the limit we refuse at once.
export class QueueFullError extends Error {}

/** Makes a queue of its own. Up to `maxWaiting` jobs may be in it, the running one included. */
export function createTurnQueue(maxWaiting: number) {
  let lastJob: Promise<unknown> = Promise.resolve();
  let waiting = 0;

  /** Starts `job` when all earlier ones are done, and returns its result or its error. */
  return function runInTurn<T>(job: () => Promise<T>): Promise<T> {
    if (waiting >= maxWaiting) {
      return Promise.reject(new QueueFullError(`${maxWaiting} jobs are already waiting`));
    }
    waiting += 1;
    const result = lastJob.then(job).finally(() => {
      waiting -= 1;
    });
    // The caller receives `result`, including any error. The queue keeps a copy that cannot
    // fail, so one failed job does not block everyone waiting behind it.
    lastJob = result.catch(() => undefined);
    return result;
  };
}
