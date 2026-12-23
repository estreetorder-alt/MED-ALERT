/** Single place to change the product name and colours. */
export const APP_NAME = 'MED ALERT';

/** Corporate blue palette. Text is deep navy; black is not used anywhere. */
export const colors = {
  navy: '#12325B',
  blue: '#1D5FBF',
  blueDark: '#174C99',
  blueSoft: '#E8F0FB',
  sky: '#F5F8FD',
  white: '#FFFFFF',
  text: '#12325B',
  textMuted: '#4A6285',
  border: '#CFDCEE',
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
