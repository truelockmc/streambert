// The user's local calendar date as YYYY-MM-DD (TMDB release dates are plain
// dates, so comparing them with the UTC date is off by a day near midnight).
export function localDate(now = new Date()) {
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
