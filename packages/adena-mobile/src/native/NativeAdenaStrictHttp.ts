import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

// HTTP POST that never follows a redirect, so the body only ever reaches `url`; a 3xx comes back as the response.
export interface Spec extends TurboModule {
  postJson(url: string, body: string, timeoutMs: number): Promise<{ status: number; body: string }>;
}

export default TurboModuleRegistry.get<Spec>('AdenaStrictHttp');
