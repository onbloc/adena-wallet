import { ChatSession, ChatSnapshot, EMPTY_CHAT } from '@common/ai/chat-session';
import { useSyncExternalStore } from 'react';

const noSubscription = () => (): void => undefined;
const noSession = (): ChatSnapshot => EMPTY_CHAT;

export const useChatSession = (session: ChatSession | null): ChatSnapshot =>
  useSyncExternalStore(session?.subscribe ?? noSubscription, session?.getSnapshot ?? noSession);
