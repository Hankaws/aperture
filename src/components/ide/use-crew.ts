import { availableSeats, selectedSeats } from "@/lib/agent/crew";
import { answersFromReplay } from "@/lib/agent/own-model";
import type { AccountSnapshot } from "@/lib/billing/api";
import type { ModelSource } from "@/lib/billing/plans";
import { useIdeUi } from "@/lib/ui-store";

/** The seats there are, and those at work: the crew the person chose, or the model picked beside the box. */
export function useCrew(account: AccountSnapshot | null | undefined, source: ModelSource) {
  const crewIds = useIdeUi((s) => s.crewIds);
  const replay = useIdeUi((s) => answersFromReplay(s.aiMode, s.aiAccount, source));
  const seats = availableSeats(account, replay);
  return { seats, crew: selectedSeats(seats, crewIds, source), crewIds, replay };
}
