/** Seconds between the production commit's checks on GitHub (`lastCommit()`'s `checkEvery`), the bound when a webhook delivery fails. */
export function contentCheckEvery(vercelEnv: string | undefined): number {
  return (vercelEnv === 'production' ? 60 : 10) * 60
}
