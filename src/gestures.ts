export function pageAtOffset(offset: number, width: number, min: number, max: number, origin = min) {
  'worklet';
  if (width <= 0) return min;
  const position = min + offset / width;
  // Anchor to the gesture start so an early label update cannot flip itself back.
  const page = position >= origin ? Math.floor(position + 0.6) : Math.ceil(position - 0.6);
  return Math.max(min, Math.min(max, page));
}
export function movedBeyondTap(x: number, y: number, startX: number, startY: number) {
  return Math.hypot(x - startX, y - startY) > 8;
}
export function canActivatePress(event: object | undefined, moved: boolean) {
  return !event || ('detail' in event && event.detail === 0) || !('pageX' in event) || !moved;
}
export const REFRESH_THRESHOLD = 64;
export function shouldRefresh(distance: number, enabled: boolean, refreshing: boolean) {
  'worklet';
  return enabled && !refreshing && distance >= REFRESH_THRESHOLD;
}
