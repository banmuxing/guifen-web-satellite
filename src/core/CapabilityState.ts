/**
 * Lightweight, platform-neutral observation contracts for terminal capabilities.
 *
 * These types standardize how a capability exposes its current state and
 * announces changes. They deliberately do not standardize capability-specific
 * state values, introduce a global event bus, or prescribe lifecycle behavior.
 */

/** A stable, machine-readable fault description suitable for UI projection. */
export interface CapabilityFault {
  /** Stable identifier for programmatic handling; do not use message for branching. */
  readonly code: string;
  /** Human-readable explanation. */
  readonly message: string;
  /** Whether the capability may recover without replacing the capability instance. */
  readonly recoverable: boolean;
}

/** A point-in-time view. State remains owned and defined by the capability. */
export interface CapabilitySnapshot<TState> {
  readonly state: TState;
  /** null means no active fault; historical faults belong in diagnostics, not here. */
  readonly fault: CapabilityFault | null;
}

/**
 * A notification about one occurrence. State changes and fault lifecycle
 * notifications are distinct event kinds, even when they occur together.
 */
export type CapabilityEvent<TState> =
  | {
      readonly type: "state-changed";
      readonly previousState: TState;
      readonly currentState: TState;
    }
  | {
      readonly type: "fault-raised";
      readonly currentState: TState;
      readonly fault: CapabilityFault;
    }
  | {
      readonly type: "fault-cleared";
      readonly currentState: TState;
    };

/** Optional common observation surface for independently implemented capabilities. */
export interface ObservableCapability<TState> {
  getSnapshot(): CapabilitySnapshot<TState>;
  /** Returns an unsubscribe function; disposing a capability must release its listeners. */
  subscribeEvents(listener: (event: CapabilityEvent<TState>) => void): () => void;
}
