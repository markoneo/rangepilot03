import { bg, inBackground } from './bgStats';
import { AppState as RNAppState, Platform } from 'react-native';
import * as Trip from './tripTracker';
import { getPackTemp } from './packTemp';
import { batteryTempVerdict } from './carScan';
import { loadAppState, loadCarSettings, loadPrefs, savePrefs } from './storage';
import { destinationRemainingKm, rangeFor } from './trackCore';
import { computeRoute, estimateArrival, loadRecentPlaces, rememberPlace, routeElevation } from './maps';
import { connectObd, disconnectObd, getObd, obdEnabled } from './obd';
import { diagnose, lastDiagnosis, notMeasured, scanBlocked, summarize, voltageVerdict, type Diagnosis } from './carScan';
import {
  carDiagDone,
  takeCarDiag,
  bubbleAllowed,
  carScreenAvailable,
  hideBubble,
  onCarAction,
  setCarState,
  showBubble,
  takeCarDestination,
  takeCarEndDrive,
  takeCarObd,
  takeCarPlace,
  takeCarReserve,
  type CarState,
} from '../modules/range-pilot-car';

/**
 * Android Auto and CarPlay: the car screen (range, battery, consumption…) is
 * native, so the latest battery, range, consumption and position are handed
 * over here. During a drive that is the live drive; otherwise the values from
 * the home screen. Does nothing on the web.
 */

const DRIVE_EVERY_MS = 5000;
const IDLE_EVERY_MS = 30000;

let lastKey = '';
let lastSentAt = 0;
let busy = false;
let recents: CarState['recents'] = [];
let recentsAt = 0;
let speedBand = 0;
let diagNote = '';
let diagBusy = false;

const CAR_PLATFORM = Platform.OS === 'android' || Platform.OS === 'ios';
let carRouting = false;

/**
 * CarPlay: a recent destination was tapped on the car screen. The route is
 * calculated here (the car screen has none), like on the phone's drive screen.
 */
async function routeFromCar(p: { name: string; address: string; lat: number; lon: number }) {
  if (carRouting) return;
  carRouting = true;
  try {
    const t = Trip.getTrip();
    if (!t?.lastFix) return;
    const r = await computeRoute({ lat: t.lastFix.lat, lon: t.lastFix.lon }, { lat: p.lat, lon: p.lon });
    if (!r) return;
    const el = await routeElevation(r.points);
    if (!Trip.getTrip()) return;
    await Trip.setDestination({
      name: p.name,
      address: p.address,
      lat: p.lat,
      lon: p.lon,
      routeKm: r.km,
      minutes: r.minutes,
      netM: el?.netM ?? 0,
      climbM: el?.climbM ?? 0,
      descentM: el?.descentM ?? 0,
      atDistanceKm: Trip.getTrip()?.distanceKm ?? 0,
      computedAt: Date.now(),
    });
    await rememberPlace(p);
    recentsAt = 0;
  } catch {
    // no route: the car screen keeps what it showed
  } finally {
    carRouting = false;
    sync(true);
  }
}

/** The last check of the car as lines for the car's Diagnostics screen: the most important first. */
function diagRows(d: Diagnosis, batteryPct: number, live: boolean): NonNullable<CarState['diag']>['rows'] {
  const rows: NonNullable<CarState['diag']>['rows'] = [];
  const sum = summarize(d);
  if (sum.active.length) {
    rows.push({ title: 'Fault codes', text: `${sum.active.length} active: ${sum.active.join(', ')}`, tone: 'bad' });
  } else if (sum.stored.length) {
    rows.push({ title: 'Fault codes', text: `${sum.stored.length} stored, none active · ${sum.stored.join(', ')}`, tone: 'warn' });
  } else {
    rows.push({ title: 'Fault codes', text: sum.unchecked ? 'None found' : 'None', tone: 'ok' });
  }
  if (d.volts != null) {
    const v = voltageVerdict(d.volts);
    rows.push({ title: '12 V battery', text: `${d.volts.toFixed(1)} V · ${v.text.replace(/\.$/, '')}`, tone: v.tone });
  }
  rows.push({ title: 'Drive battery', text: `${Math.round(batteryPct)}% · ${live ? 'live from the car' : 'estimated'}`, tone: '' });
  const coolant = d.values.find((v) => v.pid === '05' && !notMeasured(v))?.value;
  const outside = d.values.find((v) => v.pid === '46' && !notMeasured(v))?.value;
  const temps = [coolant ? `Coolant ${coolant}` : '', outside ? `outside ${outside}` : ''].filter(Boolean).join(' · ');
  if (temps) rows.push({ title: 'Temperatures at the last check', text: temps, tone: '' });
  if (d.units.length) rows.push({ title: 'Control units', text: `${d.units.length} answering`, tone: '' });
  return rows;
}

