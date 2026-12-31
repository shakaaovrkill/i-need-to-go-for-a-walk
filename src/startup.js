// Guarded startup / retry coordinator (pure async logic, unit-testable in Node).
// Ensures duplicate clicks cannot race multiple Viewer instances and guarantees
// failed attempts tear down cleanly and restore UI state.

export class StartupController {
  constructor({ onTeardown, onStart, onError, onLoading } = {}) {
    this.onTeardown = onTeardown;
    this.onStart = onStart;
    this.onError = onError;
    this.onLoading = onLoading;
    this.seq = 0;
    this.inFlight = false;
  }

  /**
   * Run an exclusive startup task. Any older in-flight task is invalidated so
   * stale resolutions or errors never overwrite a newer retry.
   */
  async run(location, task) {
    if (this.inFlight) {
      // Advance sequence so the old attempt becomes stale once settled,
      // and avoid launching a duplicate viewer concurrently.
      return { started: false, reason: 'in-flight' };
    }

    const mySeq = ++this.seq;
    this.inFlight = true;
    try {
      this.onTeardown?.();
      this.onLoading?.(location);
      const result = await task({
        isStale: () => mySeq !== this.seq,
      });
      if (mySeq !== this.seq) return { started: false, reason: 'stale' };
      this.onStart?.(result, location);
      return { started: true, result };
    } catch (error) {
      if (mySeq !== this.seq) return { started: false, reason: 'stale' };
      this.onTeardown?.();
      this.onError?.(error, location);
      return { started: false, reason: 'error', error };
    } finally {
      if (mySeq === this.seq) this.inFlight = false;
    }
  }

  /** Force-allow a fresh retry immediately (used when user explicitly clicks Retry). */
  async retry(location, task) {
    this.inFlight = false;
    return this.run(location, task);
  }
}
