// The legacy and named routes stay independent. This bridge is not enabled by
// the game until the candidate receiver, cutover and compatibility checks pass.
export function createTakkeuBatchLifecycle({candidate, uuid, win, doc,
  journal, now = Date.now, setTimer = setTimeout, cancelTimer = clearTimeout,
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
    try {
      for (const [id, startedAt] of journal?.list() ?? []) if (!memory.has(id)) memory.set(id, startedAt);
    } catch (error) { onError(error); }
    for (const [id, startedAt] of memory) {
      try {
        const recorded = await candidate.record(id, startedAt);
        if (!recorded && !await candidate.isRecorded(id)) continue;
        memory.delete(id);
        try { journal?.ack(id, startedAt); } catch (error) { onError(error); }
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
    record() {
      if (disposed) return Promise.resolve();
      const id=uuid(), startedAt=now();
      memory.set(id, startedAt);
      try { journal?.save(id, startedAt); } catch (error) { onError(error); }
      return wake();
    },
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

const uuid4=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Separate per-ID keys avoid replacing another tab's uncommitted starts. */
export function createTakkeuStartJournal(storage, prefix='takkeu.batch-start-journal.v1.') {
  const encode = (id,startedAt) => JSON.stringify({id,startedAt});
  return {
    save(id, startedAt) { storage.setItem(prefix+id,encode(id,startedAt)); },
    list() {
      const rows=[];
      const keys=Array.from({length:storage.length},(_,i)=>storage.key(i));
      for (const key of keys) {
        if (!key?.startsWith(prefix)) continue;
        let entry;
        try { entry=JSON.parse(storage.getItem(key)); } catch { continue; }
        if (entry && uuid4.test(entry.id) && key===prefix+entry.id
                    && Number.isSafeInteger(entry.startedAt) && entry.startedAt>=0
                    && entry.startedAt<=8640000000000000) rows.push([entry.id,entry.startedAt]);
      }
      return rows;
    },
    ack(id, startedAt) {
      const key=prefix+id;
      if (storage.getItem(key)===encode(id,startedAt)) storage.removeItem(key);
    },
  };
}
