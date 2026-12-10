import type { Example, Limits } from '@/lib/judge';
import type { TierId } from '@/lib/tiers';

export type TierSummary = {
  id: TierId;
  label: string;
  subtitle: string;
  description: string;
  count: number;
  xpBands: number[];
  allowedImports: string[];
};

export type ManifestEntry = {
  id: string;
  tier: TierId;
  xp: number;
  proofCommitment: string;
};

export type TiersIndex = {
  defaultTier: TierId;
  tiers: TierSummary[];
  manifest: ManifestEntry[];
};

export type Problem = {
  id: string;
  tier: TierId;
  revision: string;
  proofCommitment: string;
  title: string;
  category: string;
  story: string;
  input: string;
  output: string;
  thingsToKnow: string[];
  examples: Example[];
  xp: number;
  limits: Limits;
  allowedImports?: string[];
};

export async function loadTiersIndex(): Promise<TiersIndex> {
  const response = await fetch('bank/tiers.json');
  if (!response.ok) throw new Error('Could not load tiers.');
  return (await response.json()) as TiersIndex;
}

const tierCache = new Map<TierId, Promise<Problem[]>>();

export function loadTierQuestions(tier: TierId): Promise<Problem[]> {
  const cached = tierCache.get(tier);
  if (cached) return cached;
  const request = fetch(`bank/${tier}/questions.json`)
    .then(async (response) => {
      if (!response.ok) throw new Error('Could not load questions.');
      return (await response.json()) as Problem[];
    })
    .catch((error) => {
      tierCache.delete(tier);
      throw error;
    });
  tierCache.set(tier, request);
  return request;
}
