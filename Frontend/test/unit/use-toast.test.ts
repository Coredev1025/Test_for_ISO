import { describe, it, expect } from "vitest";
import { reducer } from "@/hooks/use-toast";

const baseState = { toasts: [] };

describe("use-toast reducer", () => {
  it("ADD_TOAST adds toast to the top and respects TOAST_LIMIT=1", () => {
    let state = reducer(baseState, {
      type: "ADD_TOAST",
      toast: { id: "1", title: "First", open: true } as any,
    });
    expect(state.toasts).toHaveLength(1);
    expect(state.toasts[0].id).toBe("1");

    state = reducer(state, {
      type: "ADD_TOAST",
      toast: { id: "2", title: "Second", open: true } as any,
    });
    // Limit of 1 — second toast replaces first
    expect(state.toasts).toHaveLength(1);
    expect(state.toasts[0].id).toBe("2");
  });

  it("UPDATE_TOAST merges partial updates by id", () => {
    const seeded = reducer(baseState, {
      type: "ADD_TOAST",
      toast: { id: "1", title: "First", open: true } as any,
    });
    const updated = reducer(seeded, {
      type: "UPDATE_TOAST",
      toast: { id: "1", title: "Renamed" } as any,
    });
    expect(updated.toasts[0].title).toBe("Renamed");
    expect(updated.toasts[0].id).toBe("1");
  });

  it("DISMISS_TOAST sets open=false for the targeted toast", () => {
    const seeded = reducer(baseState, {
      type: "ADD_TOAST",
      toast: { id: "1", title: "First", open: true } as any,
    });
    const dismissed = reducer(seeded, { type: "DISMISS_TOAST", toastId: "1" });
    expect(dismissed.toasts[0].open).toBe(false);
  });

  it("DISMISS_TOAST without toastId dismisses every toast", () => {
    const seeded = reducer(baseState, {
      type: "ADD_TOAST",
      toast: { id: "1", title: "First", open: true } as any,
    });
    const dismissed = reducer(seeded, { type: "DISMISS_TOAST" } as any);
    for (const t of dismissed.toasts) {
      expect(t.open).toBe(false);
    }
  });

  it("REMOVE_TOAST without toastId clears all toasts", () => {
    const seeded = reducer(baseState, {
      type: "ADD_TOAST",
      toast: { id: "1", title: "First", open: true } as any,
    });
    const removed = reducer(seeded, { type: "REMOVE_TOAST" } as any);
    expect(removed.toasts).toEqual([]);
  });

  it("REMOVE_TOAST removes only the specified toast id", () => {
    const seeded = reducer(baseState, {
      type: "ADD_TOAST",
      toast: { id: "1", title: "First", open: true } as any,
    });
    const removed = reducer(seeded, { type: "REMOVE_TOAST", toastId: "1" });
    expect(removed.toasts).toEqual([]);

    const removedNoMatch = reducer(seeded, {
      type: "REMOVE_TOAST",
      toastId: "other",
    });
    expect(removedNoMatch.toasts).toHaveLength(1);
  });
});
