export function getPipMultiplier(pair: string): number {
  if (pair.includes('JPY')) return 0.01;
  if (pair.includes('XAU')) return 0.1;
  if (pair.includes('XAG')) return 0.01;
  if (pair.includes('BTC') || pair.includes('ETH')) return 1;
  if (pair.includes('SOL') || pair.includes('BNB') || pair.includes('LTC') || pair.includes('DOT')) return 0.1;
  if (pair.includes('XRP') || pair.includes('ADA') || pair.includes('DOGE')) return 0.01;
  return 0.0001;
}
