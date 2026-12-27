// Puts the whole app together: one live connection, one login, the scoreboard, and five views.
//
// Wide screens have two halves: the ground on the left, with the score and the umpire, and next
// to it everything there is to read and do. On phones the ground is on top.
// Critical rule: the page itself never scrolls, so the score is always in sight. And a view that
// is not shown is only hidden, so a half-written chat message is still there later.
import { type ReactNode, useState } from 'react';

import { useIsLowScreen } from './hooks/useIsLowScreen';
import { useMatchSocket } from './hooks/useMatchSocket';
import { usePageChrome } from './hooks/usePageChrome';
import { useSession } from './hooks/useSession';
import { useUnreadCount } from './hooks/useUnreadCount';
import { useView, type View, VIEWS } from './hooks/useView';
import { useWicketAlerts } from './hooks/useWicketAlerts';
import { findOpenOver } from './match/openOver';
import { getKit, getSides } from './match/teams';
import { Stage } from './stage/Stage';
import { useUmpire } from './stage/useUmpire';
import { AuthDialog } from './ui/AuthDialog';
import { TelemetryDialog } from './ui/TelemetryDialog';
import { TopBar } from './ui/TopBar';
import { ViewNav } from './ui/ViewNav';
import { AdminBar } from './views/AdminBar';
import { AskView } from './views/AskView';
import { ChatView } from './views/ChatView';
import { FeedView } from './views/FeedView';
import { NumbersView } from './views/NumbersView';
import { PredictView } from './views/PredictView';

const MATCH_ID = 'demo';

interface ViewFrameProps {
  id: View;
  active: View;
  // Chat and Ask keep their input at the bottom and scroll only the part above it.
  hasOwnScroll?: boolean;
  children: ReactNode;
}

function ViewFrame({ id, active, hasOwnScroll = false, children }: ViewFrameProps) {
  const label = VIEWS.find((view) => view.id === id)?.label;
  return (
    <section
      aria-label={label}
      hidden={id !== active}
      // Something that scrolls must be reachable by keyboard, even if nothing in it can be clicked.
      tabIndex={hasOwnScroll ? undefined : 0}
      // "relative" keeps the hidden labels for screen readers inside this box. They are placed
      // absolutely. Without it they would hang on the page itself and make it scroll into nothing.
      className={`relative h-full -outline-offset-4 ${hasOwnScroll ? '' : 'overflow-y-auto'}`}
    >
      <div className={`mx-auto max-w-2xl px-4 pt-5 lg:mx-0 lg:px-8 lg:pt-6 ${hasOwnScroll ? 'h-full' : 'pb-10'}`}>
        {children}
      </div>
    </section>
  );
}

/** Holds everything more than one view needs, and passes it down. */
export function App() {
  const { state, status, telemetry, liveBall, hasLoadError, reload } = useMatchSocket(MATCH_ID);
  const { match, scorecard, balls, summary, leaderboard, chat, finishedOver, lastSeq } = state;
  const session = useSession();
  const { alerts, toggle: toggleAlerts } = useWicketAlerts(liveBall);
  const { call, replay, teach } = useUmpire(liveBall);
  const view = useView();
  const isLowScreen = useIsLowScreen();
  const unreadCount = useUnreadCount(chat, view === 'chat');
  const [openDialog, setOpenDialog] = useState<'auth' | 'telemetry' | null>(null);

  const openAuth = () => setOpenDialog('auth');
  const closeDialog = () => setOpenDialog(null);
  const [battingTeam] = getSides(match?.team_a ?? 'India', match?.team_b ?? '', scorecard?.currentInnings ?? 1);
  usePageChrome(scorecard, battingTeam, getKit(battingTeam));
  const openOver =
    match && scorecard ? findOpenOver(scorecard, balls.at(-1), match.overs_limit) : null;

  return (
    <div
      data-batting={getKit(battingTeam)}
      className="grid h-dvh grid-rows-[auto_minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_clamp(27rem,46%,44rem)] lg:grid-rows-[auto_minmax(0,1fr)]"
    >
      <Stage
        match={match}
        scorecard={scorecard}
        balls={balls}
        liveBall={liveBall}
        call={call}
        onReplay={replay}
        onTeach={teach}
        isCompact={view !== 'feed' || isLowScreen}
        topBar={
          <TopBar
            status={status}
            onOpenTelemetry={() => setOpenDialog('telemetry')}
            alerts={alerts}
            onToggleAlerts={() => void toggleAlerts()}
            session={session}
            onLogIn={openAuth}
          />
        }
        className="lg:row-span-2"
      />

      <main className="flex min-h-0 min-w-0 flex-col lg:col-start-2 lg:row-start-2">
        {status === 'offline' ? (
          <p role="alert" className="shrink-0 bg-ink px-4 py-2.5 font-medium text-chalk lg:px-8">
            {scorecard
              ? 'Offline — showing last saved scorecard'
              : 'Offline — connect once to load the match'}
          </p>
        ) : null}
        <div className="min-h-0 flex-1">
          <ViewFrame id="feed" active={view}>
            {session.user?.role === 'admin' ? <AdminBar matchId={MATCH_ID} session={session} /> : null}
            <FeedView balls={balls} summary={summary} isLoading={status === 'connecting' || status === 'reconnecting'} onReplay={replay} />
          </ViewFrame>
          <ViewFrame id="numbers" active={view}>
            <NumbersView match={match} scorecard={scorecard} balls={balls} />
          </ViewFrame>
          <ViewFrame id="predict" active={view}>
            <PredictView
              matchId={MATCH_ID}
              scorecard={scorecard}
              balls={balls}
              openOver={openOver}
              finishedOver={finishedOver}
              leaderboard={leaderboard}
              hasLoadError={hasLoadError}
              onRetryLoad={reload}
              session={session}
              onLogIn={openAuth}
            />
          </ViewFrame>
          <ViewFrame id="chat" active={view} hasOwnScroll>
            <ChatView
              matchId={MATCH_ID}
              messages={chat}
              hasLoadError={hasLoadError}
              onRetryLoad={reload}
              isVisible={view === 'chat'}
              session={session}
              onLogIn={openAuth}
            />
          </ViewFrame>
          <ViewFrame id="ask" active={view} hasOwnScroll>
            <AskView matchId={MATCH_ID} />
          </ViewFrame>
        </div>
      </main>

      <ViewNav
        active={view}
        unreadCount={unreadCount}
        className="pb-safe border-t border-rule bg-chalk p-1 lg:col-start-2 lg:row-start-1 lg:border-t-0 lg:border-b lg:px-4 lg:py-3"
      />

      {openDialog === 'auth' ? <AuthDialog session={session} onClose={closeDialog} /> : null}
      {openDialog === 'telemetry' ? (
        <TelemetryDialog status={status} lastSeq={lastSeq} telemetry={telemetry} onClose={closeDialog} />
      ) : null}
    </div>
  );
}
