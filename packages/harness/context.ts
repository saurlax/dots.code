import type { Agent, AgentMessage } from "@earendil-works/pi-agent-core";
import { estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";

function cost(message: AgentMessage) {
  if (message.role === "assistant" || message.role === "system" || message.role === "user" || message.role === "toolResult") {
    return estimateMessageTokens(message) + 12;
  }
  return Math.ceil(JSON.stringify(message).length / 3) + 12;
}

function excerpt(message: Extract<AgentMessage, { role: "toolResult" }>, chars: number): AgentMessage {
  const text = message.content.map(item => item.type === "text" ? item.text : "[image]").join("\n");
  const marker = "[Full result in session: " + message.toolCallId + "]";
  const snippet = text.slice(0, chars) + "\n" + marker + "\n" + text.slice(-chars);
  return { ...message, content: [{ type: "text", text: snippet }] };
}

// Project the transcript for one request. The session remains the source of full results.
export function installCompaction(agent: Agent) {
  agent.transformContext = async messages => {
    const window = agent.state.model.contextWindow;
    const budget = Math.floor(window * 0.75);
    let total = messages.reduce((sum, message) => sum + cost(message), 0);
    if (!window || total <= budget) return messages;

    const vision = messages.findLastIndex(m => m.role === "toolResult" && m.content.some(c => c.type === "image"));
    const projected = messages.slice();
    const chars = Math.min(1024, Math.max(32, Math.floor(budget / 32)));
    for (let i = 0; i < messages.length && total > budget; i++) {
      const message = messages[i];
      if (i === vision || message.role !== "toolResult") continue;
      const short = excerpt(message, chars);
      const saved = cost(message) - cost(short);
      if (saved > 0) {
        projected[i] = short;
        total -= saved;
      }
    }
    if (total <= budget) return projected;

    // Keep every user instruction, including corrections, and the latest visual evidence.
    const latest = messages.findLastIndex(m => m.role === "user");
    const omitted = new Set<number>();
    const groups: number[][] = [];
    for (let i = 0; i < projected.length; i++) {
      const item = projected[i];
      if (item.role === "system" || item.role === "user") continue;
      // A tool batch must always travel with its assistant message.
      if (!groups.length || item.role === "assistant") groups.push([]);
      groups.at(-1)!.push(i);
    }
    for (const group of groups) {
      if (total <= budget) break;
      if (group.includes(vision)) continue;
      if (group === groups.at(-1) && group[0] > latest) break;
      for (const i of group) {
        total -= cost(projected[i]);
        omitted.add(i);
      }
    }
    if (total > budget) throw new Error("Current instructions and active turn exceed the context budget.");
    return projected.filter((_, i) => !omitted.has(i));
  };
}
