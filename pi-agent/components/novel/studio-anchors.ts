/** Build a DOM range without modifying the editor's HTML or selection. */
export function quoteRange(root: HTMLElement, quote: string): Range | null {
  if (!quote) return null;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: Array<{ node: Text; start: number; end: number }> = [];
  let text = "", node: Node | null;
  while ((node = walker.nextNode())) {
    const hidden = node.parentElement?.closest("button,[aria-hidden=true]");
    if (hidden && root.contains(hidden)) continue;
    const start = text.length;
    text += node.textContent;
    nodes.push({ node: node as Text, start, end: text.length });
  }
  const start = text.indexOf(quote), end = start + quote.length;
  if (start < 0 || text.indexOf(quote, start + 1) >= 0) return null;
  const first = nodes.find(n => n.start <= start && n.end > start);
  const last = nodes.find(n => n.start < end && n.end >= end);
  if (!first || !last) return null;
  const range = document.createRange();
  range.setStart(first.node, start - first.start);
  range.setEnd(last.node, end - last.start);
  return range;
}
