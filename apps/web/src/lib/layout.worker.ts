/// <reference lib="webworker" />
// Runs ELK off the main thread so typing stays smooth on big diagrams.
// elkjs's bundled build installs its own `self.onmessage` when it loads inside a worker (it thinks it *is*
// the ELK worker) and answers with numeric ids, so our protocol is tagged and uses addEventListener.
import { layoutDiagram, type Diagram } from '@diagrammar/core';

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.addEventListener('message', async (e: MessageEvent<{ __fd?: number; diagram: Diagram }>) => {
  const id = e.data?.__fd;
  if (typeof id !== 'number') return;
  e.stopImmediatePropagation();
  try {
    const layout = await layoutDiagram(e.data.diagram);
    // Core loads ELK on the first layout, and ELK then installs its handler: take it off again.
    scope.onmessage = null;
    scope.postMessage({ __fd: id, layout });
  } catch (err) {
    scope.postMessage({ __fd: id, error: (err as Error).message });
  }
});
// Keep ELK's own handler from answering (and confusing the main thread with) our messages. ELK loads lazily
// (on the first layout), so this is repeated after each layout; stopImmediatePropagation above covers the gap.
scope.onmessage = null;
