/** Preserve the first cancellation source without changing either signal. */
export function observeNovelRequestCancellation(caller, deadline) {
  let first = null;
  const onCaller = () => { first ??= { source: "caller", at: new Date().toISOString(), reasonName: caller.reason?.name ?? null }; };
  const onDeadline = () => { first ??= { source: "deadline", at: new Date().toISOString(), reasonName: deadline.reason?.name ?? null }; };
  if (caller?.aborted) onCaller();
  if (deadline.aborted) onDeadline();
  caller?.addEventListener("abort", onCaller, { once: true });
  deadline.addEventListener("abort", onDeadline, { once: true });
  return {
    snapshot: () => first ?? { source: "provider-or-transport", at: new Date().toISOString(), reasonName: null },
    dispose: () => {
      caller?.removeEventListener("abort", onCaller);
      deadline.removeEventListener("abort", onDeadline);
    },
  };
}
