// "Rs 45", "Rs 1,200" or "Rs 9.50" from an amount in paise.
export function rupees(paise) {
  const value = (Number(paise) || 0) / 100;
  const decimals = Number.isInteger(value) ? 0 : 2;
  return `Rs ${value.toLocaleString('en-IN', { minimumFractionDigits: decimals, maximumFractionDigits: 2 })}`;
}

export function formatDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

// "12 min 5 s" from seconds.
export function formatDuration(seconds) {
  if (seconds == null) return '';
  const s = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(s / 60);
  return minutes ? `${minutes} min ${s % 60} s` : `${s} s`;
}

// "mm:ss" for the interview countdown.
export function formatClock(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
