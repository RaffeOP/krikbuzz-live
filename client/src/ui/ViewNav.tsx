// The five views as plain words: at the bottom of a phone, above the text on a wide screen.
// App.tsx places it.
// Critical rule: they are real links (#chat) and not buttons, so the back button works and a view
// can be opened in a new tab.
import { type View, VIEWS } from '../hooks/useView';

interface ViewNavProps {
  active: View;
  unreadCount: number;
  className: string;
}

/** `unreadCount` appears next to "Chat". 0 shows nothing, more than 9 shows "9+". */
export function ViewNav({ active, unreadCount, className }: ViewNavProps) {
  return (
    <nav aria-label="Views" className={className}>
      <ul className="mx-auto flex max-w-2xl justify-between lg:mx-0 lg:justify-start lg:gap-1">
        {VIEWS.map(({ id, label }) => {
          const hasUnread = id === 'chat' && unreadCount > 0;
          return (
            <li key={id} className="flex-1 lg:flex-none">
              <a
                href={`#${id}`}
                aria-current={active === id ? 'page' : undefined}
                className="flex min-h-12 items-center justify-center gap-1.5 rounded-lg px-1 font-medium text-ink-soft transition-colors duration-150 -outline-offset-2 hover:text-ink active:bg-wash sm:px-4 aria-[current=page]:bg-side aria-[current=page]:font-semibold aria-[current=page]:text-ink"
              >
                {label}
                {hasUnread ? (
                  <span className="figures font-semibold text-ink">
                    {unreadCount > 9 ? '9+' : unreadCount}
                    <span className="sr-only"> unread</span>
                  </span>
                ) : null}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
