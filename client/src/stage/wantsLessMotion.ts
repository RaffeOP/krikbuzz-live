// Asks the device whether the fan wants less movement on the screen.
// Umpire.tsx and BallInFlight.tsx check it before they animate. Animations in CSS are switched off
// in index.css instead.
// Critical rule: ask again before every animation. The setting can change while the app is open.
/** True if the fan has asked their device to show less movement. */
export const wantsLessMotion = (): boolean =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;
