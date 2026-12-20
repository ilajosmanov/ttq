export type QueueError = 'not_found' | 'lease_lost' | 'not_in_dlq';

export type Outcome<T> = { ok: true; value: T } | { ok: false; error: QueueError };

export const ok = <T>(value: T) => ({ ok: true as const, value });
export const fail = (error: QueueError) => ({ ok: false as const, error });
