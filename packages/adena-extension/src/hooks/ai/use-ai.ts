import { AiContext, AiContextProps } from '@common/provider/ai/ai-context';
import { useContext } from 'react';

export const useAi = (): AiContextProps => useContext(AiContext);
