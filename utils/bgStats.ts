import { AppState } from 'react-native';

/**
 * What happened while the app was in the background, counted since the app
 * started. Shown at the bottom of the Diagnostics screen: when the battery %
 * stands still with the app in the background, these numbers say which step
 * did not happen (no positions, no question to the car, or no answer).
 */
export const bg = {
  /** positions that came in through the live stream / through the background task */
  streamFixes: 0,
  taskFixes: 0,
  /** battery questions sent to the car, and answers that came back */
  asked: 0,
  answered: 0,
  lastAnswerAt: 0,
  /** values handed to the car screen */
  carUpdates: 0,
};

export const inBackground = () => AppState.currentState !== 'active';

export function bgLine(): string | null {
  if (!bg.streamFixes && !bg.taskFixes && !bg.asked) return null;
  const at = bg.lastAnswerAt
    ? new Date(bg.lastAnswerAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    : 'never';
  return `In the background: positions ${bg.streamFixes} + ${bg.taskFixes} · car asked ${bg.asked} · answered ${bg.answered} (last ${at}) · car screen ${bg.carUpdates}`;
}
