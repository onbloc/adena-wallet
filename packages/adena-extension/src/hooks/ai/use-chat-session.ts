import { ChatSession, ChatSnapshot } from '@common/ai/chat-session';
import { useSyncExternalStore } from 'react';

export const useChatSession = (session: ChatSession): ChatSnapshot =>
  useSyncExternalStore(session.subscribe, session.getSnapshot);
