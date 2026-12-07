// The legacy and named routes stay independent. This bridge is not enabled by
// the game until the candidate receiver, cutover and compatibility checks pass.
export function createTakkeuBatchLifecycle({candidate, uuid, win, doc,
  now = Date.now, setTimer = setTimeout, cancelTimer = clearTimeout,
  storageRetryMs = 60000, onError = () => {}}) {
  const memory = new Map();
  let disposed = false, timer = null, run = null, requested = false, early = false;
  function cancel() {
    if (timer !== null) cancelTimer(timer);
    timer = null;
  }
  function schedule(at) {
    cancel();
    if (disposed || at === null) return;
    timer = setTimer(() => { timer = null; wake(); }, Math.max(1, at - now()));
  }
  async function drain() {
    let storageError = false;
    for (const [id, startedAt] of memory) {
      try {
        await candidate.record(id, startedAt);
        memory.delete(id);
      } catch (error) {
        storageError = true;
        onError(error);
      }
    }
    return storageError;
  }
  function wake({exit = false} = {}) {
    if (disposed) return Promise.resolve();
    requested = true;
    early ||= exit;
    if (run) return run;
    cancel();
    run = Promise.resolve().then(async () => {
      do {
        requested = false;
        const storageError = await drain();
        const flushEarly = early;
        early = false;
        let next;
        try {
          await candidate.flush({early:flushEarly});
          next = await candidate.nextWake();
        } catch (error) {
          onError(error);
          next = now() + storageRetryMs;
        }
        if (storageError) next = Math.min(next ?? Infinity, now() + storageRetryMs);
        if (!requested) schedule(next);
      } while (requested && !disposed);
    }).finally(() => { run = null; if (requested && !disposed) void wake(); });
    return run;
  }
  const exit = () => { void wake({exit:true}); };
  const resume = () => { void wake(); };
  const visibility = () => { if (doc.visibilityState === 'hidden') exit(); else resume(); };
  win.addEventListener('pagehide', exit);
  win.addEventListener('pageshow', resume);
  win.addEventListener('online', resume);
  doc.addEventListener('visibilitychange', visibility);
  void wake();
  return {
    // Identity and time are allocated synchronously at actual play start.
    record() { if (!disposed) { memory.set(uuid(), now()); return wake(); } return Promise.resolve(); },
    wake,
    dispose() {
      disposed = true; cancel();
      win.removeEventListener('pagehide', exit);
      win.removeEventListener('pageshow', resume);
      win.removeEventListener('online', resume);
      doc.removeEventListener('visibilitychange', visibility);
    },
  };
}
