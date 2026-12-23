const pad = (value: number, width = 2) => String(value).padStart(width, '0')

// ISO 8601 in local time, with milliseconds and the offset from UTC, e.g. 2026-12-23T11:49:14.212+00:00.
export function timestampOf (date: Date) {
  const offset = -date.getTimezoneOffset()
  const sign = offset < 0 ? '-' : '+'
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
  return `${day}T${time}${sign}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`
}
