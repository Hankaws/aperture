import {
  journalHead,
  ledgerId,
  ownerDigest,
  readDeletionJournalSnapshot,
  type JournalQuery,
  type DeletionJournal,
} from "./deletion-journal.ts";

type Owner = {
  hash: string;
  fenced: boolean;
  has_owned_data: boolean;
  delete_claim: boolean;
  claim_age_seconds: string | null;
  active_work: boolean;
};
type Binding = { ledger_id: string; head: string };
type Observation = { binding: Binding | null; inventory: Owner[] };
type Snapshot = Awaited<ReturnType<typeof readDeletionJournalSnapshot>>;
type ExactClaim = {
  hash: string;
  fenced: boolean;
  exact_claim: boolean;
  has_identity: boolean;
  active_work: boolean;
};

const DIGEST = /^[0-9a-f]{64}$/;
const boolean = (value: unknown): value is boolean => typeof value === "boolean";
const MAX_INVENTORY = 1_000_000;

function validatedObservation(raw: Observation): Observation {
  if (
    raw === null ||
    typeof raw !== "object" ||
    !Array.isArray(raw.inventory) ||
    raw.inventory.length > MAX_INVENTORY
  )
    throw new Error("Invalid or oversized recovery inventory.");
  if (raw.binding !== null) {
    ledgerId(raw.binding?.ledger_id);
    journalHead(raw.binding?.head);
  }
  const hashes = new Set<string>();
  for (const row of raw.inventory) {
    if (
      !row ||
      !DIGEST.test(row.hash) ||
      hashes.has(row.hash) ||
      !boolean(row.fenced) ||
      !boolean(row.has_owned_data) ||
      !boolean(row.delete_claim) ||
      !boolean(row.active_work) ||
      (!row.fenced && !row.delete_claim)
    )
      throw new Error("Invalid or duplicate recovery inventory row.");
    if (row.delete_claim) journalHead(row.claim_age_seconds);
    else if (row.claim_age_seconds !== null) throw new Error("Unexpected deletion claim age.");
    hashes.add(row.hash);
  }
  return raw;
}

export async function readPrimaryRecoveryObservation(sql: JournalQuery): Promise<Observation> {
  // One SQL statement brings both functions together under a coherent primary
  // MVCC snapshot, without granting the monitor any underlying table SELECT.
  const [row] = await sql.query<{ observation: Observation }>(`
    select jsonb_build_object(
      'binding',(select to_jsonb(b) from public.aperture_deletion_recovery_binding() b),
      'inventory',(select coalesce(jsonb_agg(to_jsonb(i) order by i.hash),'[]'::jsonb)
        from public.aperture_deletion_recovery_inventory() i)
    ) as observation`);
  if (!row) throw new Error("Missing primary recovery observation.");
  return validatedObservation(row.observation);
}

export function recoveryThreshold(value: unknown): number {
  if (typeof value !== "string" || !/^[0-9]{1,6}$/.test(value))
    throw new Error("Invalid stale-claim threshold.");
  const seconds = Number(value);
  if (!Number.isSafeInteger(seconds) || seconds < 60 || seconds > 604800)
    throw new Error("Invalid stale-claim threshold.");
  return seconds;
}

export function classifyDeletionRecovery(
  primary: Observation,
  journal: Snapshot,
  overdueSeconds: number,
) {
  validatedObservation(primary);
  ledgerId(journal.ledgerId);
  const head = journalHead(journal.head);
  if (!Number.isSafeInteger(overdueSeconds) || overdueSeconds < 60 || overdueSeconds > 604800)
    throw new Error("Invalid stale-claim threshold.");
  const journalHashes = new Set(journal.hashes);
  if (
    journalHashes.size !== journal.hashes.length ||
    BigInt(journalHashes.size) !== head ||
    journal.hashes.some((hash) => !DIGEST.test(hash))
  )
    throw new Error("Invalid verified deletion journal snapshot.");
  const counts = {
    fences: 0,
    awaitingBillingAuthorization: 0,
    awaitingIndependentAppend: 0,
    awaitingPrimaryPurge: 0,
    overdueClaims: 0,
    completedFenceMissingJournal: 0,
    journalMissingPrimaryFence: 0,
    inconsistentFencedData: 0,
    fencedActiveWork: 0,
  };
  let oldestClaimSeconds = 0n;
  const fenced = new Set<string>();
  for (const row of primary.inventory) {
    if (row.fenced) {
      counts.fences += 1;
      fenced.add(row.hash);
      if (row.active_work) counts.fencedActiveWork += 1;
      if (row.has_owned_data && !row.delete_claim) counts.inconsistentFencedData += 1;
      if (!row.has_owned_data && !journalHashes.has(row.hash))
        counts.completedFenceMissingJournal += 1;
    }
    if (!row.delete_claim) continue;
    // The settings row carrying the claim itself must appear in the ownership inventory.
    if (!row.has_owned_data) throw new Error("Claim without owning data.");
    const age = journalHead(row.claim_age_seconds);
    if (age > oldestClaimSeconds) oldestClaimSeconds = age;
    if (age >= BigInt(overdueSeconds)) counts.overdueClaims += 1;
    if (!row.fenced) counts.awaitingBillingAuthorization += 1;
    else if (!journalHashes.has(row.hash)) counts.awaitingIndependentAppend += 1;
    else counts.awaitingPrimaryPurge += 1;
  }
  for (const hash of journalHashes) if (!fenced.has(hash)) counts.journalMissingPrimaryFence += 1;
  const problems: string[] = [];
  if (primary.binding?.ledger_id !== journal.ledgerId)
    problems.push("primary-binding-missing-or-mismatched");
  else if (journalHead(primary.binding.head) > head) problems.push("journal-head-regressed");
  if (counts.completedFenceMissingJournal) problems.push("completed-fence-missing-in-journal");
  if (counts.journalMissingPrimaryFence)
    problems.push("journal-authorization-missing-primary-fence");
  if (counts.inconsistentFencedData) problems.push("fenced-data-without-deletion-claim");
  if (counts.fencedActiveWork) problems.push("fenced-owner-has-active-work");
  // Fresh in-flight authorizations are distinct from overdue claims. Integrity
  // errors always block; only the overdue condition permits targeted repair.
  const integrityBlocked = problems.length > 0;
  if (counts.overdueClaims) problems.push("deletion-claim-overdue");
  return {
    healthy: problems.length === 0,
    integrityBlocked,
    problems,
    counts,
    oldestClaimSeconds: oldestClaimSeconds.toString(),
    verifiedJournalHead: journal.head,
    primaryHighWater: primary.binding?.head ?? null,
  };
}

