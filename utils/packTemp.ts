/**
 * Battery temperature for the drive screen, on cars whose battery unit gives
 * it (see PACKS in carScan.ts; today the Forthing S7).
 *
 * The battery unit is found once, with the car standing, and remembered. Its
 * twenty temperature sensors are then read when the adapter connects and about
 * every ten minutes after that: read requests only, the same ones the parked
 * check sends. If the unit stops answering them the reading is given up for
 * this run of the app, so nothing keeps asking a car that does not know them.
 *
 * Driven by the OBD state changing (every battery reading), not by a timer:
 * timers stop when the app is in the background.
 */
import { kv } from './kv';
import { getObd, obdExclusive, subscribeObd } from './obd';
import { batteryTempVerdict, findPackUnit, readPackTemps } from './carScan';
import * as Trip from './tripTracker';

const UNIT_KEY = 'ev_pack_unit';
const EVERY_MS = 10 * 60 * 1000;

export interface PackTemp {
  low: number;
  high: number;
  at: number;
}

let temp: PackTemp | null = null;
let unit: string | null | undefined; // undefined: not looked up yet
let lastTry = 0;
let running = false;
let givenUp = false;
let wasConnected = false;
const listeners = new Set<() => void>();

export function getPackTemp(): PackTemp | null {
  return temp;
}
export function subscribePackTemp(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
const emit = () => listeners.forEach((l) => l());

/** What the drive screen shows, or null when the battery is at a good temperature (or unknown). */
export function packTempNotice(t: PackTemp | null) {
  if (!t) return null;
  const v = batteryTempVerdict(t.low, t.high);
  if (v.tone === 'ok') return null;
  // the sensor that makes it cold or hot is the one shown
  const shown = t.high >= 42 ? t.high : t.low;
  return { ...v, shown };
}

/** Rolling, as far as the phone's position says. A drive that is started but standing does not count. */
function moving(): boolean {
  const snap = Trip.getSnapshot();
  return !!snap && snap.phase === 'driving' && snap.speedKmh > 3;
}

async function refresh(): Promise<void> {
  if (running || givenUp) return;
  const obd = getObd();
  if (obd.status !== 'connected' || obd.soc == null) return;
  if (Date.now() - lastTry < (temp ? EVERY_MS : 30_000)) return;
  running = true;
  lastTry = Date.now();
  try {
    if (unit === undefined) {
      const saved = await kv.getItem(UNIT_KEY);
      unit = saved && /^7E[0-7]$/.test(saved) ? saved : null;
    }
    if (!unit) {
      // looking for the unit asks every unit one question: only with the car standing
      if (moving()) return;
      unit = await obdExclusive((raw) => findPackUnit(raw));
      if (!unit) {
        givenUp = true;
        return;
      }
      await kv.setItem(UNIT_KEY, unit);
    }
    const address = unit;
    const read = await obdExclusive((raw) => readPackTemps(raw, address));
    if (!read) {
      // not this car any more, or the unit is busy: forget it and stop for now
      await kv.setItem(UNIT_KEY, '');
      unit = undefined;
      givenUp = true;
      temp = null;
      emit();
      return;
    }
    temp = { ...read, at: Date.now() };
    emit();
  } catch {
    // adapter busy or gone: the next battery reading tries again
  } finally {
    running = false;
  }
}

subscribeObd(() => {
  const connected = getObd().status === 'connected';
  if (!connected && wasConnected) {
    // a new connection may be another car
    givenUp = false;
    lastTry = 0;
    if (temp) {
      temp = null;
      emit();
    }
  }
  wasConnected = connected;
  if (connected) refresh().catch(() => {});
});
