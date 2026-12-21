import { Platform } from 'react-native';
import { requireOptionalNativeModule } from 'expo';

/**
 * Bridge to the car screen: Android Auto (android/ in this folder) and CarPlay
 * (ios/). The car screen is native, so the app hands it the latest battery,
 * range and position here. CarPlay has fewer functions than Android Auto: the
 * ones it lacks do nothing there. Does nothing on the web.
 */
export interface CarState {
  /** battery % */
  battery: number;
  /** battery % above the reserve (ring colour) */
  usable: number;
  rangeKm: number;
  /** kWh/100 km */
  consumption: number;
  /** km per 10 % of battery, as the phone shows it */
  per10Km: number;
  /** km driven on the drive in progress, and its minutes; 0 when no drive is running */
  drivenKm: number;
  drivenMin: number;
  /** the consumption row in the phone's words (consumption now, average under it), or "" for the standard row */
  consTitle?: string;
  consText?: string;
  /** battery temperature shown in the ring ("9 °C · Cold") and its tone, or "" when the car gives none */
  battTemp?: string;
  battTone?: 'cold' | 'ok' | 'warm' | 'hot' | '';
  /** "battery dropping fast" warning to show on the car screen, or "" */
  alert: string;
  capacityKwh: number;
  /** a drive is running */
  driving: boolean;
  /** reserve in % (0 = off) */
  reserve: number;
  /** battery % is read live from the car */
  obd: boolean;
  lat: number | null;
  lon: number | null;
  /** time of the position (ms) */
  fixTs: number | null;
  /** when this state was written (ms) */
  ts: number;
  /** Open Charge Map key */
  ocmKey: string;
  /** consumption the "Can I make it?" estimate plans with */
  planConsumption: number;
  googleKey: string;
  /** destinations used before, newest first */
  recents: { name: string; address: string; lat: number; lon: number }[];
  /** destination of the running drive, with the estimate the phone shows */
  dest: {
    name: string;
    address: string;
    lat: number;
    lon: number;
    remainingKm: number;
    minutes: number;
    arrivalPct: number;
    status: 'ok' | 'tight' | 'no';
  } | null;
  /** speed band for the background of the car picture: 0 up to 50 km/h, 1 to 90, 2 to 130, 3 faster */
  speedBand: number;
  /** the car is charging (seen over OBD) */
  charging: boolean;
  /** state of the OBD link, for the switch on the car screen */
  obdStatus: string;
  /** an adapter has been connected before, so the car screen may switch it on */
  obdSetUp: boolean;
  /** the last check of the car as lines for the car's Diagnostics screen, or null without one */
  diag: { at: number; note: string; rows: { title: string; text: string; tone: 'ok' | 'warn' | 'bad' | '' }[] } | null;
}

/** A destination picked on the car screen (route already calculated there), or a request to clear it. */
export type CarDestination =
  | { clear: true }
  | {
      clear?: false;
      name: string;
      address: string;
      lat: number;
      lon: number;
      routeKm: number;
      minutes: number;
      netM: number;
      climbM: number;
      descentM: number;
    };

const native =
  Platform.OS === 'android' || Platform.OS === 'ios'
    ? requireOptionalNativeModule<{ setState(json: string): void; takeReserve?(): number;
        takeEndDrive?(): boolean;
        takeDestination?(): string;
        takeObd?(): string;
        takeDiag?(): boolean;
        alarm?(): void;
        diagDone?(): void;
        bubbleAllowed?(): boolean;
        openBubblePermission?(): void;
        showBubble?(): void;
        hideBubble?(): void;
      }>('RangePilotCar')
    : null;

export const carScreenAvailable = !!native;

export function setCarState(state: CarState): void {
  try {
    native?.setState(JSON.stringify(state));
  } catch {
    // older build without the car part
  }
}

/** Reserve % chosen on the car screen since the last call, or null. */
export function takeCarReserve(): number | null {
  try {
    const v = native?.takeReserve?.();
    return typeof v === 'number' && v >= 0 ? v : null;
  } catch {
    return null;
  }
}

/** Destination picked or cleared on the car screen since the last call, or null. */
export function takeCarDestination(): CarDestination | null {
  if (Platform.OS !== 'android') return null;
  try {
    const raw = native?.takeDestination?.();
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (d?.clear) return { clear: true };
    if (typeof d?.lat !== 'number' || typeof d?.lon !== 'number' || typeof d?.routeKm !== 'number') return null;
    return d as CarDestination;
  } catch {
    return null;
  }
}

/** A place picked from the recent destinations on the CarPlay screen (no route yet), or a request to clear it. */
export function takeCarPlace(): { clear: true } | { clear?: false; name: string; address: string; lat: number; lon: number } | null {
  if (Platform.OS !== 'ios') return null;
  try {
    const raw = native?.takeDestination?.();
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (d?.clear) return { clear: true };
    if (typeof d?.lat !== 'number' || typeof d?.lon !== 'number') return null;
    return { name: String(d.name ?? ''), address: String(d.address ?? ''), lat: d.lat, lon: d.lon };
  } catch {
    return null;
  }
}

/** "End drive" was confirmed on the CarPlay screen since the last call. */
export function takeCarEndDrive(): boolean {
  try {
    return !!native?.takeEndDrive?.();
  } catch {
    return false;
  }
}

/** A button was tapped on the CarPlay screen: the app should come and take what was chosen. */
export function onCarAction(cb: () => void): void {
  if (Platform.OS !== 'ios') return;
  try {
    (native as any)?.addListener?.('onAction', cb);
  } catch {
    // build without the CarPlay part
  }
}

/** Sound the alarm tone (three long beeps on the media channel). Android only; nothing happens elsewhere. */
export function carAlarm(): void {
  try {
    native?.alarm?.();
  } catch {}
}

/** "Check now" was tapped on the car's Diagnostics screen since the last call. */
export function takeCarDiag(): boolean {
  try {
    return !!native?.takeDiag?.();
  } catch {
    return false;
  }
}

/** Tell the car screen that the check it asked for is over. */
export function carDiagDone(): void {
  try {
    native?.diagDone?.();
  } catch {}
}

/** OBD switched on or off on the car screen since the last call, or null. */
export function takeCarObd(): 'on' | 'off' | null {
  try {
    const v = native?.takeObd?.();
    return v === 'on' || v === 'off' ? v : null;
  } catch {
    return null;
  }
}

// ---- floating range bubble over other apps (Android) ----

export const bubbleAvailable = !!native?.showBubble;

/** The user has allowed "display over other apps" for Range Pilot. */
export function bubbleAllowed(): boolean {
  try {
    return !!native?.bubbleAllowed?.();
  } catch {
    return false;
  }
}

/** Opens the system screen where the user allows it. */
export function openBubblePermission(): void {
  try {
    native?.openBubblePermission?.();
  } catch {}
}

export function showBubble(): void {
  try {
    native?.showBubble?.();
  } catch {}
}

export function hideBubble(): void {
  try {
    native?.hideBubble?.();
  } catch {}
}

/**
 * A tick every few seconds from the native side, which also comes while the
 * app is in the background (the app's own timers stand still there on Android).
 */
export function onNativeTick(cb: () => void): void {
  if (Platform.OS !== 'android') return;
  try {
    (native as any)?.addListener?.('onTick', cb);
  } catch {
    // older native build without the clock
  }
}
