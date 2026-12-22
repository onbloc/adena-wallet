import { decodeBase64Url, encodeBytesBase64Url } from '../../src/deeplink/base64url';
import { buildDappRequestUrl, getFragmentParam } from '../../src/deeplink/dapp-protocol';
import { StorageDeepLinkSessionRepository } from '../../src/repositories/deep-link-session.repository';
import { DappService } from '../../src/services/dapp.service';
import { KeyValueStore } from '../../src/storage/key-value-store';

export interface TestSession {
  id: string;
  key: string;
}

let connects = 0;

export const readAnswer = (callbackUrl: string | null) => JSON.parse(decodeBase64Url(getFragmentParam(callbackUrl ?? '', 'response') ?? ''));

// Connects the way a dApp does and returns the session from the answer.
export const connectSession = (service: DappService, callback: string, callerPackage?: string): TestSession => {
  connects += 1;
  const request = service.parseRequestUrl(
    buildDappRequestUrl({ version: 2, id: `session-${connects}`, method: 'connect', callback, dapp: { name: 'Example' } }),
    callerPackage,
  );

  return readAnswer(service.approveConnect(request, service.resolveContext(request))).data.session;
};

// Stores a session without a connect, so no processed record takes a slot in a capacity test.
export const seedSession = (store: KeyValueStore, origin: string, accountId: string): TestSession => {
  const session = { id: encodeBytesBase64Url(new Uint8Array(16).fill(1)), key: encodeBytesBase64Url(new Uint8Array(32).fill(2)) };

  new StorageDeepLinkSessionRepository(store).saveAll([{ ...session, origin, accountId, createdAt: 0 }]);
  return session;
};
