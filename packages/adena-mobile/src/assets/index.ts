import { LocalTokenIcon } from '../domain/token';
import AtomoneChainIcon from './icons/chains/atomone.svg';
import GnoChainIcon from './icons/chains/gno-chain.svg';
import AtoneIcon from './icons/tokens/atone.svg';
import GnotIcon from './icons/tokens/gnot.svg';
import PhotonIcon from './icons/tokens/photon.svg';
import UnknownTokenIcon from './icons/tokens/unknown-token.svg';
import AdenaGlyph from './images/adena-glyph.svg';
import AdenaLogo from './images/adena-logo.png';
import AdenaLogoLight from './images/adena-logo-light.png';
import AdenaLogotype from './images/adena-logotype.svg';
import EmptyImage from './images/empty-image.svg';
import WelcomeHologram from './images/welcome-hologram.svg';

// Single registry for bundled artwork; components never import asset files directly.
export const tokenIcons: Record<LocalTokenIcon, typeof GnotIcon> = {
  gnot: GnotIcon,
  atone: AtoneIcon,
  photon: PhotonIcon,
};

export const assets = {
  unknownToken: UnknownTokenIcon,
  emptyImage: EmptyImage,
  // Same artwork and size as the native launch screen logo: white on dark, dark on light.
  adenaLogo: AdenaLogo,
  adenaLogoLight: AdenaLogoLight,
  // Welcome lockup: the white glyph for the app-icon tile and the "adena" logotype (drawn in currentColor).
  adenaGlyph: AdenaGlyph,
  adenaLogotype: AdenaLogotype,
  // Pastel hologram halo behind the welcome logo; transparent, so it sits on either theme.
  welcomeHologram: WelcomeHologram,
  chains: { gno: GnoChainIcon, cosmos: AtomoneChainIcon },
} as const;
