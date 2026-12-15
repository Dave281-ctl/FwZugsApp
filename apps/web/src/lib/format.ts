const dateTime = new Intl.DateTimeFormat('de-CH', { dateStyle: 'medium', timeStyle: 'short' });
const date = new Intl.DateTimeFormat('de-CH', { dateStyle: 'medium' });
export const formatDateTime = (v: string) => dateTime.format(new Date(v));
export const formatDate = (v: string) => date.format(new Date(v));
