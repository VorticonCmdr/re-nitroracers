// Idle-time job scheduler: keeps thumbnail generation and other background work off the critical path.
// Jobs are async functions; at most `concurrency` run at once, they start in priority order
// (lower number = sooner), and the scheduler yields to the browser between starts so input and
// paint stay smooth. Jobs can be re-prioritised (e.g. when a card scrolls into view) or cancelled.

const idle = typeof requestIdleCallback === 'function'
  ? (fn) => requestIdleCallback(fn, { timeout: 120 })
  : (fn) => setTimeout(() => fn({ timeRemaining: () => 8, didTimeout: false }), 16);

export function createScheduler({ concurrency = 3 } = {}) {
  const queue = []; // { key, fn, priority, resolve, reject, seq }
  const byKey = new Map();
  let running = 0, seq = 0, pumping = false, stats = { done: 0, failed: 0 };

  function pump() {
    if (pumping) return;
    pumping = true;
    idle((deadline) => {
      pumping = false;
      while (running < concurrency && queue.length && (deadline.timeRemaining() > 2 || deadline.didTimeout)) {
        queue.sort((a, b) => a.priority - b.priority || a.seq - b.seq);
        const job = queue.shift();
        if (job.key != null) byKey.delete(job.key);
        running++;
        Promise.resolve().then(job.fn).then(job.resolve, job.reject).finally(() => {
          running--; stats.done++;
          if (queue.length) pump();
        });
      }
      if (queue.length && running < concurrency) pump();
    });
  }

  return {
    /**
     * schedule(fn, { key?, priority = 10 }) -> Promise of fn's result.
     * Scheduling an existing key returns the pending promise (and can raise its priority).
     */
    schedule(fn, { key, priority = 10 } = {}) {
      if (key != null && byKey.has(key)) {
        const j = byKey.get(key);
        if (priority < j.priority) j.priority = priority;
        return j.promise;
      }
      let resolve, reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      const job = { key, fn, priority, resolve, reject, seq: seq++, promise };
      queue.push(job);
      if (key != null) byKey.set(key, job);
      pump();
      return promise;
    },
    /** Change the priority of a queued job (no-op if it already started). */
    prioritize(key, priority) { const j = byKey.get(key); if (j) j.priority = priority; },
    /** Drop a queued job; its promise rejects with an AbortError. */
    cancel(key) {
      const j = byKey.get(key);
      if (!j) return;
      byKey.delete(key);
      queue.splice(queue.indexOf(j), 1);
      j.reject(new DOMException('cancelled', 'AbortError'));
    },
    get pending() { return queue.length + running; },
    stats,
  };
}
