/**
 * Firefox 140+ asks for its own consent before data leaves the browser. The
 * categories match `data_collection_permissions.optional` in the manifest:
 * address, balances and transaction results, chat text, and the time zone's region.
 */
const DATA_COLLECTION = ['financialAndPaymentInfo', 'personalCommunications', 'locationInfo'];

type RemovedListener = (removed: { data_collection?: string[] }) => void;

interface DataPermissions {
  getAll(): Promise<{ data_collection?: string[] }>;
  request(permissions: { data_collection: string[] }): Promise<boolean>;
  onRemoved?: { addListener(listener: RemovedListener): void; removeListener(listener: RemovedListener): void };
}

const getPermissions = (): DataPermissions | undefined =>
  (globalThis as unknown as { browser?: { permissions?: DataPermissions } }).browser?.permissions;

/** Null where the browser has no such consent (Chrome, older Firefox). */
export const hasDataConsent = async (): Promise<boolean | null> => {
  const granted = (await getPermissions()?.getAll())?.data_collection;
  return Array.isArray(granted) ? DATA_COLLECTION.every(item => granted.includes(item)) : null;
};

/** Call directly from the click handler: Firefox requires the user gesture. */
export const requestDataConsent = async (): Promise<boolean> =>
  (await getPermissions()?.request({ data_collection: DATA_COLLECTION })) === true;

/** Calls `listener` when a data category of the AI is removed. */
export const watchDataConsentRemoved = (listener: () => void): (() => void) => {
  const onRemoved = getPermissions()?.onRemoved;
  // Other optional permissions, such as nativeMessaging, come through the same event.
  const onDataRemoved: RemovedListener = ({ data_collection: removed }) => {
    if (removed?.some(item => DATA_COLLECTION.includes(item))) listener();
  };
  onRemoved?.addListener(onDataRemoved);
  return () => onRemoved?.removeListener(onDataRemoved);
};
