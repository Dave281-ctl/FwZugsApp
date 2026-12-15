import { localToday } from './format';

/** Kept while the app is open: going back returns to the same month and day. */
export const calendar = $state({ month: localToday().slice(0, 7), selected: localToday() });
