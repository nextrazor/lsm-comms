export function toInvertedIndex(chronologicalIndex: number, totalLength: number): number {
  if (totalLength <= 0 || chronologicalIndex < 0 || chronologicalIndex >= totalLength) return -1;
  return totalLength - 1 - chronologicalIndex;
}

export interface InvertedFeedScrollInput {
  contentOffsetY: number;
  contentHeight: number;
  viewportHeight: number;
  hasMoreNewer: boolean;
  hasMoreOlder: boolean;
  loadingOlder: boolean;
  loadingNewer: boolean;
  suppressAutoScroll: boolean;
}

export interface InvertedFeedScrollMetrics {
  distBottom: number;
  distTop: number;
  nearBottom: boolean;
  showScrollBottom: boolean;
  shouldLoadOlder: boolean;
  shouldLoadNewer: boolean;
}

export function computeInvertedFeedScrollMetrics(
  input: InvertedFeedScrollInput,
): InvertedFeedScrollMetrics {
  const distBottom = Math.max(0, input.contentOffsetY);
  const distTop = Math.max(0, input.contentHeight - (input.contentOffsetY + input.viewportHeight));
  const nearBottom = distBottom < 90 && !input.hasMoreNewer;
  const showScrollBottom = distBottom > 120 || input.hasMoreNewer;
  const shouldLoadOlder =
    input.contentHeight > 0 &&
    distTop < 180 &&
    input.hasMoreOlder &&
    !input.loadingOlder &&
    !input.suppressAutoScroll;
  const shouldLoadNewer =
    distBottom < 180 && input.hasMoreNewer && !input.loadingNewer && !input.suppressAutoScroll;
  return {
    distBottom,
    distTop,
    nearBottom,
    showScrollBottom,
    shouldLoadOlder,
    shouldLoadNewer,
  };
}
