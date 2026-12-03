export function disconnectConfirmBody(count: number | null): string {
  if (count === null) return 'You will lose visibility to your charts stored on Google Drive until you reconnect.';
  if (count === 0) return 'You have no charts stored on Google Drive yet, so nothing will disappear from your catalog.';
  const noun = count === 1 ? 'song' : 'songs';
  return `You will lose visibility to ${count} ${noun} you have stored on Google Drive until you reconnect. Nothing is deleted — your files stay in Drive.`;
}
