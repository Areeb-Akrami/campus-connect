export interface MemorySnapshot {
  rssMB: number;
  heapUsedMB: number;
  heapTotalMB: number;
  externalMB: number;
  arrayBuffersMB: number;
  softLimitMB: number;
  hardLimitMB: number;
  containerLimitMB: number;
  pressure: 'normal' | 'elevated' | 'critical';
}

export function getMemoryBudget() {
  const containerLimitMB = Number(process.env.MEMORY_LIMIT_MB || 500);
  const softLimitMB = Number(process.env.MEMORY_SOFT_LIMIT_MB || Math.min(310, Math.floor(containerLimitMB * 0.62)));
  const hardLimitMB = Number(process.env.MEMORY_HARD_LIMIT_MB || Math.min(390, Math.floor(containerLimitMB * 0.78)));
  return { containerLimitMB, softLimitMB, hardLimitMB };
}

export function getMemorySnapshot(): MemorySnapshot {
  const m = process.memoryUsage();
  const { containerLimitMB, softLimitMB, hardLimitMB } = getMemoryBudget();
  const rssMB = Number((m.rss / 1048576).toFixed(1));
  const heapUsedMB = Number((m.heapUsed / 1048576).toFixed(1));
  const heapTotalMB = Number((m.heapTotal / 1048576).toFixed(1));
  const externalMB = Number((m.external / 1048576).toFixed(1));
  const arrayBuffersMB = Number((m.arrayBuffers / 1048576).toFixed(1));
  const pressure: MemorySnapshot['pressure'] =
    rssMB >= hardLimitMB ? 'critical' : rssMB >= softLimitMB ? 'elevated' : 'normal';
  return {
    rssMB,
    heapUsedMB,
    heapTotalMB,
    externalMB,
    arrayBuffersMB,
    softLimitMB,
    hardLimitMB,
    containerLimitMB,
    pressure,
  };
}

export function isLowMemoryEnvironment(): boolean {
  return (
    process.env.LOW_MEMORY_MODE === '1' ||
    process.env.RENDER === 'true' ||
    process.env.SKIP_SYNC_DIAGRAM_EXTRACTION === '1'
  );
}

/**
 * Encourages GC (if exposed with --expose-gc) and yields to the event loop
 * so health checks, login, and concurrent reads stay responsive.
 */
export async function yieldAndTrimMemory(delayMs = 20): Promise<MemorySnapshot> {
  if (typeof globalThis.gc === 'function') {
    try {
      globalThis.gc();
    } catch {
      // ignore
    }
  }
  await new Promise((resolve) => setTimeout(resolve, delayMs));
  return getMemorySnapshot();
}

/**
 * Waits briefly for RSS to drop below the hard limit before starting a heavy batch.
 * Returns false if memory remains critical (caller should pause/checkpoint cleanly rather than crash).
 */
export async function waitForMemoryHeadroom(maxWaitMs = 4000): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start <= maxWaitMs) {
    const snap = getMemorySnapshot();
    if (snap.pressure !== 'critical') return true;
    await yieldAndTrimMemory(250);
  }
  return getMemorySnapshot().pressure !== 'critical';
}
