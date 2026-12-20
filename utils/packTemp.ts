/**
 * Battery temperature for the drive screen, on cars whose battery unit gives
 * it (see PACKS in carScan.ts; today the Forthing S7 and T5 EV).
 *
 * The battery unit is found once, with the car standing, and remembered. Its
 * temperature sensors (twenty on the S7, fifteen on the T5) are then read when the adapter connects and about
 * every ten minutes after that: read requests only, the same ones the parked
 * check sends. If the unit stops answering them the reading is given up for
 * this run of the app, so nothing keeps asking a car that does not know them.
 *
 * Driven by the OBD state changing (every battery reading), not by a timer:
 * timers stop when the app is in the background.
 */
import { kv } from './kv';
import { getObd, obdExclusive, obdMakerUnit, subscribeObd } from './obd';
import { batteryTempVerdict, findPackUnit, forgetPackLayout, readPackEnergy, readPackTemps } from './carScan';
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
/** the unit came from the car's own way of being read (T5), not from a search */
let unitFromWay = false;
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
    // A car read its own way (Forthing T5) has already named its battery unit at connection:
    // no search, and not the unit remembered from another car.
    const known = obdMakerUnit();
    if (known) {
      unit = known;
      unitFromWay = true;
    } else if (unitFromWay) {
      // another car than last time in this run of the app
      unit = undefined;
      unitFromWay = false;
    }
    if (unit === undefined) {
      const saved = await kv.getItem(UNIT_KEY);
      unit = saved && /^7E[0-7]$/.test(saved) ? saved : null;
    }
    if (!unit) {
      // Looking for the unit asks every unit of the car one question. That is only done on the
      // car it is meant for (an S7 by its name) and with the car
      // standing. On any other car the unit comes from the Diagnostics check, if at all.
      if (!/s7/i.test(Trip.getTrip()?.carName ?? '')) return;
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
      if (!known) await kv.setItem(UNIT_KEY, '');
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

// ---- energy used, from the battery unit's own counters ----

/** how often the counters are read during a drive */
const ENERGY_EVERY_MS = 9_000;
let lastEnergy: { outAh: number; regenAh: number; at: number } | null = null;
let energyTry = 0;
let energyMisses = 0;

/**
 * During a drive: reads the counters and hands the net energy since the last
 * reading to the trip (regeneration counts back). Three read requests about
 * every ten seconds; given up for this connection after three misses in a row.
 */
async function refreshEnergy(): Promise<void> {
  if (running || givenUp || !unit || energyMisses >= 3) return;
  const trip = Trip.getTrip();
  if (!trip || trip.phase !== 'driving') {
    lastEnergy = null;
    return;
  }
  const obd = getObd();
  if (obd.status !== 'connected' || obd.soc == null) return;
  if (Date.now() - energyTry < ENERGY_EVERY_MS) return;
  running = true;
  energyTry = Date.now();
  try {
    const address = unit;
    const read = await obdExclusive((raw) => readPackEnergy(raw, address));
    if (!read) {
      energyMisses++;
      return;
    }
    energyMisses = 0;
    const now = Date.now();
    const prev = lastEnergy;
    lastEnergy = { outAh: read.outAh, regenAh: read.regenAh, at: now };
    if (!prev) return;
    const dOut = read.outAh - prev.outAh; // below zero: the car was switched off and on, its counter started again
    const dRegen = read.regenAh - prev.regenAh;
    const seconds = (now - prev.at) / 1000;
    // more than the car could ever move in that time is a misread, not energy
    const limit = 0.15 * seconds + 0.2;
    if (dOut < 0 || dRegen < 0 || dOut > limit || dRegen > limit || seconds > 300) return;
    await Trip.addCarEnergy(((dOut - dRegen) * read.volts) / 1000);
  } catch {
    // adapter busy: the next battery reading tries again
  } finally {
    running = false;
  }
}

subscribeObd(() => {
  const connected = getObd().status === 'connected';
  if (!connected && wasConnected) {
    // a new connection may be another car
    givenUp = false;
    forgetPackLayout();
    lastTry = 0;
    lastEnergy = null;
    energyMisses = 0;
    if (temp) {
      temp = null;
      emit();
    }
  }
  wasConnected = connected;
  if (connected)
    refresh()
      .catch(() => {})
      .then(() => refreshEnergy())
      .catch(() => {});
});