/** "Check now" on the car screen: run the check when the car is parked, or leave a line saying why not. */
function carAskedForCheck() {
  if (diagBusy) return;
  const blocked = scanBlocked();
  if (blocked) {
    diagNote = blocked;
    carDiagDone();
    return;
  }
  diagBusy = true;
  diagNote = '';
  diagnose()
    .catch((e: any) => {
      diagNote = e?.message ?? 'The check did not finish.';
    })
    .finally(() => {
      diagBusy = false;
      carDiagDone();
      sync(true);
    });
}

/**
 * Speed band for the background of the car picture. A band is only left once
 * the speed is clearly past its edge, so the picture does not flip back and
 * forth while driving right at 50, 90 or 130 km/h.
 */
const BAND_EDGES = [50, 90, 130];
const BAND_SLACK = 4;
function bandFor(kmh: number, current: number): number {
  let band = current;
  while (band < 3 && kmh >= BAND_EDGES[band] + BAND_SLACK) band++;
  while (band > 0 && kmh < BAND_EDGES[band - 1] - BAND_SLACK) band--;
  return band;
}

async function sync(force = false) {
  if (busy) return;
  const now = Date.now();
  let snap = Trip.getSnapshot();
  let trip = Trip.getTrip();
  const driving = !!(snap && trip);
  if (!force && now - lastSentAt < (driving ? DRIVE_EVERY_MS : IDLE_EVERY_MS)) return;
  busy = true;
  lastSentAt = now;
  try {
    // reserve changed on the car screen: the running drive, or the default for the next one
    const picked = takeCarReserve();
    if (picked != null) {
      if (driving) {
        await Trip.setReserve(picked);
      } else {
        const prefs = await loadPrefs();
        await savePrefs({ ...prefs, defaultReserve: picked });
      }
    }
    // destination picked or cleared on the car screen
    const picked2 = takeCarDestination();
    if (picked2) {
      if (picked2.clear) {
        if (driving) await Trip.setDestination(null);
      } else {
        const { name, address, lat, lon, routeKm, minutes, netM, climbM, descentM } = picked2;
        await rememberPlace({ name, address, lat, lon });
        recentsAt = 0;
        if (driving) {
          await Trip.setDestination({
            name,
            address,
            lat,
            lon,
            routeKm,
            minutes,
            netM,
            climbM,
            descentM,
            atDistanceKm: Trip.getTrip()?.distanceKm ?? 0,
            computedAt: now,
          });
        }
      }
    }
    // CarPlay: a recent destination picked or removed, or the drive ended, on the car screen
    const place = takeCarPlace();
    if (place && driving) {
      if (place.clear) await Trip.setDestination(null);
      else routeFromCar(place);
    }
    if (takeCarEndDrive() && Trip.getTrip()) {
      // like "Finish drive" on the phone without a typed end battery
      await Trip.finishTrip(null);
    }
    // OBD switched on or off on the car screen (only an adapter used before can be switched on from there)
    const obdWant = takeCarObd();
    if (obdWant === 'off') disconnectObd();
    else if (obdWant === 'on' && (await obdEnabled())) connectObd().catch(() => {});
    if (takeCarDiag()) carAskedForCheck();
    const lastDiag = await lastDiagnosis().catch(() => null);
    if (now - recentsAt > 60000) {
      recents = (await loadRecentPlaces()).slice(0, 6);
      recentsAt = now;
    }
    snap = Trip.getSnapshot();
    trip = Trip.getTrip();
    const obd = getObd();
    speedBand = snap && trip ? bandFor(snap.speedKmh, speedBand) : 0;
    const shared = {
      speedBand,
      charging: obd.charging,
      obdStatus: obd.status,
      obdSetUp: await obdEnabled().catch(() => false),
      ts: now,
      ocmKey: process.env.EXPO_PUBLIC_OCM_KEY || '',
      googleKey: process.env.EXPO_PUBLIC_GOOGLE_MAPS_KEY || '',
      recents,
    };
    let state: CarState;
    if (snap && trip) {
      const fix = trip.lastFix;
      // same figures as the arrival card on the phone's drive screen
      const plan = snap.obdLive ? snap.flatConsumption : snap.consumption;
      let dest: CarState['dest'] = null;
      const d = trip.destination;
      if (d) {
        const remaining = destinationRemainingKm(trip) ?? d.routeKm;
        const frac = d.routeKm > 0 ? remaining / d.routeKm : 0;
        const est = estimateArrival({
          capacityKwh: trip.batteryCapacity,
          batteryPct: snap.battery,
          consumption: plan,
          reservePct: snap.reservePercent,
          km: remaining,
          netM: d.netM * frac,
        });
        dest = {
          name: d.name,
          address: d.address,
          lat: d.lat,
          lon: d.lon,
          remainingKm: remaining,
          minutes: d.minutes * frac,
          arrivalPct: est.arrivalPct,
          status: est.status,
        };
      }
      state = {
        battery: Math.max(0, Math.min(100, snap.battery)),
        usable: snap.usableBattery,
        rangeKm: Math.max(0, snap.rangeKm),
        consumption: snap.recentConsumption ?? snap.consumption,
        alert: snap.fastDrop
          ? `${snap.fastDrop.pct.toFixed(1)}% in the last ${snap.fastDrop.overKm.toFixed(1)} km`
          : '',
        // km per 10 % as the phone's drive screen shows it: from the consumption the range is calculated with
        per10Km: snap.consumption > 0 ? (trip.batteryCapacity * 0.1 * 100) / snap.consumption : 0,
        drivenKm: snap.distanceKm,
        drivenMin: snap.elapsedSec / 60,
        ...carConsRow(snap),
        ...carBattTemp(),
        capacityKwh: trip.batteryCapacity,
        driving: true,
        reserve: snap.reservePercent,
        obd: snap.obdLive,
        lat: fix ? fix.lat : null,
        lon: fix ? fix.lon : null,
        fixTs: fix ? fix.ts : null,
        planConsumption: plan,
        dest,
        diag: null,
        ...shared,
      };
    } else {
      const [car, app, prefs] = await Promise.all([loadCarSettings(), loadAppState(), loadPrefs()]);
      if (!car || !app) return;
      const reserve = prefs.defaultReserve || 0;
      state = {
        battery: app.batteryPercentage,
        usable: Math.max(0, app.batteryPercentage - reserve),
        rangeKm: rangeFor(car.batteryCapacity, app.batteryPercentage, app.consumption, reserve),
        consumption: app.consumption,
        per10Km: app.consumption > 0 ? (car.batteryCapacity * 0.1 * 100) / app.consumption : 0,
        drivenKm: 0,
        drivenMin: 0,
        alert: '',
        capacityKwh: car.batteryCapacity,
        driving: false,
        reserve,
        obd: false,
        lat: null,
        lon: null,
        fixTs: null,
        planConsumption: app.consumption,
        dest: null,
        diag: null,
        ...shared,
      };
    }
    state.diag =
      lastDiag || diagNote
        ? { at: lastDiag?.at ?? 0, note: diagNote, rows: lastDiag ? diagRows(lastDiag, state.battery, state.obd) : [] }
        : null;
    // the position moves all the time: only write when something the car shows has changed
    const key = [
      Math.round(state.battery),
      Math.round(state.usable),
      Math.round(state.rangeKm),
      state.consumption.toFixed(1),
      Math.round(state.per10Km),
      Math.round(state.drivenKm),
      state.consTitle ?? '',
      state.consText ?? '',
      state.battTemp ?? '',
      state.alert,
      state.capacityKwh,
      state.driving,
      state.reserve,
      state.obd,
      state.lat != null ? state.lat.toFixed(3) : '',
      state.lon != null ? state.lon.toFixed(3) : '',
      state.ocmKey ? 1 : 0,
      state.googleKey ? 1 : 0,
      state.planConsumption.toFixed(1),
      state.recents.map((r) => r.name).join(','),
      state.dest ? `${state.dest.name}|${Math.round(state.dest.arrivalPct)}|${state.dest.status}|${Math.round(state.dest.remainingKm)}` : '',
      state.speedBand,
      state.charging,
      state.obdStatus,
      state.obdSetUp,
      state.diag ? `${state.diag.at}|${state.diag.note}|${state.diag.rows.map((r) => r.text).join(';')}` : '',
    ].join('|');
    if (key === lastKey) return;
    lastKey = key;
    setCarState(state);
    if (inBackground()) bg.carUpdates++;
  } catch {
    // never let the car screen disturb the drive
  } finally {
    busy = false;
  }
}

