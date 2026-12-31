import crypto from 'node:crypto';
import { normalizePayload } from '../src/services/aiOrchestrator';
import type {
  InsightWindowRecord,
  ToolActionInstruction,
} from '../src/types/assistant';

/**
 * Isolated in-memory virtual window simulator used exclusively by the dry-run
 * CLI test harness so automated regression runs never spawn OS windows or hijack focus.
 */
export class CliVirtualWindowStore {
  private windows: InsightWindowRecord[] | null = null;

  isActive(): boolean {
    return this.windows !== null;
  }

  getAll(): InsightWindowRecord[] {
    return this.windows ?? [];
  }

  reset(seed?: InsightWindowRecord[]): void {
    this.windows = seed ? [...seed] : [];
  }

  ensureActive(): void {
    if (this.windows === null) {
      this.windows = [];
    }
  }

  clear(): void {
    this.windows = null;
  }

  count(): number {
    return this.windows?.length ?? 0;
  }

  applyActions(actions: ToolActionInstruction[]): string[] {
    if (!this.windows) this.windows = [];
    const affected: string[] = [];
    const now = Date.now();

    for (const act of actions) {
      if (act.action === 'spawn_window' && act.windowType) {
        const id = `vwin-${crypto.randomUUID().slice(0, 8)}`;
        this.windows.push({
          id,
          type: act.windowType,
          title: act.title || `BRAGA // ${act.windowType.toUpperCase()}`,
          createdAt: now,
          updatedAt: now,
          pinned: true,
          minimized: false,
          bounds: { x: 80, y: 60, width: 760, height: 560 },
          payload: normalizePayload(act.windowType, act.payload),
        });
        affected.push(id);
      } else if (act.action === 'update_window') {
        const idx = act.windowId
          ? this.windows.findIndex((w) => w.id === act.windowId)
          : this.windows.findIndex((w) => w.type === act.windowType);
        if (idx >= 0) {
          const cur = this.windows[idx];
          this.windows[idx] = {
            ...cur,
            title: act.title ?? cur.title,
            payload: act.payload ? normalizePayload(cur.type, act.payload) : cur.payload,
            updatedAt: now,
          };
          affected.push(cur.id);
        } else if (act.windowType) {
          const id = `vwin-${crypto.randomUUID().slice(0, 8)}`;
          this.windows.push({
            id,
            type: act.windowType,
            title: act.title || `BRAGA // ${act.windowType.toUpperCase()}`,
            createdAt: now,
            updatedAt: now,
            pinned: true,
            minimized: false,
            bounds: { x: 80, y: 60, width: 760, height: 560 },
            payload: normalizePayload(act.windowType, act.payload),
          });
          affected.push(id);
        }
      } else if (act.action === 'close_window' && act.windowId) {
        const before = this.windows.length;
        this.windows = this.windows.filter((w) => w.id !== act.windowId);
        if (this.windows.length !== before) affected.push(act.windowId);
      } else if (
        (act.action === 'resize_window' || act.action === 'position_window') &&
        act.windowId
      ) {
        const target = this.windows.find((w) => w.id === act.windowId);
        if (target) {
          const curBounds = target.bounds ?? { x: 80, y: 60, width: 760, height: 560 };
          if (act.action === 'resize_window' && act.resize) {
            if (act.resize.preset === 'maximize') {
              target.bounds = { x: 0, y: 0, width: 1920, height: 1040 };
            } else if (typeof act.resize.scale === 'number') {
              target.bounds = {
                x: curBounds.x,
                y: curBounds.y,
                width: Math.round(curBounds.width * act.resize.scale),
                height: Math.round(curBounds.height * act.resize.scale),
              };
            } else if (act.resize.width && act.resize.height) {
              target.bounds = {
                x: curBounds.x,
                y: curBounds.y,
                width: act.resize.width,
                height: act.resize.height,
              };
            }
          }
          if (act.action === 'position_window' && act.position) {
            if (typeof act.position.pinned === 'boolean') {
              target.pinned = act.position.pinned;
            }
            const z = act.position.zone;
            if (z === 'left-half') target.bounds = { x: 0, y: 0, width: 960, height: 1040 };
            else if (z === 'right-half') target.bounds = { x: 960, y: 0, width: 960, height: 1040 };
            else if (z === 'centre') target.bounds = { x: 580, y: 240, width: 760, height: 560 };
            else if (z === 'maximize') target.bounds = { x: 0, y: 0, width: 1920, height: 1040 };
          }
          target.updatedAt = now;
          affected.push(target.id);
        }
      } else if (act.action === 'arrange_windows') {
        if (act.arrangeMode === 'closeAll') {
          for (const w of this.windows) affected.push(w.id);
          this.windows = [];
        } else {
          for (const w of this.windows) affected.push(w.id);
        }
      }
    }

    return affected;
  }
}
