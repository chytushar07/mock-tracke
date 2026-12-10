// Event type constants shared by codec, metrics and extension. See SPEC §2.
export const EV = Object.freeze({
  Q_ENTER: 1, Q_LEAVE: 2, SELECT: 3, CLEAR: 4, TEXT: 5, MARK: 6, UNMARK: 7,
  FOCUS_LOST: 8, FOCUS_GAIN: 9, IDLE_START: 10, IDLE_END: 11, HOVER_OPT: 12,
  SCROLL: 13, SUBMIT: 14, PAUSE: 15, CALC: 16,
});
export const EV_NAME = Object.freeze(Object.fromEntries(Object.entries(EV).map(([k, v]) => [v, k])));
