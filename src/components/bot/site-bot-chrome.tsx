/**
 * Chat heads and the summonable bot, loaded after first paint so the landing
 * pages do not download bot, chat, or editor-preview code up front.
 */
import { BotBubbles } from "./bot-bubbles";
import { SummonBot } from "./summon";

export function SiteBotChrome() {
  return (
    <>
      <BotBubbles />
      <SummonBot />
    </>
  );
}
