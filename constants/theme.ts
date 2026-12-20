import { Appearance } from 'react-native';

/**
 * Colours follow the phone's light / dark setting, read once when the app opens
 * (the styles are built once, so a change applies the next time the app starts).
 */
const DARK = {
  bg: '#0B0C0E',
  card: '#1A1C20',
  cardHi: '#25282D',
  border: '#2C2F34',
  borderHi: '#3A3E44',
  text: '#F4F5F6',
  textDim: '#A9AEB4',
  textMute: '#7C8288',
  // The single accent (icons, bars, small text). Still called "blue" across the app; it is green.
  blue: '#3DF2A0',
  blueDim: '#12261B',
  /** Text and icons on top of a button */
  onAccent: '#FFFFFF',
  /** Filled buttons */
  btn: '#0A7A4A',
  green: '#3DF2A0',
  greenDim: '#0F1F17',
  amber: '#F5C04A',
  amberDim: '#2E2108',
  orange: '#F97316',
  orangeDim: '#33190A',
  red: '#EF4444',
  redDim: '#2E1212',
};

const LIGHT: typeof DARK = {
  bg: '#F3F4F5',
  card: '#FFFFFF',
  cardHi: '#E9EBEE',
  border: '#E3E5E8',
  borderHi: '#D5D8DC',
  text: '#111314',
  textDim: '#575D62',
  textMute: '#7A8086',
  blue: '#0B6B3F',
  blueDim: '#E3F1EA',
  onAccent: '#FFFFFF',
  btn: '#0B6B3F',
  green: '#0B6B3F',
  greenDim: '#E3F1EA',
  amber: '#8A5A00',
  amberDim: '#FBF1DC',
  orange: '#B4470E',
  orangeDim: '#FCE9DF',
  red: '#C62828',
  redDim: '#FBE4E4',
};

export const isDark = Appearance.getColorScheme() !== 'light';
export const C = isDark ? DARK : LIGHT;

export const F = {
  regular: 'Montserrat-Regular',
  medium: 'Montserrat-Medium',
  semibold: 'Montserrat-SemiBold',
  bold: 'Montserrat-SemiBold',
  /** Big numbers and screen titles: thin, like the car's own screens */
  display: 'Montserrat-Light',
  displayBold: 'Montserrat-Regular',
};

export function batteryColor(pct: number): string {
  if (pct >= 50) return C.green;
  if (pct >= 20) return C.amber;
  return C.red;
}

export function fmtMoney(amount: number, currency: string): string {
  const v = amount.toFixed(2);
  return currency.length <= 1 ? `${currency}${v}` : `${v} ${currency}`;
}
