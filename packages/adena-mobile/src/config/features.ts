// Product feature flags. A chain family stays hidden until its module is registered.
export const FEATURES = {
  // AtomOne (cosmos family): module, resources and tests are ready; flip to true to list its networks.
  atomone: false,
  // Buy entry points (home, token details) stay off until an on-ramp provider is contracted; the routes are kept.
  buy: false,
  // Push delivery is not built yet; hides the onboarding step and the Settings row.
  pushNotifications: false,
  // Ledger over Bluetooth: the Hardware rows on Add wallet and onboarding, and Ledger signing.
  ledger: true,
} as const;
