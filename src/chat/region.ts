/**
 * Google does not allow its free AI plan for visitors in the EEA, Switzerland or the UK. The
 * time zone of the browser is only an estimate of the country, but it needs no extra service.
 */
const NOT_AFFECTED_IN_EUROPE = new Set(
  [
    'Astrakhan Belgrade Chisinau Istanbul Kaliningrad Kiev Kirov Kyiv Minsk Moscow Podgorica',
    'Samara Sarajevo Saratov Simferopol Skopje Tirane Tiraspol Ulyanovsk Uzhgorod Volgograd',
    'Zaporozhye',
  ]
    .join(' ')
    .split(' ')
    .map((city) => `Europe/${city}`),
);
const AFFECTED_ELSEWHERE = new Set([
  'Africa/Ceuta',
  'America/Cayenne',
  'America/Guadeloupe',
  'America/Martinique',
  'Arctic/Longyearbyen',
  'Asia/Famagusta',
  'Asia/Nicosia',
  'Atlantic/Azores',
  'Atlantic/Canary',
  'Atlantic/Madeira',
  'Atlantic/Reykjavik',
  'Indian/Mayotte',
  'Indian/Reunion',
]);

export function isAllowedTimeZone(timeZone: string): boolean {
  if (timeZone.startsWith('Europe/')) return NOT_AFFECTED_IN_EUROPE.has(timeZone);
  return !AFFECTED_ELSEWHERE.has(timeZone);
}
