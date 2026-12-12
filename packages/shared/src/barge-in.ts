export interface FloorSpeakerSample {
  identity: string;
  audioLevel?: number;
}
export interface BargeInPlaybackState {
  isPlaying: boolean;
  priority: "direct" | "heartbeat" | null;
  startedAtMs: number;
}
export interface FloorBargeInOptions {
  directGraceMs?: number;
  directHoldMs?: number;
  heartbeatGraceMs?: number;
  heartbeatHoldMs?: number;
  briefPauseToleranceMs?: number;
  minAudioLevel?: number;
}
export interface FloorBargeInEvaluation {
  shouldBargeIn: boolean;
  eligibleSpeakers: string[];
  pendingRemainingMs: number | null;
}

const DEFAULT_BARGE_IN_OPTIONS: Required<FloorBargeInOptions> = {
  directGraceMs: 1_200,
  directHoldMs: 1_500,
  heartbeatGraceMs: 700,
  heartbeatHoldMs: 900,
  briefPauseToleranceMs: 350,
  minAudioLevel: 0.14,
};

export class FloorBargeInTracker {
  private readonly opts: Required<FloorBargeInOptions>;
  private overlapStartedAt: number | null = null;
  private lastOverlapAt: number | null = null;
  private triggeredForPlaybackStart: number | null = null;

  constructor(options?: FloorBargeInOptions) {
    const d = DEFAULT_BARGE_IN_OPTIONS;
    this.opts = {
      directGraceMs: options?.directGraceMs ?? d.directGraceMs,
      directHoldMs: options?.directHoldMs ?? d.directHoldMs,
      heartbeatGraceMs: options?.heartbeatGraceMs ?? d.heartbeatGraceMs,
      heartbeatHoldMs: options?.heartbeatHoldMs ?? d.heartbeatHoldMs,
      briefPauseToleranceMs: options?.briefPauseToleranceMs ?? d.briefPauseToleranceMs,
      minAudioLevel: options?.minAudioLevel ?? d.minAudioLevel,
    };
  }

  public reset(): void {
    this.overlapStartedAt = null;
    this.lastOverlapAt = null;
    this.triggeredForPlaybackStart = null;
  }

  public evaluate(
    speakers: readonly FloorSpeakerSample[],
    playback: BargeInPlaybackState,
    nowMs = Date.now(),
  ): FloorBargeInEvaluation {
    if (!playback.isPlaying) {
      this.reset();
      return { shouldBargeIn: false, eligibleSpeakers: [], pendingRemainingMs: null };
    }
    const eligibleSpeakers = speakers
      .filter(
        (s) =>
          typeof s.audioLevel !== "number" ||
          !Number.isFinite(s.audioLevel) ||
          s.audioLevel <= 0 ||
          s.audioLevel >= this.opts.minAudioLevel,
      )
      .map((s) => s.identity);
    if (this.triggeredForPlaybackStart === playback.startedAtMs)
      return { shouldBargeIn: false, eligibleSpeakers, pendingRemainingMs: null };

    const isHb = playback.priority === "heartbeat";
    const graceMs = isHb ? this.opts.heartbeatGraceMs : this.opts.directGraceMs;
    const holdMs = isHb ? this.opts.heartbeatHoldMs : this.opts.directHoldMs;
    if (Math.max(0, nowMs - playback.startedAtMs) < graceMs) {
      this.overlapStartedAt = null;
      this.lastOverlapAt = null;
      return { shouldBargeIn: false, eligibleSpeakers, pendingRemainingMs: null };
    }
    if (eligibleSpeakers.length > 0) {
      this.overlapStartedAt ??= nowMs;
      this.lastOverlapAt = nowMs;
      const heldMs = nowMs - this.overlapStartedAt;
      if (heldMs >= holdMs) {
        this.triggeredForPlaybackStart = playback.startedAtMs;
        this.overlapStartedAt = null;
        this.lastOverlapAt = null;
        return { shouldBargeIn: true, eligibleSpeakers, pendingRemainingMs: 0 };
      }
      return {
        shouldBargeIn: false,
        eligibleSpeakers,
        pendingRemainingMs: Math.max(0, holdMs - heldMs),
      };
    }
    if (
      this.overlapStartedAt !== null &&
      this.lastOverlapAt !== null &&
      nowMs - this.lastOverlapAt > this.opts.briefPauseToleranceMs
    ) {
      this.overlapStartedAt = null;
      this.lastOverlapAt = null;
    }
    return { shouldBargeIn: false, eligibleSpeakers: [], pendingRemainingMs: null };
  }
}

const PURE_STOP_COMMAND_RE =
  /^(?:(?:пожалуйста|плиз|ну|эй)[,!?\s]+)?(?:стоп|стой|хватит|тихо|тише|замолчи|молчи|подожди|погоди|секунду|секундочку|прекрати|отбой|не\s+надо|не\s+говори|stop|quiet|wait)(?:[,!?\s]+(?:пожалуйста|плиз|секунду|секундочку))?[.!?,\s]*$/i;

export function isExplicitStopOnlyCommand(commandText: string): boolean {
  const cleaned = commandText.trim();
  return Boolean(cleaned) && cleaned.length <= 48 && PURE_STOP_COMMAND_RE.test(cleaned);
}
