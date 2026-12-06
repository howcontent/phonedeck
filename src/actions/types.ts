import type { MediaKey, VolumeOp } from '../config.js';
import type { Combo } from '../keys.js';

export interface LiveStates {
  /** Microphone muted (input volume 0 / source muted). */
  micMuted?: boolean;
  /** Speaker output muted. */
  outputMuted?: boolean;
  /** Output volume 0–100, when the platform can read it. */
  volume?: number;
}

/** Everything a platform needs to implement. Unsupported features throw ActionError. */
export interface Executor {
  hotkey(combo: Combo): Promise<void>;
  text(text: string): Promise<void>;
  app(name: string): Promise<void>;
  url(url: string): Promise<void>;
  media(key: MediaKey): Promise<void>;
  /** Returns the new muted state for `mute`, otherwise undefined. */
  volume(op: VolumeOp): Promise<boolean | undefined>;
  /** Turn the output volume by `delta` percent points; returns the new level when known. */
  volumeStep(delta: number): Promise<number | undefined>;
  /** Toggle microphone; returns true when now muted. */
  mic(): Promise<boolean>;
  shortcut(name: string): Promise<void>;
  readStates(): Promise<LiveStates>;
  listShortcuts(): Promise<string[]>;
  listApps(): Promise<string[]>;
}

export class ActionError extends Error {
  constructor(
    message: string,
    public hint?: string,
  ) {
    super(message);
  }
}
