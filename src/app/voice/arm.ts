// Whether the microphone opens as the hotkey goes down (decision 0034): only for a player who has used voice, so that someone who never speaks never has
// it opened by a tap. Until then it opens when the press has become a hold.

import type { PressKind } from "../press";

export type ArmCommand = (command: "arm" | "discard", at?: number) => void;

export function armAtKeydown(voiceUsed: boolean, at: number, kind: Promise<PressKind>, send: ArmCommand): void {
  if (!voiceUsed) return;
  send("arm", at);
  void kind.then((k) => {
    if (k === "tap") send("discard");
  });
}
