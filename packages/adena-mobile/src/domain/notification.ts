// Push categories the server filters on; adding a category only means adding an entry here.
export const NotificationTopic = {
  RECEIVED: 'received',
  SENT: 'sent',
  SWAP: 'swap',
} as const;

export type NotificationTopic = (typeof NotificationTopic)[keyof typeof NotificationTopic];

export interface NotificationTopicOption {
  topic: NotificationTopic;
  name: string;
  description: string;
}

export const NOTIFICATION_TOPIC_OPTIONS: readonly NotificationTopicOption[] = [
  { topic: NotificationTopic.RECEIVED, name: 'Received', description: 'When tokens arrive in one of your accounts.' },
  { topic: NotificationTopic.SENT, name: 'Sent', description: 'When a transfer you sent is confirmed on-chain.' },
  { topic: NotificationTopic.SWAP, name: 'Swaps', description: 'When a swap you made is confirmed on-chain.' },
];

// Builds without in-app swap neither list nor register the swap category; its stored choice is kept.
export const availableTopicOptions = (swapAvailable: boolean): NotificationTopicOption[] =>
  NOTIFICATION_TOPIC_OPTIONS.filter(option => swapAvailable || option.topic !== NotificationTopic.SWAP);

export type NotificationTopics = Record<NotificationTopic, boolean>;

export interface NotificationSettings {
  // Master switch; topics keep their values while it is off.
  enabled: boolean;
  topics: NotificationTopics;
}

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  enabled: false,
  topics: { received: true, sent: true, swap: true },
};

export const NotificationPermission = {
  GRANTED: 'granted',
  DENIED: 'denied',
  NOT_DETERMINED: 'notDetermined',
  // No push provider on this build (e.g. Firebase is not configured).
  UNAVAILABLE: 'unavailable',
} as const;

export type NotificationPermission = (typeof NotificationPermission)[keyof typeof NotificationPermission];

export const isNotificationTopic = (value: unknown): value is NotificationTopic =>
  NOTIFICATION_TOPIC_OPTIONS.some(option => option.topic === value);

export const enabledTopics = (topics: NotificationTopics, swapAvailable: boolean): NotificationTopic[] =>
  availableTopicOptions(swapAvailable).map(option => option.topic).filter(topic => topics[topic]);

// Chains the push server follows; must match `chains` in the server config.
export const PUSH_SUPPORTED_CHAIN_IDS: readonly string[] = ['gnoland-1'];

// Builds on the dev push server also cover the test networks.
export const DEV_PUSH_SUPPORTED_CHAIN_IDS: readonly string[] = ['gnoland-1', 'onyx-1'];

export const isPushSupportedChain = (chainId: string, dev: boolean): boolean =>
  (dev ? DEV_PUSH_SUPPORTED_CHAIN_IDS : PUSH_SUPPORTED_CHAIN_IDS).includes(chainId);

// The server rejects larger registrations; accounts past the cap get no pushes.
export const MAX_PUSH_SUBSCRIPTIONS = 20;

export interface SubscriptionProofInput {
  installationId: string;
  // Hex SHA-256 of the device secret, so a leaked proof cannot be replayed under another secret.
  secretHash: string;
  chainId: string;
  address: string;
}

// Signed by the account key; the server rebuilds this exact text to verify address ownership.
export const buildSubscriptionProofMessage = (input: SubscriptionProofInput): string => [
  'Adena push subscription',
  `installation: ${input.installationId}`,
  `secret: ${input.secretHash}`,
  `chain: ${input.chainId}`,
  `address: ${input.address}`,
].join('\n');