/** Hand the latest state to the car screen right away (after a setting that it shows was changed). */
/** Battery temperature for the car screen's ring, always shown when the car gives it (green when it is fine). */
function carBattTemp(): { battTemp: string; battTone: 'cold' | 'ok' | 'warm' | 'hot' | '' } {
  const t = getPackTemp();
  if (!t) return { battTemp: '', battTone: '' };
  const v = batteryTempVerdict(t.low, t.high);
  const hotSide = t.high >= 42;
  const shown = hotSide ? t.high : t.low;
  const tone = v.tone === 'ok' ? 'ok' : hotSide ? (v.tone === 'bad' ? 'hot' : 'warm') : 'cold';
  return { battTemp: `${Math.round(shown)} °C · ${v.label}`, battTone: tone };
}

/** The car screen's consumption row when the car counts its own energy: now on top, the drive under it. */
function carConsRow(snap: Trip.Snapshot): { consTitle: string; consText: string } {
  if (!snap.obdLive || snap.carKwh == null) return { consTitle: '', consText: '' };
  const now =
    snap.carNowCons != null
      ? `${snap.carNowCons.toFixed(1)} kWh/100 km now`
      : snap.carNowKw != null
        ? `${snap.carNowKw.toFixed(1)} kW now`
        : 'Consumption';
  const avg = snap.carAvgCons != null ? `average ${snap.carAvgCons.toFixed(1)} · ` : '';
  return { consTitle: now, consText: `${avg}${snap.carKwh.toFixed(1)} kWh this drive` };
}

