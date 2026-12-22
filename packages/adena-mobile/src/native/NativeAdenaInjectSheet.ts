import type { CodegenTypes, TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

// Android-only module that finishes the overlay inject sheet (InjectSheetActivity).
// Every call names the sheet by the token it received in its launch options.
export interface Spec extends TurboModule {
  // Opens the callback URL (never returned as an activity result) and closes that sheet; resolves false, leaving the
  // sheet open, when nothing could open it. An app-scheme callback goes to the launching package when it opens it,
  // else (pinnedOnly false) to any BROWSABLE handler; connect answers are always pinnedOnly. recipientPackage is the package a connect
  // session is bound to (null otherwise): a pinnedOnly https answer is not sent when the default browser differs. https goes only to the resolved default browser when pinnedOnly
  // (not sent without one), else to any BROWSABLE handler (the domain's app or a browser); never to the launcher.
  complete(sheetToken: string, callbackUrl: string, pinnedOnly: boolean, recipientPackage: string | null): Promise<boolean>;
  // True when packageName itself has an activity that opens an app-scheme callbackUrl; false when package visibility
  // hides it, and always for https.
  canOpenInPackage(callbackUrl: string, packageName: string): boolean;
  dismiss(sheetToken: string): void;
  // The user's default browser, the only app a pinnedOnly https answer opens in; null when none is resolved.
  getDefaultBrowser(): string | null;
  // Opens a callback from the main app (QR requests): BROWSABLE targets only, as there is no verified caller;
  // pinnedOnly https only in the default browser. Resolves false when nothing could open it.
  openBrowsable(callbackUrl: string, pinnedOnly: boolean, recipientPackage: string | null): Promise<boolean>;
  // Puts the main app behind the one it was opened from; does nothing while another activity is in front.
  moveAppToBack(): void;
  // True while an approval signs or broadcasts: back then cannot close the sheet before it answers.
  setBusy(sheetToken: string, busy: boolean): void;
  // Back was pressed on the sheet with this token; JS answers the dApp, then completes or dismisses.
  readonly onDismissRequest: CodegenTypes.EventEmitter<string>;
}

export default TurboModuleRegistry.get<Spec>('AdenaInjectSheet');