export type RecoverySample = {
  primary: Observation;
  journal: Snapshot;
  report: ReturnType<typeof classifyDeletionRecovery>;
};

/**
 * Journal first, primary second, journal head again. Normal deletion commits
 * the local fence before the external append: this ordering avoids declaring
 * a just-appended authorization missing. If another append occurred during
 * inspection, discard the mixed sample and retry read-only, never a mutation.
 */
export async function sampleDeletionRecovery(
  primary: JournalQuery,
  journal: JournalQuery,
  id: string,
  minimumHead: string,
  overdueSeconds: number,
): Promise<RecoverySample> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const prefix = await readDeletionJournalSnapshot(journal, id, minimumHead);
    const observation = await readPrimaryRecoveryObservation(primary);
    const [state] = await journal.query<{ ledger_id: string; head: string }>(
      "select ledger_id::text,last_sequence::text as head from aperture_deletion_journal.state where singleton",
    );
    if (state?.ledger_id !== prefix.ledgerId)
      throw new Error("Journal identity changed during inspection.");
    if (journalHead(state.head) < journalHead(prefix.head))
      throw new Error("Journal regressed during inspection.");
    if (state.head !== prefix.head) continue;
    return {
      primary: observation,
      journal: prefix,
      report: classifyDeletionRecovery(observation, prefix, overdueSeconds),
    };
  }
  throw new Error("Journal changed during every inspection; retry a read-only check.");
}

export type RecoveryTarget = { ownerId: string; operationId: string };
export type RecoveryDecision =
  | "eligible"
  | "already-completed"
  | "blocked-integrity"
  | "blocked-not-prepared"
  | "blocked-exact-claim"
  | "blocked-active-work";

export async function planPreparedDeletion(
  primary: JournalQuery,
  sample: RecoverySample,
  target: RecoveryTarget,
): Promise<RecoveryDecision> {
  if (
    !target.ownerId ||
    target.ownerId.length > 256 ||
    target.ownerId === "dev-user" ||
    target.ownerId.startsWith("visitor:") ||
    !target.operationId ||
    target.operationId.length > 128
  )
    throw new Error("Invalid exact recovery target.");
  if (sample.report.integrityBlocked) return "blocked-integrity";
  const [claim] = await primary.query<ExactClaim>(
    "select * from public.aperture_deletion_recovery_claim($1,$2)",
    [target.ownerId, target.operationId],
  );
  const hash = ownerDigest(target.ownerId);
  if (
    claim?.hash !== hash ||
    !boolean(claim.fenced) ||
    !boolean(claim.exact_claim) ||
    !boolean(claim.has_identity) ||
    !boolean(claim.active_work)
  )
    throw new Error("Invalid exact-claim inspection.");
  const row = sample.primary.inventory.find((candidate) => candidate.hash === hash);
  if (
    claim.fenced &&
    !claim.exact_claim &&
    !claim.has_identity &&
    row?.fenced &&
    !row.has_owned_data &&
    !row.delete_claim &&
    sample.journal.hashes.includes(hash)
  )
    return "already-completed";
  if (!claim.fenced || !row?.fenced) return "blocked-not-prepared";
  if (claim.active_work || row.active_work) return "blocked-active-work";
  if (!claim.exact_claim || !claim.has_identity || !row.has_owned_data || !row.delete_claim)
    return "blocked-exact-claim";
  return "eligible";
}

/** Repair one ALREADY authorized and locally fenced claim. Never prepare or
 * claim a deletion, call a provider, clear billing state, retry purge, or replay
 * a journal-only deletion from an old backup. Trusted operator confirms the
 * exact target and previously settled billing outside this helper.
 */
export async function completePreparedDeletion(
  primary: JournalQuery,
  journal: DeletionJournal,
  sample: RecoverySample,
  target: RecoveryTarget,
  confirmation: { operationId: string; settled: boolean },
): Promise<
  "completed" | "already-completed" | Exclude<RecoveryDecision, "eligible" | "already-completed">
> {
  if (!confirmation.settled || confirmation.operationId !== target.operationId)
    throw new Error("Exact claim and settled billing confirmation required.");
  const decision = await planPreparedDeletion(primary, sample, target);
  if (decision !== "eligible") return decision;
  const receipt = await journal.append(ownerDigest(target.ownerId));
  if (
    receipt.ledgerId !== sample.journal.ledgerId ||
    journalHead(receipt.sequence) <= 0n ||
    journalHead(receipt.head) < journalHead(receipt.sequence) ||
    journalHead(receipt.head) < journalHead(sample.journal.head)
  )
    throw new Error("Invalid or regressed recovery receipt.");
  await primary.query(
    "select * from public.aperture_complete_journaled_account_deletion($1,$2,$3,$4::bigint,$5::bigint)",
    [target.ownerId, target.operationId, receipt.ledgerId, receipt.sequence, receipt.head],
  );
  return "completed";
}
