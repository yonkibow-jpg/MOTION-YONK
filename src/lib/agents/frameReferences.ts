import type { SharedStoryBible } from "./types";
import { ConsistencyGuardAgent } from "./roles/consistencyGuard";

const PRONOUN_REFERENCE_RE = /\b(?:dia|ia|mereka|he|she|they)\b/i;

export interface FrameReferenceSelection {
  characterNames: string[];
  includePreviousFrame: boolean;
}

/**
 * Pick character sheets and whether to attach the previous frame for a single
 * storyboard frame, based strictly on the frame's scene text (`frame.prompt`),
 * never on narration.
 */
export function pickFrameReferenceCharacters(
  bible: Pick<SharedStoryBible, "characters">,
  scenePrompt: string
): FrameReferenceSelection {
  const text = scenePrompt ?? "";
  const matched = ConsistencyGuardAgent.detectRelevantCharacters(bible, [text]);
  if (matched.length > 0) {
    return {
      characterNames: matched,
      includePreviousFrame: true,
    };
  }
  if (PRONOUN_REFERENCE_RE.test(text) && bible.characters.length > 0) {
    return {
      characterNames: bible.characters.map((c) => c.name),
      includePreviousFrame: true,
    };
  }
  return {
    characterNames: [],
    includePreviousFrame: false,
  };
}
