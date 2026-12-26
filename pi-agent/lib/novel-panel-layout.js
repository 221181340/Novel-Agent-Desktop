const clamp = (value, min, max) => Math.min(Math.max(Math.round(value), min), max);

// Reserve space for the manuscript even when both rails are dragged wider.
// At <= 820px the directory is an overlay; at <= 640px so is the assistant.
function fitNovelPanelWidths(widths, windowWidth) {
  if (windowWidth <= 820) {
    return {
      left: clamp(widths.left, 220, Math.min(320, windowWidth * 0.82)),
      right: clamp(widths.right, 300, Math.floor(windowWidth * (windowWidth <= 640 ? 0.92 : 0.44))),
    };
  }
  const left = clamp(widths.left, 160, Math.min(320, windowWidth - 360 - 300));
  return { left, right: clamp(widths.right, 300, Math.min(640, windowWidth - left - 360)) };
}

function getDefaultNovelPanelWidths(windowWidth) {
  return fitNovelPanelWidths({
    left: clamp(windowWidth * 0.16, 220, 280),
    right: clamp(windowWidth * 0.28, 360, 560),
  }, windowWidth);
}

module.exports = { fitNovelPanelWidths, getDefaultNovelPanelWidths };
