// 4px base / 8px rhythm on a 390 x 844 reference canvas (measured against the design crops).
export const spacing = {
  space4: 4,
  space8: 8,
  space12: 12,
  space16: 16,
  space20: 20,
  space24: 24,
  space32: 32,
} as const;

export const radius = {
  smallControl: 8,
  input: 12,
  surface: 16,
  sheet: 24,
  circle: 999,
} as const;

export const sizes = {
  touchTarget: 44,
  icon: 24,
  iconStroke: 2,
  control: 52,
  controlCompact: 44,
  // Rounded search field at the top of Explore.
  searchPill: 48,
  chip: 32,
  assetRow: 60,
  assetRowCompact: 52,
  expandedRow: 72,
  // Option rows in sheets such as Add wallet and the wallet switcher.
  sheetRow: 64,
  topBar: 56,
  // Height of the floating navigation pill and its primary action.
  bottomNavigation: 52,
  // 70 x 44 destinations sit inside the 242pt pill; the primary action is 88pt wide.
  bottomNavigationItemWidth: 70,
  bottomNavigationItemHeight: 44,
  bottomNavigationPillWidth: 242,
  bottomNavigationActionWidth: 88,
  tab: 44,
  screenInset: spacing.space24,
  // Space between the top bar and the first content block.
  contentTop: spacing.space16,
  // Space between a pinned footer action and the bottom safe area.
  footerBottom: spacing.space16,
} as const;

export const motion = {
  press: 140,
  transition: 220,
} as const;

export const elevation = {
  overlay: {
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 16,
    shadowOpacity: 0.12,
    elevation: 6,
  },
} as const;