export function refreshCarScreen() {
  if (CAR_PLATFORM && carScreenAvailable) sync(true);
}

/**
 * The floating range bubble: shown while a drive is running and the app is in
 * the background (Google Maps, Waze… in front), when switched on in Settings.
 */
let bubbleShown = false;
export async function syncBubble() {
  let want = false;
  try {
    if (RNAppState.currentState !== 'active' && Trip.getTrip()) {
      const prefs = await loadPrefs();
      want = !!prefs.rangeBubble && bubbleAllowed();
    }
  } catch {
    want = false;
  }
  if (want === bubbleShown) return;
  bubbleShown = want;
  if (want) showBubble();
  else hideBubble();
}

if (CAR_PLATFORM && carScreenAvailable) {
  // a tap on the CarPlay screen: answer at once
  onCarAction(() => {
    sync(true);
  });
  // also runs with the app in the background: every GPS fix of a drive ends up here
  Trip.subscribe(() => {
    sync();
    // drive finished while in the background: take the bubble away
    if (bubbleShown && !Trip.getTrip()) syncBubble();
  });
  setInterval(sync, DRIVE_EVERY_MS);
  RNAppState.addEventListener('change', () => {
    sync(true);
    syncBubble();
  });
  Trip.loadActiveTrip()
    .catch(() => null)
    .then(() => sync(true));
}
