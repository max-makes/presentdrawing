const dateFmt = new Intl.DateTimeFormat('de-AT', { dateStyle: 'medium', timeStyle: 'short' })

export function formatDate(ms: number) {
  return dateFmt.format(new Date(ms))
}

/** „vor 5 Minuten“, „gestern“ … für die Bibliothek */
export function formatRelative(ms: number) {
  const diff = Date.now() - ms
  const min = Math.round(diff / 60000)
  if (min < 1) return 'gerade eben'
  if (min < 60) return `vor ${min} Min.`
  const h = Math.round(min / 60)
  if (h < 24) return `vor ${h} Std.`
  const d = Math.round(h / 24)
  if (d === 1) return 'gestern'
  if (d < 7) return `vor ${d} Tagen`
  return formatDate(ms)
}
