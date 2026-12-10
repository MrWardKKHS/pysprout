export type TierId = 'seed' | 'sapling' | 'totara';

export type TierConfig = {
  id: TierId;
  label: string;
  subtitle: string;
  description: string;
  xpBands: number[];
  categories: string[];
  allowedImports: string[];
  defaultLimits: { timeSeconds: number; memoryMb: number };
  strictBeginnerRules: boolean;
};

export declare const DEFAULT_TIER: TierId;
export declare const TIME_LIMIT_OPTIONS: number[];
export declare const MEMORY_LIMIT_OPTIONS: number[];
export declare const TIERS: TierConfig[];
export declare const TIERS_BY_ID: Record<string, TierConfig | undefined>;
export declare const ALLOWED_SANDBOX_IMPORTS: Set<string>;
