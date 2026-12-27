// The two button styles of the app, as class names for className.
// "Main" is for the one thing a view is about, "quiet" for everything next to it.
// They are strings and not components, because some of the buttons are links or submit a form.
// Critical rule: both are at least 44 pixels high, so they can be hit with a thumb.
const SHARED =
  'inline-flex min-h-11 items-center justify-center rounded-lg px-4 font-semibold transition-[background-color,transform] duration-150 active:scale-[0.98]';

export const MAIN_BUTTON = `${SHARED} bg-ink text-chalk hover:bg-ink/85 disabled:bg-rule disabled:text-ink-soft`;
export const QUIET_BUTTON = `${SHARED} bg-wash text-ink hover:bg-rule disabled:text-ink-soft`;
