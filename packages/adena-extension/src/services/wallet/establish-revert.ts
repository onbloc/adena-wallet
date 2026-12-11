import { EstablishSite } from '@repositories/wallet';

/** What one establishBy changed: the entry it wrote and the entries it replaced. */
export interface EstablishRevert {
  accountId: string;
  written: EstablishSite;
  replaced: EstablishSite[];
}

const isSameSite = (a: EstablishSite, b: EstablishSite): boolean =>
  a.hostname === b.hostname
  && a.chainId === b.chainId
  && a.account === b.account
  && a.name === b.name
  && a.establishedTime === b.establishedTime;

/**
 * Undoes one establishBy: puts back the entries it replaced, so a connection
 * made before it survives. Does nothing once its entry is gone (e.g. revoked).
 * Callers run through runEstablishTransaction, so `replaced` never holds a
 * pending request's entry.
 */
export const revertEstablishedSites = (
  sites: { [accountId: string]: EstablishSite[] },
  revert: EstablishRevert,
): { [accountId: string]: EstablishSite[] } => {
  const accountSites = sites[revert.accountId] ?? [];
  if (!accountSites.some(site => isSameSite(site, revert.written))) {
    return sites;
  }
  return {
    ...sites,
    [revert.accountId]: [
      ...accountSites.filter(site => !isSameSite(site, revert.written)),
      ...revert.replaced,
    ],
  };
};
