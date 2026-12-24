/** Single place to change the product name and colours. */
export const APP_NAME = 'MED ALERT';

/**
 * Bright sky blue palette. Text is deep blue; black is not used anywhere.
 * White on `blue` is readable only for large or bold text (3.3 to 1). Use
 * `blueDark` behind small white text and for blue text.
 */
export const colors = {
  navy: '#0B3F70',
  blue: '#0A93EB',
  blueDark: '#006DBB',
  blueSoft: '#DDF2FF',
  sky: '#F2FAFF',
  white: '#FFFFFF',
  text: '#0B3F70',
  textMuted: '#3F6484',
  border: '#BFDFF5',
  green: '#1B7A4B',
  greenSoft: '#E5F4EC',
  amber: '#8F5600',
  amberSoft: '#FDF1DC',
  red: '#C3282D',
  redDark: '#A01F24',
  redSoft: '#FCEBEB',
} as const;

/** The app is for the United States first. Change this before launching elsewhere. */
export const EMERGENCY_NUMBER = '911';
